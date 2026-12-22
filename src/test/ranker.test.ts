import { describe, expect, it } from "vitest";
import {
  applySignal,
  decay,
  emptyState,
  markSeen,
  nextBatch,
  partialClear,
  poolOrderScore,
  rankAll,
  score,
  signalFor,
  SEEN_MAX,
  type Candidate,
} from "@/lib/ranker";

const c = (id: string, tags: string[] = [], pinned = false): Candidate => ({ id, tags, pinned });
const pool = (n: number) => Array.from({ length: n }, (_, i) => c(`p${i}`));
const zero = () => 0;

describe("local For You ranker", () => {
  it("scores pool order from 1 at the front towards 0 at the end", () => {
    expect(poolOrderScore(0, 10)).toBe(1);
    expect(poolOrderScore(5, 10)).toBe(0.5);
    expect(poolOrderScore(0, 0)).toBe(0);
  });

  it("uses 0.5 pool order + 0.3 liking (capped at 3) + 0.2 random + 0.2 for featured", () => {
    const state = { seen: [], affinity: { nba: 2, dunk: 5 } };
    expect(score(c("a"), 0, 10, emptyState(), zero)).toBeCloseTo(0.5);
    expect(score(c("a", ["nba"]), 0, 10, state, zero)).toBeCloseTo(0.5 + 0.3 * 2);
    expect(score(c("a", ["nba", "dunk"]), 0, 10, state, zero)).toBeCloseTo(0.5 + 0.3 * 3);
    expect(score(c("a", [], true), 0, 10, emptyState(), () => 1)).toBeCloseTo(0.5 + 0.2 + 0.2);
  });

  it("returns batches of 10 and never repeats a seen id", () => {
    let state = emptyState();
    const list = pool(25);
    const first = nextBatch(list, state, new Set(), zero);
    expect(first.map((x) => x.id)).toEqual(list.slice(0, 10).map((x) => x.id));
    for (const x of first) state = markSeen(state, x.id);
    const second = nextBatch(list, state, new Set(), zero);
    expect(second).toHaveLength(10);
    expect(second.some((x) => first.includes(x))).toBe(false);
    for (const x of second) state = markSeen(state, x.id);
    expect(nextBatch(list, state, new Set(), zero)).toHaveLength(5);
  });

  it("drops hidden ids and duplicate ids", () => {
    const list = [c("a"), c("b"), c("a"), c("d")];
    expect(rankAll(list, emptyState(), new Set(["b"]), zero).map((x) => x.id)).toEqual(["a", "d"]);
  });

  it("puts a liked tag ahead of a better pool position", () => {
    const list = [c("first"), c("liked", ["nba"])];
    const state = applySignal(emptyState(), ["nba"], "watched");
    expect(rankAll(list, state, new Set(), zero)[0]?.id).toBe("liked");
  });

  it("adds 1 for watched or replayed and takes off 0.5 for a quick skip", () => {
    let state = applySignal(emptyState(), ["nba"], "watched");
    state = applySignal(state, ["nba"], "replayed");
    state = applySignal(state, ["nba", "golf"], "skipped");
    expect(state.affinity).toEqual({ nba: 1.5, golf: -0.5 });
  });

  it("reads the signal from how a video was watched", () => {
    expect(signalFor(8, 10, false)).toBe("watched");
    expect(signalFor(7.9, 10, false)).toBeNull();
    expect(signalFor(1.9, 30, false)).toBe("skipped");
    expect(signalFor(3, 30, true)).toBe("replayed");
    expect(signalFor(5, 0, false)).toBeNull();
  });

  it("fades likings by 0.98 on a new visit", () => {
    expect(decay({ seen: [], affinity: { nba: 1 } }).affinity["nba"]).toBeCloseTo(0.98);
  });

  it("keeps only the last 2000 seen ids and can forget the older half", () => {
    let state = emptyState();
    for (let i = 0; i < SEEN_MAX + 5; i++) state = markSeen(state, `p${i}`, i);
    expect(state.seen).toHaveLength(SEEN_MAX);
    expect(state.seen[0]?.[0]).toBe("p5");
    const cleared = partialClear(state);
    expect(cleared.seen).toHaveLength(SEEN_MAX / 2);
    expect(cleared.seen.at(-1)?.[0]).toBe(`p${SEEN_MAX + 4}`);
  });
});
