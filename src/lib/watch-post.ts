import type { QueryClient } from "@tanstack/react-query";
import { postQuery } from "./posts-query";
import type { PostT } from "./posts";

/** Only the selected post blocks SSR; the feed is requested after hydration. */
export function loadWatchPost(client: QueryClient, id: string) {
  return client.ensureQueryData(postQuery(id));
}

/** Keep existing swipe indices stable when deferred recommendations arrive. */
export function appendWatchShorts(current: PostT[], incoming: PostT[]): PostT[] {
  const seen = new Set(current.map((post) => post.id));
  const extra = incoming.filter((post) => {
    if (seen.has(post.id)) return false;
    seen.add(post.id);
    return true;
  });
  return extra.length ? [...current, ...extra] : current;
}
