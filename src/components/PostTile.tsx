// YouTube-style video card: 16:9 thumbnail, channel avatar, 2-line title, meta line.
import { Link } from "@tanstack/react-router";
import type { PostT } from "@/lib/posts";
import { PostThumb, SourceBadge } from "@/components/PostView";
import { timeAgo } from "@/lib/posts-query";
import { niceTitle } from "@/lib/discover";

export function PostTile({
  post,
  compact = false,
}: {
  post: PostT;
  compact?: boolean;
}) {
  const v = "";
  const title = niceTitle(post, "Video");
  if (compact) {
    return (
      <Link
        to="/post/$id"
        params={{ id: post.id }}
        className="flex gap-3 rounded-lg p-1 hover:bg-accent"
      >
        <div className="relative w-40 shrink-0">
          <PostThumb post={post} className="aspect-video w-full rounded-lg" />
          <SourceBadge url={post.videoUrl} className="absolute bottom-1 right-1 bg-background/90" />
        </div>
        <div className="min-w-0">
          <h3 className="line-clamp-2 text-sm font-medium leading-snug">{title}</h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {v}
            {timeAgo(post.createdAt)}
          </p>
        </div>
      </Link>
    );
  }
  return (
    <Link to="/post/$id" params={{ id: post.id }} className="group block">
      <div className="relative overflow-hidden sm:rounded-xl">
        <PostThumb
          post={post}
          className="aspect-video w-full transition-transform group-hover:scale-[1.02]"
        />
        <SourceBadge url={post.videoUrl} className="absolute bottom-2 right-2 bg-background/90" />
      </div>
      <div className="px-3 pt-3 sm:px-0">
        <div className="min-w-0">
          <h3 className="line-clamp-2 font-medium leading-snug">{title}</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {v}
            {timeAgo(post.createdAt)}
          </p>
        </div>
      </div>
    </Link>
  );
}
