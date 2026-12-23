// The Shorts page: an endless full-screen player whose order is chosen on this device
// (lib/ranker.ts) from what was watched here. Nothing about viewing is sent anywhere.
import { Link } from "@tanstack/react-router";
import { useSuspenseQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { Clapperboard } from "lucide-react";
import { Page } from "@/components/lg";
import { postIsShort, useRatios } from "@/components/PostView";
import { ShortsPlayer } from "@/components/Shorts";
import { dedupeById, fetchArchivePage, fetchManifest } from "@/lib/api";
import { postsQuery } from "@/lib/posts-query";
import { loadRank, nextBatch, refill, saveRank } from "@/lib/ranker";
import { asPostList } from "@/lib/safe-data";
import { shareLink } from "@/lib/share";
import type { PostT } from "@/lib/posts";
import { useAds } from "@/hooks/useAds";

/** `start` is the video of a direct link (/shorts/<id>): it plays first, the ranking follows. */
export function ShortsFeed({ start }: { start?: PostT }) {
  const data = asPostList(useSuspenseQuery(postsQuery).data);
  const ads = useAds("shorts");
  const ratios = useRatios(data.map((p) => p.videoUrl));
  // Older Shorts pulled from the archive once the current ones are used up.
  const archive = useRef<{ next: number; posts: PostT[] } | null>(null);
  const pool = () =>
    dedupeById([...data.filter((p) => postIsShort(p, ratios)), ...(archive.current?.posts ?? [])]);
  const poolRef = useRef(pool);
  poolRef.current = pool;

  // Chosen once: background shape checks and feed refreshes must never reorder a playing reel.
  const first = useRef<PostT[] | null>(null);
  if (!first.current) {
    const saved = loadRank();
    const picked = refill(pool(), saved, start ? [start.id] : []);
    if (picked.state !== saved) saveRank(picked.state);
    const list = start ? [start, ...picked.batch.filter((p) => p.id !== start.id)] : picked.batch;
    if (list.length) first.current = list;
  }
  const opening = first.current;
  const [added, setAdded] = useState<PostT[]>([]);
  const queue = useMemo(() => [...(opening ?? []), ...added], [opening, added]);
  const queueRef = useRef(queue);
  queueRef.current = queue;

  const loading = useRef(false);
  const more = async () => {
    if (loading.current) return;
    loading.current = true;
    try {
      const queued = queueRef.current.map((p) => p.id);
      const lined = new Set(queued);
      let batch = nextBatch(poolRef.current(), loadRank(), lined);
      // Nothing unseen left: older videos come from the archive before anything repeats.
      while (!batch.length) {
        if (!archive.current) {
          const manifest = await fetchManifest();
          archive.current = { next: (manifest?.archivePages ?? 0) - 1, posts: [] };
        }
        const k = archive.current.next;
        if (k < 0) break;
        archive.current.next = k - 1;
        const page = await fetchArchivePage(k);
        archive.current.posts.push(...page.filter((p) => postIsShort(p, {})));
        batch = nextBatch(poolRef.current(), loadRank(), lined);
      }
      if (!batch.length) {
        const saved = loadRank();
        const again = refill(poolRef.current(), saved, queued);
        if (again.state !== saved) saveRank(again.state);
        batch = again.batch;
      }
      if (batch.length) setAdded((list) => [...list, ...batch]);
    } finally {
      loading.current = false;
    }
  };

  const opener = queue[0];
  if (!opener) {
    return (
      <Page>
        <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-6 py-20 text-center">
          <div className="grid h-20 w-20 place-items-center rounded-full bg-gradient-primary shadow-glow">
            <Clapperboard className="h-9 w-9 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold">No Shorts yet</h1>
          <p className="text-sm text-muted-foreground">
            Vertical videos will show up here as soon as they're posted.
          </p>
          <Link
            to="/"
            className="rounded-full bg-primary px-5 py-2 font-semibold text-primary-foreground"
          >
            Browse videos
          </Link>
        </div>
      </Page>
    );
  }
  return (
    <ShortsPlayer
      shorts={queue}
      startId={opener.id}
      ads={ads}
      onNearEnd={() => {
        void more();
      }}
      onShare={(post) => {
        shareLink({
          title: post.title,
          text: `Watch ${post.title || "this"} on LoopgramChannel`,
          url: `${location.origin}/shorts/${post.id}`,
        });
      }}
    />
  );
}
