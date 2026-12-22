// The owner's admin page: add a video (converted on this device, sent straight to storage),
// bring one in from TikTok or YouTube, manage posts, and publish the visitor files.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import {
  Eye,
  EyeOff,
  Loader2,
  LogOut,
  Pencil,
  RefreshCw,
  Send,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { PostThumb } from "@/components/PostView";
import { InfiniteFooter } from "@/components/InfiniteFooter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { adminPublishFeed, adminStatus, adminUploadUrls } from "@/lib/admin.functions";
import { studioPostDelete, studioPosts, studioPostSave } from "@/lib/posts.functions";
import { studioImportTikTok } from "@/lib/tiktok-import.functions";
import { studioImportYouTube } from "@/lib/youtube-import.functions";
import { formProblem, parseTags, RIGHTS_LABEL, uploadPost } from "@/lib/admin-post";
import { MAX_SECONDS, sourceProblem, transcode, type Progress as Step } from "@/lib/client-transcoder";
import { useInfiniteList } from "@/lib/infinite";
import { timeAgo } from "@/lib/posts-query";
import { isTikTokUrl } from "@/lib/tiktok";
import type { PostT } from "@/lib/posts";

const POSTS_KEY = ["admin", "posts"] as const;
const STATUS_KEY = ["admin", "status"] as const;
const message = (e: unknown) =>
  (e instanceof Error ? e.message : String(e)).replace(/^\d{3}:\s*/, "") || "Something went wrong.";

/** A fresh sign-in token for each owner action. */
function useToken() {
  const { getToken } = useAuth();
  return async () => {
    const token = await getToken();
    if (!token) throw new Error("Please sign in again.");
    return token;
  };
}

/** Sends one file straight to storage, with the exact headers its upload link was made for. */
function putFile(
  url: string,
  headers: Record<string, string>,
  blob: Blob,
  onSent: (bytes: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open("PUT", url);
    for (const [name, value] of Object.entries(headers)) x.setRequestHeader(name, value);
    x.upload.onprogress = (ev) => onSent(ev.loaded);
    x.onload = () =>
      x.status >= 200 && x.status < 300
        ? resolve()
        : reject(new Error("Storage refused the upload. Try again."));
    x.onerror = () => reject(new Error("The upload was interrupted. Check your connection and try again."));
    x.send(blob);
  });
}

export function AdminPanel() {
  const auth = useAuth();
  const token = useToken();
  const qc = useQueryClient();
  const loadPosts = useServerFn(studioPosts);
  const loadStatus = useServerFn(adminStatus);
  const publishFn = useServerFn(adminPublishFeed);

  const posts = useQuery({
    queryKey: POSTS_KEY,
    queryFn: async () => loadPosts({ data: { token: await token() } }),
  });
  const status = useQuery({
    queryKey: STATUS_KEY,
    queryFn: async () => loadStatus({ data: { token: await token() } }),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: POSTS_KEY });
    void qc.invalidateQueries({ queryKey: STATUS_KEY });
  };

  const publish = useMutation({
    mutationFn: async (full: boolean) => publishFn({ data: { token: await token(), full } }),
    onSuccess: (r) => {
      if (r.ok)
        toast.success(
          `Published. ${r.posts} ${r.posts === 1 ? "video is" : "videos are"} live for visitors.`,
        );
      else
        toast.error(
          r.reason === "not_configured"
            ? "Publishing isn't set up: the storage keys are missing."
            : "Publishing failed. Press Rebuild all to try again.",
        );
      refresh();
    },
    onError: (e) => toast.error(message(e)),
  });

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 pb-24 pt-4">
      <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-black tracking-tight">Admin</h1>
          <p className="truncate text-sm text-muted-foreground">{auth.user?.email}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void auth.signOut()}>
          <LogOut className="h-4 w-4" />
          Sign out
        </Button>
      </header>

      {status.data?.needsRebuild && (
        <div
          role="alert"
          className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-xl border border-destructive/50 bg-destructive/10 p-4"
        >
          <p className="min-w-0 text-sm">
            The last change was saved, but visitors may not see it yet. Rebuild to fix it.
          </p>
          <Button size="sm" disabled={publish.isPending} onClick={() => publish.mutate(true)}>
            Rebuild all
          </Button>
        </div>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Publish</CardTitle>
          <CardDescription>
            Saving, hiding or deleting a post already updates the site. Use these if something looks
            out of date.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button disabled={publish.isPending} onClick={() => publish.mutate(false)}>
            {publish.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Publish Feed
          </Button>
          <Button variant="outline" disabled={publish.isPending} onClick={() => publish.mutate(true)}>
            <RefreshCw className="h-4 w-4" />
            Rebuild all
          </Button>
        </CardContent>
      </Card>

      <UploadCard onSaved={refresh} />
      <ImportCard onSaved={refresh} />
      <PostsCard
        posts={posts.data ?? []}
        loading={posts.isLoading}
        failed={posts.isError ? message(posts.error) : null}
        onChanged={refresh}
      />
    </div>
  );
}

function UploadCard({ onSaved }: { onSaved: () => void }) {
  const token = useToken();
  const linksFn = useServerFn(adminUploadUrls);
  const saveFn = useServerFn(studioPostSave);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [featured, setFeatured] = useState(false);
  const [rights, setRights] = useState(false);
  const [stage, setStage] = useState<{ label: string; percent: number } | null>(null);

  const add = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Choose a video first.");
      const encoded = await transcode(file, (p: Step) =>
        setStage({
          label: p.step === 0 ? p.label : `${p.label} (step ${p.step} of ${p.steps})`,
          percent: Math.round(((Math.max(0, p.step - 1) + p.fraction) / p.steps) * 100),
        }),
      );
      setStage({ label: "Sending to storage", percent: 0 });
      const { files: links } = await linksFn({ data: { token: await token(), hash: encoded.hash } });
      const total = encoded.files.reduce((sum, f) => sum + f.blob.size, 0);
      const sent = new Map<string, number>();
      await Promise.all(
        links.map((link) => {
          const part = encoded.files.find((f) => f.name === link.name);
          if (!part) throw new Error("A converted file is missing. Try again.");
          return putFile(link.url, link.headers, part.blob, (bytes) => {
            sent.set(link.name, bytes);
            const done = [...sent.values()].reduce((a, b) => a + b, 0);
            setStage({ label: "Sending to storage", percent: Math.round((done / total) * 100) });
          });
        }),
      );
      setStage({ label: "Publishing", percent: 100 });
      const post = uploadPost({
        hash: encoded.hash,
        duration: encoded.duration,
        ratio: encoded.ratio,
        title: title.trim(),
        description: description.trim(),
        tags: parseTags(tags),
        featured,
        now: Date.now(),
      });
      return saveFn({ data: { token: await token(), post } });
    },
    onSuccess: () => {
      toast.success("Your video is published.");
      setFile(null);
      setTitle("");
      setDescription("");
      setTags("");
      setFeatured(false);
      setRights(false);
      onSaved();
    },
    onError: (e) => toast.error(message(e)),
    onSettled: () => setStage(null),
  });

  const fileIssue = file ? sourceProblem(file) : null;
  const issue = fileIssue ?? formProblem({ hasFile: !!file, title, rights });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Add a video</CardTitle>
        <CardDescription>
          Up to 100 MB and {MAX_SECONDS} seconds. It is converted on this device into three sizes
          and a cover picture, then sent straight to your storage. Keep this page open until it
          finishes.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (issue) toast.error(issue);
            else add.mutate();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="admin-file">Video file</Label>
            <Input
              id="admin-file"
              type="file"
              accept="video/mp4,video/quicktime,video/webm"
              disabled={add.isPending}
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            />
            {fileIssue && <p className="text-sm text-destructive">{fileIssue}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-title">Title</Label>
            <Input
              id="admin-title"
              value={title}
              maxLength={120}
              disabled={add.isPending}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-description">Description</Label>
            <Textarea
              id="admin-description"
              value={description}
              maxLength={5000}
              rows={3}
              disabled={add.isPending}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="admin-tags">Tags</Label>
            <Input
              id="admin-tags"
              value={tags}
              placeholder="music, dance, funny"
              disabled={add.isPending}
              onChange={(e) => setTags(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">Up to 8, separated by commas.</p>
          </div>
          <div className="flex items-center gap-3">
            <Switch id="admin-featured" checked={featured} onCheckedChange={setFeatured} disabled={add.isPending} />
            <Label htmlFor="admin-featured">Feature this video</Label>
          </div>
          <div className="flex items-start gap-3">
            <Checkbox
              id="admin-rights"
              checked={rights}
              onCheckedChange={(v) => setRights(v === true)}
              disabled={add.isPending}
            />
            <Label htmlFor="admin-rights" className="leading-snug">
              {RIGHTS_LABEL}
            </Label>
          </div>
          {stage && (
            <div className="space-y-1.5" role="status">
              <p className="text-sm">
                {stage.label} · {stage.percent}%
              </p>
              <Progress value={stage.percent} />
            </div>
          )}
          <Button type="submit" disabled={add.isPending}>
            {add.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Convert and publish
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function ImportCard({ onSaved }: { onSaved: () => void }) {
  const token = useToken();
  const tiktok = useServerFn(studioImportTikTok);
  const youtube = useServerFn(studioImportYouTube);
  const [url, setUrl] = useState("");
  const bring = useMutation({
    mutationFn: async () => {
      const link = url.trim();
      const data = { token: await token(), url: link };
      return isTikTokUrl(link) ? tiktok({ data }) : youtube({ data });
    },
    onSuccess: () => {
      toast.success("Imported and published.");
      setUrl("");
      onSaved();
    },
    onError: (e) => toast.error(message(e)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import from TikTok or YouTube</CardTitle>
        <CardDescription>Paste a link to one video. A copy is saved to your storage.</CardDescription>
      </CardHeader>
      <CardContent>
        <form
          className="grid grid-cols-[minmax(0,1fr)_auto] gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (url.trim()) bring.mutate();
          }}
        >
          <Input
            aria-label="TikTok or YouTube link"
            type="url"
            value={url}
            placeholder="https://www.tiktok.com/@name/video/…"
            disabled={bring.isPending}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button type="submit" disabled={bring.isPending || !url.trim()}>
            {bring.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Import
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PostsCard({
  posts,
  loading,
  failed,
  onChanged,
}: {
  posts: PostT[];
  loading: boolean;
  failed: string | null;
  onChanged: () => void;
}) {
  const token = useToken();
  const saveFn = useServerFn(studioPostSave);
  const deleteFn = useServerFn(studioPostDelete);
  const [editing, setEditing] = useState<PostT | null>(null);
  const [removing, setRemoving] = useState<PostT | null>(null);
  const { items, total, more, ref } = useInfiniteList(posts, posts.length, 20);

  const save = useMutation({
    mutationFn: async (post: PostT) => saveFn({ data: { token: await token(), post } }),
    onSuccess: () => {
      toast.success("Saved.");
      setEditing(null);
      onChanged();
    },
    onError: (e) => toast.error(message(e)),
  });
  const remove = useMutation({
    mutationFn: async (id: string) => deleteFn({ data: { token: await token(), id } }),
    onSuccess: () => {
      toast.success("Deleted.");
      setRemoving(null);
      onChanged();
    },
    onError: (e) => toast.error(message(e)),
  });
  const busy = save.isPending || remove.isPending;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Posts</CardTitle>
        <CardDescription>
          {loading ? "Loading…" : `${posts.length} ${posts.length === 1 ? "post" : "posts"}`}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {failed && <p className="text-sm text-destructive">{failed}</p>}
        {!loading && !failed && posts.length === 0 && (
          <p className="text-sm text-muted-foreground">Nothing posted yet.</p>
        )}
        <ul className="divide-y">
          {items.map((p) => (
            <li key={p.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-3 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
              <PostThumb post={p} className="h-16 w-12 shrink-0 rounded-md !object-cover" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{p.title || "Untitled"}</p>
                <p className="truncate text-xs text-muted-foreground">{timeAgo(p.createdAt)}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {p.pinned && <Badge>Featured</Badge>}
                  {!p.published && <Badge variant="secondary">Hidden</Badge>}
                  {p.tags.slice(0, 3).map((t) => (
                    <Badge key={t} variant="outline">
                      #{t}
                    </Badge>
                  ))}
                </div>
              </div>
              <div className="col-span-2 flex gap-1 sm:col-span-1">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={`Edit ${p.title || p.id}`}
                  onClick={() => setEditing(p)}
                >
                  <Pencil className="h-4 w-4" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={`${p.pinned ? "Stop featuring" : "Feature"} ${p.title || p.id}`}
                  onClick={() => save.mutate({ ...p, pinned: !p.pinned })}
                >
                  <Star className={`h-4 w-4 ${p.pinned ? "fill-primary text-primary" : ""}`} />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={`${p.published ? "Hide" : "Show"} ${p.title || p.id}`}
                  onClick={() => save.mutate({ ...p, published: !p.published })}
                >
                  {p.published ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={busy}
                  aria-label={`Delete ${p.title || p.id}`}
                  onClick={() => setRemoving(p)}
                >
                  <Trash2 className="h-4 w-4 text-destructive" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
        <InfiniteFooter more={more} sentinel={ref} total={total} />
      </CardContent>

      {editing && (
        <EditDialog
          key={editing.id}
          post={editing}
          busy={save.isPending}
          onClose={() => setEditing(null)}
          onSave={(p) => save.mutate(p)}
        />
      )}
      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this post?</AlertDialogTitle>
            <AlertDialogDescription>
              “{removing?.title || "Untitled"}” and its video files are removed for good. Visitors
              stop seeing it within about a minute.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={remove.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (removing) remove.mutate(removing.id);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

function EditDialog({
  post,
  busy,
  onClose,
  onSave,
}: {
  post: PostT;
  busy: boolean;
  onClose: () => void;
  onSave: (p: PostT) => void;
}) {
  const [title, setTitle] = useState(post.title);
  const [tags, setTags] = useState(post.tags.join(", "));
  const [featured, setFeatured] = useState(post.pinned);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit post</DialogTitle>
          <DialogDescription>Change the title, tags or featured setting.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            onSave({ ...post, title: title.trim(), tags: parseTags(tags), pinned: featured });
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="edit-title">Title</Label>
            <Input id="edit-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="edit-tags">Tags</Label>
            <Input id="edit-tags" value={tags} onChange={(e) => setTags(e.target.value)} />
          </div>
          <div className="flex items-center gap-3">
            <Switch id="edit-featured" checked={featured} onCheckedChange={setFeatured} />
            <Label htmlFor="edit-featured">Featured</Label>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
