// Studio: write, upload and manage posts. Shown as picture cards; tap one to preview and edit.
import { ThumbPicker } from "@/components/ThumbPicker";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CheckSquare, Loader2, Pin, Plus, Square, Trash2, X } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { chunk, POST_DELETE_BATCH } from "@/lib/batches";
import {
  studioPostDelete,
  studioPostSave,
  studioPosts,
  studioPostsDeleteMany,
} from "@/lib/posts.functions";
import { Post, type PostT } from "@/lib/posts";
import { Uploader } from "@/components/Uploader";
import { PostThumb, PostVideo, postIsShort, useRatios } from "@/components/PostView";
import { VideoInspector } from "@/components/VideoInspector";
import { DownloadButton, keyFromUrl } from "@/components/DownloadButton";
import { parseVideoSource, POST_CATEGORIES } from "@/lib/video-source";
import { linkTitle } from "@/lib/link-title.functions";
import { timeAgo } from "@/lib/posts-query";
import { asPostList } from "@/lib/safe-data";
import { studioImportTikTok } from "@/lib/tiktok-import.functions";
import { isTikTokUrl, youTubeId } from "@/lib/tiktok";
import { studioImportYouTube } from "@/lib/youtube-import.functions";
import { TikTokAccountImport } from "@/components/TikTokAccountImport";
import { YouTubeChannelImport } from "@/components/YouTubeChannelImport";

const btn =
  "inline-flex h-9 items-center gap-1 rounded-lg border px-3 text-xs hover:bg-accent disabled:opacity-50";
const primary =
  "inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-semibold text-primary-foreground disabled:opacity-50";
const field = "w-full rounded-lg border bg-background px-3 py-2 text-sm";
const err = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^\d{3}:\s*/, "");
const newId = () => `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

export function PostsPanel() {
  const { getToken } = useAuth();
  const qc = useQueryClient();
  const call = async <T, D>(
    fn: (a: { data: D }) => Promise<T>,
    extra: Record<string, unknown> = {},
  ) => {
    const token = await getToken();
    if (!token) throw new Error("Not signed in");
    // Each server function validates its own input shape.
    return fn({ data: { token, ...extra } as D });
  };
  const q = useQuery({ queryKey: ["studio", "posts"], queryFn: () => call(studioPosts) });
  const [edit, setEdit] = useState<PostT | null>(null);
  const [tab, setTab] = useState<"All" | "Videos" | "Shorts">("All");
  const done = () => {
    qc.invalidateQueries({ queryKey: ["studio", "posts"] });
    qc.invalidateQueries({ queryKey: ["posts"] });
  };
  const save = useMutation({
    mutationFn: (p: PostT) => call(studioPostSave, { post: p }),
    onSuccess: () => {
      toast.success("Posted. Visitors see it now.");
      setEdit(null);
      done();
    },
    onError: (e) => toast.error(err(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => call(studioPostDelete, { id }),
    onSuccess: () => {
      toast.success("Deleted");
      setEdit(null);
      done();
    },
    onError: (e) => toast.error(err(e)),
  });

  const [selecting, setSelecting] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [askBulk, setAskBulk] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const bulk = useMutation({
    mutationFn: async () => {
      const parts = chunk([...sel], POST_DELETE_BATCH);
      const total = { deleted: 0, filesDeleted: 0, filesFailed: 0 };
      setProgress({ done: 0, total: sel.size });
      try {
        for (const ids of parts) {
          const r = await call(studioPostsDeleteMany, { ids, deleteFiles: true });
          total.deleted += r.deleted;
          total.filesDeleted += r.filesDeleted;
          total.filesFailed += r.filesFailed;
          setProgress({ done: total.deleted, total: sel.size });
        }
      } catch (e) {
        if (total.deleted) {
          done();
          throw new Error(
            `Deleted ${total.deleted} of ${sel.size}, then stopped: ${err(e)}. Select the rest and try again.`,
          );
        }
        throw e;
      } finally {
        setProgress(null);
      }
      return total;
    },
    onSuccess: (r) => {
      toast.success(
        `Deleted ${r.deleted} post${r.deleted === 1 ? "" : "s"}${r.filesDeleted ? ` and ${r.filesDeleted} file${r.filesDeleted === 1 ? "" : "s"}` : ""}`,
      );
      if (r.filesFailed) toast.error(`${r.filesFailed} file(s) couldn't be removed from storage`);
      setSel(new Set());
      setSelecting(false);
      setAskBulk(false);
      done();
    },
    onError: (e) => toast.error(err(e)),
  });
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const open = (p: PostT) => (selecting ? toggle(p.id) : setEdit(p));
  const tick = (p: PostT) =>
    selecting && (
      <span className="absolute right-1.5 top-1.5 rounded bg-background/90 p-0.5">
        {sel.has(p.id) ? (
          <CheckSquare className="h-5 w-5 text-primary" />
        ) : (
          <Square className="h-5 w-5" />
        )}
      </span>
    );
  const list = asPostList(q.data);
  const ratios = useRatios(list.map((p) => p.videoUrl));
  const live = list.filter((p) => p.published).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-3">
        {[
          ["All posts", list.length],
          ["Live", live],
          ["Drafts", list.length - live],
        ].map(([l, n]) => (
          <div key={l} className="rounded-xl border bg-card p-3">
            <div className="text-xs text-muted-foreground">{l}</div>
            <div className="text-2xl font-black">{n}</div>
          </div>
        ))}
      </div>
      <button
        className={primary}
        onClick={() => setEdit(Post.parse({ id: newId(), createdAt: Date.now() }))}
      >
        <Plus className="h-4 w-4" />
        New post
      </button>
      <YouTubeChannelImport onChange={done} />
      <TikTokAccountImport onChange={done} />
      <div className="flex flex-wrap items-center gap-2">
        <button
          className={btn}
          onClick={() => {
            setSelecting((v) => !v);
            setSel(new Set());
          }}
        >
          {selecting ? (
            <>
              <X className="h-4 w-4" />
              Cancel
            </>
          ) : (
            <>
              <CheckSquare className="h-4 w-4" />
              Select
            </>
          )}
        </button>
        {selecting && (
          <>
            <button className={btn} onClick={() => setSel(new Set(list.map((p) => p.id)))}>
              Select all ({list.length})
            </button>
            <button className={btn} disabled={!sel.size} onClick={() => setSel(new Set())}>
              Clear
            </button>
            <button
              className="inline-flex h-9 items-center gap-1 rounded-lg bg-destructive px-3 text-xs font-semibold text-destructive-foreground disabled:opacity-50"
              disabled={!sel.size}
              onClick={() => setAskBulk(true)}
            >
              <Trash2 className="h-4 w-4" />
              Delete {sel.size} selected
            </button>
          </>
        )}
      </div>
      {askBulk && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-4"
          role="alertdialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-xl border bg-card p-5">
            <h2 className="font-bold">
              Delete {sel.size} post{sel.size === 1 ? "" : "s"} forever?
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              They will be erased everywhere: database, site, search, and their video and picture
              files. This can't be undone.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button className={btn} onClick={() => setAskBulk(false)} autoFocus>
                Cancel
              </button>
              <button
                className="inline-flex h-9 items-center gap-1 rounded-lg bg-destructive px-3 text-xs font-semibold text-destructive-foreground disabled:opacity-50"
                disabled={bulk.isPending}
                onClick={() => bulk.mutate()}
              >
                {bulk.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                {progress ? `Deleting ${progress.done}/${progress.total}…` : "Delete"}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="scrollbar-none flex gap-2 overflow-x-auto">
        {(["All", "Videos", "Shorts"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium ${tab === t ? "bg-foreground text-background" : "bg-secondary hover:bg-accent"}`}
          >
            {t}
          </button>
        ))}
      </div>
      {q.isPending ? (
        <Loader2 className="h-5 w-5 animate-spin" />
      ) : q.isError ? (
        <p className="text-sm text-destructive">{err(q.error)}</p>
      ) : list.length === 0 ? (
        <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">
          No posts yet. Tap “New post”.
        </p>
      ) : (
        (() => {
          const shorts = list.filter((p) => postIsShort(p, ratios));
          const videos = list.filter((p) => !postIsShort(p, ratios));
          const badges = (p: PostT) => (
            <div className="absolute left-1.5 top-1.5 flex gap-1">
              {p.pinned && (
                <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] text-primary-foreground">
                  <Pin className="inline h-3 w-3" />
                </span>
              )}
              {!p.published && (
                <span className="rounded bg-background/90 px-1.5 py-0.5 text-[10px]">Draft</span>
              )}
            </div>
          );
          const videoGrid = (l: PostT[]) =>
            l.length === 0 ? (
              <p className="text-sm text-muted-foreground">No videos yet.</p>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {l.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => open(p)}
                    className={`text-left ${selecting && sel.has(p.id) ? "opacity-70" : ""}`}
                  >
                    <div className="relative overflow-hidden rounded-xl">
                      <PostThumb post={p} className="aspect-video w-full" />
                      {badges(p)}
                      {tick(p)}
                    </div>
                    <h3 className="mt-2 line-clamp-2 text-sm font-semibold">
                      {p.title || p.text.slice(0, 90) || "Untitled"}
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      {p.category ? `${p.category} · ` : ""}
                      {timeAgo(p.createdAt)}
                    </p>
                  </button>
                ))}
              </div>
            );
          const shortGrid = (l: PostT[]) =>
            l.length === 0 ? (
              <p className="text-sm text-muted-foreground">No Shorts yet.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {l.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => open(p)}
                    className="relative overflow-hidden rounded-xl bg-black text-left"
                  >
                    <PostThumb post={p} className="aspect-[9/16] w-full" />
                    {badges(p)}
                    {tick(p)}
                    <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2">
                      <h3 className="line-clamp-2 text-xs font-semibold text-white">
                        {p.title || "Untitled"}
                      </h3>
                    </div>
                  </button>
                ))}
              </div>
            );
          return tab === "Videos" ? (
            videoGrid(videos)
          ) : tab === "Shorts" ? (
            shortGrid(shorts)
          ) : (
            <div className="space-y-5">
              <section>
                <h3 className="mb-2 font-bold">Videos ({videos.length})</h3>
                {videoGrid(videos)}
              </section>
              <section>
                <h3 className="mb-2 font-bold">Shorts ({shorts.length})</h3>
                {shortGrid(shorts)}
              </section>
            </div>
          );
        })()
      )}
      {edit && (
        <Editor
          value={edit}
          busy={save.isPending || del.isPending}
          onClose={() => setEdit(null)}
          onSave={(p) => save.mutate(p)}
          onDelete={
            list.some((x) => x.id === edit.id)
              ? () => {
                  if (confirm("Delete this post?")) del.mutate(edit.id);
                }
              : undefined
          }
        />
      )}
    </div>
  );
}

function TikTokBox({
  onDone,
}: {
  onDone: (r: {
    videoUrl: string;
    imageUrl: string;
    title: string;
    ratio: number;
    source: string;
    mix?: string;
  }) => void;
}) {
  const { getToken } = useAuth();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    const yt = !!youTubeId(url);
    if (!isTikTokUrl(url) && !yt) {
      toast.error("Paste a TikTok or YouTube link");
      return;
    }
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error("Not signed in");
      const r = yt
        ? await studioImportYouTube({ data: { token, url: url.trim() } })
        : await studioImportTikTok({ data: { token, url: url.trim() } });
      onDone(r);
      setUrl("");
      const linked = "linked" in r && r.linked;
      toast.success(
        linked
          ? "YouTube blocked saving a copy, so it's added as a YouTube link. Use Add video to keep it forever."
          : yt
            ? "YouTube video saved to your storage"
            : "TikTok imported without the logo",
      );
    } catch (e) {
      toast.error(err(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex gap-2">
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="Paste TikTok or YouTube link to import (saved forever)"
        className={field}
      />
      <button type="button" className={primary} disabled={busy || !url} onClick={go}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Import"}
      </button>
    </div>
  );
}

function Editor({
  value,
  busy,
  onClose,
  onSave,
  onDelete,
}: {
  value: PostT;
  busy: boolean;
  onClose: () => void;
  onSave: (p: PostT) => void;
  onDelete?: (() => void) | undefined;
}) {
  const [v, setV] = useState(value);
  const [file, setFile] = useState<File | undefined>(undefined);
  const [autoThumb, setAutoThumb] = useState(!value.imageUrl);
  const set = <K extends keyof PostT>(k: K, x: PostT[K]) => setV((o) => ({ ...o, [k]: x }));
  return (
    <div
      className="fixed inset-0 z-50 overflow-y-auto bg-background/95 p-3 sm:p-6"
      role="dialog"
      aria-label="Edit post"
    >
      <div className="mx-auto max-w-2xl space-y-3 rounded-2xl border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-bold">{onDelete ? "Edit post" : "New post"}</h2>
          <button aria-label="Close" onClick={onClose}>
            <X className="h-5 w-5" />
          </button>
        </div>
        {v.videoUrl && !parseVideoSource(v.videoUrl).embed && (
          <VideoInspector
            url={v.videoUrl}
            onInfo={(i) => {
              if (i?.width && i.height)
                setV((o) => ({ ...o, ratio: Math.round((i.width / i.height) * 1000) / 1000 }));
            }}
          />
        )}
        {v.videoUrl ? (
          <PostVideo url={v.videoUrl} poster={v.imageUrl} ratioHint={v.ratio || undefined} />
        ) : v.imageUrl ? (
          <img src={v.imageUrl} alt="" className="w-full rounded-xl object-contain" />
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Uploader
            compact
            target={{ kind: "original-video" }}
            label={v.videoUrl ? "Replace video" : "Add video"}
            onDone={(r) => {
              const name = (r.fileName ?? "")
                .replace(/\.[a-z0-9]{2,4}$/i, "")
                .replace(/[_-]+/g, " ")
                .replace(/\s+/g, " ")
                .trim();
              // Phone/camera default names (VID_2026…, IMG_1234, 8-digit numbers) aren't real titles.
              const usable =
                name &&
                !/^(vid|img|mov|pxl|video)?\s*\d[\d\s]*$/i.test(name) &&
                /[a-z]{3}/i.test(name);
              setFile(r.file);
              if (!v.imageUrl) setAutoThumb(true);
              // Read the shape from the local file first so the preview opens in its real shape (no 16:9 flash).
              if (r.file) {
                const tmp = document.createElement("video");
                const u = URL.createObjectURL(r.file);
                tmp.preload = "metadata";
                tmp.muted = true;
                tmp.onloadedmetadata = () => {
                  if (tmp.videoWidth && tmp.videoHeight) {
                    const q = Math.round((tmp.videoWidth / tmp.videoHeight) * 1000) / 1000;
                    setV((o) => (o.videoUrl === r.publicUrl && !o.ratio ? { ...o, ratio: q } : o));
                  }
                  URL.revokeObjectURL(u);
                };
                tmp.onerror = () => URL.revokeObjectURL(u);
                tmp.src = u;
              }
              setV((o) => ({
                ...o,
                videoUrl: r.publicUrl,
                ratio: 0,
                title:
                  o.title.trim() || !usable
                    ? o.title
                    : name.charAt(0).toUpperCase() + name.slice(1),
              }));
            }}
          />
          <Uploader
            compact
            target={{ kind: "image" }}
            label={v.imageUrl ? "Replace picture" : "Add picture / thumbnail"}
            onDone={(r) => set("imageUrl", r.publicUrl)}
          />
          {v.videoUrl && !parseVideoSource(v.videoUrl).embed && (
            <DownloadButton
              fileKey={keyFromUrl(v.videoUrl)}
              label="Download video"
              className={btn}
            />
          )}
          {v.videoUrl && (
            <button className={btn} onClick={() => setV((o) => ({ ...o, videoUrl: "", ratio: 0 }))}>
              Remove video
            </button>
          )}
          {v.imageUrl && (
            <button className={btn} onClick={() => set("imageUrl", "")}>
              Remove picture
            </button>
          )}
        </div>
        {v.videoUrl && !parseVideoSource(v.videoUrl).embed && (
          <ThumbPicker
            file={file}
            videoUrl={v.videoUrl}
            current={v.imageUrl}
            auto={autoThumb && !v.imageUrl}
            onPick={(u) => {
              setAutoThumb(false);
              set("imageUrl", u);
            }}
          />
        )}
        <TikTokBox
          onDone={(r) => {
            setV((o) => ({
              ...o,
              videoUrl: r.videoUrl,
              source: r.source,
              mix: r.mix ?? "",
              ratio: r.ratio,
              imageUrl: o.imageUrl || r.imageUrl,
              title: o.title.trim() ? o.title : r.title,
            }));
            if (!r.imageUrl && !v.imageUrl) setAutoThumb(true);
          }}
        />
        <LinkBox
          onUse={(u) => {
            setV((o) => ({ ...o, videoUrl: u, ratio: /\/shorts\//i.test(u) ? 0.5625 : 0 }));
            linkTitle({ data: { url: u } })
              .then((r) => {
                if (r.title) setV((o) => (o.title.trim() ? o : { ...o, title: r.title }));
              })
              .catch(() => {});
          }}
        />
        {v.videoUrl && (
          <div className="flex gap-2 text-sm">
            <button
              type="button"
              onClick={() => set("ratio", 1.778)}
              className={`rounded-full border px-3 py-1 ${v.ratio && v.ratio >= 0.9 ? "bg-primary text-primary-foreground" : ""}`}
            >
              Video (wide)
            </button>
            <button
              type="button"
              onClick={() => set("ratio", 0.5625)}
              className={`rounded-full border px-3 py-1 ${v.ratio && v.ratio < 0.9 ? "bg-primary text-primary-foreground" : ""}`}
            >
              Short (tall)
            </button>
          </div>
        )}
        <input
          value={v.title}
          onChange={(e) => set("title", e.target.value)}
          maxLength={200}
          placeholder="Title (optional)"
          className={field}
        />
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            {(() => {
              const words = v.text.trim() ? v.text.trim().split(/\s+/).length : 0;
              const badge =
                words >= 150
                  ? {
                      text: `${words} words · Detailed description`,
                      cls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
                    }
                  : words >= 80
                    ? {
                        text: `${words} words · Good description`,
                        cls: "bg-sky-500/15 text-sky-700 dark:text-sky-400",
                      }
                    : {
                        text: `${words} words · Add 2–3 descriptive sentences`,
                        cls: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                      };
              return (
                <span className={`rounded-full px-2.5 py-0.5 font-medium ${badge.cls}`}>
                  {badge.text}
                </span>
              );
            })()}
            <button
              type="button"
              onClick={() => {
                const tpl =
                  "Summary:\nDescribe what happens in this video.\n\nKey Highlights:\n- First takeaway or moment\n- Second highlight worth watching\n\nContext & Background:\nShare the story, commentary, or why this clip is trending.";
                set("text", v.text.trim() ? `${v.text.trim()}\n\n${tpl}` : tpl);
              }}
              className="rounded-full border px-2.5 py-0.5 font-medium hover:bg-secondary"
            >
              Insert template
            </button>
          </div>
          <textarea
            value={v.text}
            onChange={(e) => set("text", e.target.value)}
            maxLength={5000}
            rows={6}
            placeholder="Write a summary, key highlights, and context for viewers and search engines…"
            className={field}
          />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {POST_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => set("category", v.category === c ? "" : c)}
              className={`rounded-full border px-3 py-1 text-xs ${v.category === c ? "bg-primary text-primary-foreground" : ""}`}
            >
              {c}
            </button>
          ))}
        </div>
        <input
          value={v.category}
          onChange={(e) => set("category", e.target.value)}
          maxLength={40}
          placeholder="Or type your own category"
          className={field}
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={v.pinned}
            onChange={(e) => set("pinned", e.target.checked)}
          />
          Pin to the top
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={v.published}
            onChange={(e) => set("published", e.target.checked)}
          />
          Show on the website
        </label>
        <div className="flex flex-wrap gap-2 pt-2">
          <button className={primary} disabled={busy} onClick={() => onSave(v)}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {v.published ? "Post" : "Save draft"}
          </button>
          <button className={btn} onClick={onClose}>
            Cancel
          </button>
          {onDelete && (
            <button
              className={`${btn} ml-auto text-destructive`}
              disabled={busy}
              onClick={onDelete}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Paste a link from YouTube, Vimeo, Twitch… — shows which platform it is before you use it. */
function LinkBox({ onUse }: { onUse: (url: string) => void }) {
  const [u, setU] = useState("");
  const s = u.trim() ? parseVideoSource(u) : null;
  const ok = s && s.provider !== "unknown";
  return (
    <div className="space-y-1.5 rounded-xl border p-2">
      <div className="text-xs font-semibold">Or paste a video link</div>
      <div className="flex gap-2">
        <input
          value={u}
          onChange={(e) => setU(e.target.value)}
          placeholder="https://youtube.com/… · vimeo · twitch · dailymotion · .mp4"
          className={field}
        />
        <button
          className={primary}
          disabled={!ok}
          onClick={() => {
            onUse(u.trim());
            setU("");
          }}
        >
          Use
        </button>
      </div>
      {s && (
        <div className={`text-xs ${ok ? "text-primary" : "text-destructive"}`}>
          {ok ? `Detected: ${s.label}` : "Not a supported video link"}
        </div>
      )}
    </div>
  );
}
