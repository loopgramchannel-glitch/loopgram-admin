// Local "For You" ranker. Everything here stays in this browser's own storage: nothing about
// what a visitor watches is ever sent anywhere, and no function in this file makes a request.
export type Candidate = { id: string; tags: string[]; pinned: boolean };
export type RankState = {
  /** [id, time watched] pairs, newest last, at most SEEN_MAX. */
  seen: [string, number][];
  /** tag -> how much this visitor likes it. */
  affinity: Record<string, number>;
};
export type Signal = "watched" | "replayed" | "skipped";

export const SEEN_MAX = 2000;
export const BATCH = 10;
export const SESSION_DECAY = 0.98;
const AFFINITY_CAP = 3;
const STORE_KEY = "lg:rank";
const SESSION_KEY = "lg:rank:session";
const DELTA: Record<Signal, number> = { watched: 1, replayed: 1, skipped: -0.5 };

export const emptyState = (): RankState => ({ seen: [], affinity: {} });

/** poolOrderScore: 1 for the first post of the combined pool list, falling towards 0 at the end. */
export const poolOrderScore = (index: number, poolLength: number) =>
  poolLength > 0 ? 1 - index / poolLength : 0;

export function score(
  c: Candidate,
  index: number,
  poolLength: number,
  state: RankState,
  random: () => number,
): number {
  let liking = 0;
  for (const t of c.tags) liking += state.affinity[t] ?? 0;
  return (
    0.5 * poolOrderScore(index, poolLength) +
    0.3 * Math.min(AFFINITY_CAP, liking) +
    0.2 * random() +
    (c.pinned ? 0.2 : 0)
  );
}

/** Every candidate not yet seen and not hidden, best first. */
export function rankAll<T extends Candidate>(
  pool: T[],
  state: RankState,
  hidden: ReadonlySet<string> = new Set(),
  random: () => number = Math.random,
): T[] {
  const seen = new Set(state.seen.map(([id]) => id));
  const picked = new Set<string>();
  const scored: { c: T; s: number }[] = [];
  pool.forEach((c, index) => {
    if (seen.has(c.id) || hidden.has(c.id) || picked.has(c.id)) return;
    picked.add(c.id);
    scored.push({ c, s: score(c, index, pool.length, state, random) });
  });
  return scored.sort((a, b) => b.s - a.s).map((x) => x.c);
}

/** The next batch of 10, never repeating a seen id. Empty when the pool has nothing unseen left. */
export function nextBatch<T extends Candidate>(
  pool: T[],
  state: RankState,
  hidden: ReadonlySet<string> = new Set(),
  random: () => number = Math.random,
  size = BATCH,
): T[] {
  return rankAll(pool, state, hidden, random).slice(0, size);
}

/**
 * Home "For You" order: videos not watched yet come first, best first; the ones already watched
 * follow in their published order, so Home never runs empty.
 */
export function orderForYou<T extends Candidate>(
  pool: T[],
  state: RankState,
  random: () => number = Math.random,
): T[] {
  const fresh = rankAll(pool, state, new Set(), random);
  const placed = new Set(fresh.map((c) => c.id));
  return [...fresh, ...pool.filter((c) => (placed.has(c.id) ? false : (placed.add(c.id), true)))];
}

/**
 * The next batch for an endless player. `queued` are the ids already lined up, oldest first.
 * When nothing unseen is left, the older half of the seen list is forgotten (again and again
 * if needed); when every video is already lined up, the list goes round again without jumping
 * straight back to the last three played.
 */
export function refill<T extends Candidate>(
  pool: T[],
  state: RankState,
  queued: readonly string[],
  random: () => number = Math.random,
  size = BATCH,
): { batch: T[]; state: RankState } {
  const lined = new Set(queued);
  let next = state;
  let batch = nextBatch(pool, next, lined, random, size);
  while (!batch.length && next.seen.length) {
    next = partialClear(next);
    batch = nextBatch(pool, next, lined, random, size);
  }
  if (!batch.length && pool.length) {
    const keep = Math.min(3, pool.length - 1);
    const recent = new Set(keep > 0 ? queued.slice(-keep) : []);
    batch = nextBatch(pool, { ...next, seen: [] }, recent, random, size);
  }
  return { batch, state: next };
}

export function markSeen(state: RankState, id: string, now = Date.now()): RankState {
  const seen = state.seen.filter(([x]) => x !== id);
  seen.push([id, now]);
  return { ...state, seen: seen.slice(-SEEN_MAX) };
}

/** watched at least 80% or replayed: +1 on each tag; skipped in under 2 seconds: -0.5. */
export function applySignal(state: RankState, tags: string[], signal: Signal): RankState {
  const affinity = { ...state.affinity };
  for (const t of tags) affinity[t] = (affinity[t] ?? 0) + DELTA[signal];
  return { ...state, affinity };
}

/** Which signal a finished viewing gives, if any. */
export function signalFor(watchedSeconds: number, duration: number, replayed: boolean): Signal | null {
  if (replayed) return "replayed";
  if (duration > 0 && watchedSeconds / duration >= 0.8) return "watched";
  if (watchedSeconds < 2) return "skipped";
  return null;
}

/** A new visit: every liking fades a little so old habits do not rule forever. */
export function decay(state: RankState): RankState {
  const affinity: Record<string, number> = {};
  for (const [t, n] of Object.entries(state.affinity)) {
    const next = n * SESSION_DECAY;
    if (Math.abs(next) >= 0.01) affinity[t] = next;
  }
  return { ...state, affinity };
}

/** Everything has been seen: forget the older half so the feed can go round again. */
export function partialClear(state: RankState): RankState {
  return { ...state, seen: state.seen.slice(Math.ceil(state.seen.length / 2)) };
}

function parse(text: string | null): RankState {
  try {
    const raw = JSON.parse(text ?? "null") as Partial<RankState> | null;
    if (!raw || typeof raw !== "object") return emptyState();
    const seen = Array.isArray(raw.seen)
      ? raw.seen.filter(
          (e): e is [string, number] =>
            Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "number",
        )
      : [];
    const affinity: Record<string, number> = {};
    if (raw.affinity && typeof raw.affinity === "object")
      for (const [t, n] of Object.entries(raw.affinity))
        if (typeof n === "number" && Number.isFinite(n)) affinity[t] = n;
    return { seen: seen.slice(-SEEN_MAX), affinity };
  } catch {
    return emptyState();
  }
}

/** Reads this browser's ranking memory; the first read of a visit applies the session fade. */
export function loadRank(): RankState {
  try {
    let state = parse(localStorage.getItem(STORE_KEY));
    if (!sessionStorage.getItem(SESSION_KEY)) {
      sessionStorage.setItem(SESSION_KEY, "1");
      state = decay(state);
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    }
    return state;
  } catch {
    return emptyState();
  }
}

export function saveRank(state: RankState): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch {
    /* storage full or blocked: ranking simply forgets */
  }
}
