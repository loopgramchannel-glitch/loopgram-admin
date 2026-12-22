import { describe, expect, it } from "vitest";
import { chunk, purgeUrls } from "@/lib/cf-purge";

describe("purge on publish/delete", () => {
  it("flushes the feeds and the changed post, plain and build-keyed", () => {
    const u = purgeUrls(["abc-1"], "b9", ["loopgramchannel.com"]);
    expect(u).toContain("https://loopgramchannel.com/");
    expect(u).toContain("https://loopgramchannel.com/shorts?__b=b9");
    expect(u).toContain("https://loopgramchannel.com/post/abc-1");
    expect(u).toContain("https://loopgramchannel.com/post/abc-1?__b=b9");
  });
  it("ignores invalid ids", () => {
    expect(purgeUrls(["../x"], "b", ["h"]).some((x) => x.includes("post"))).toBe(false);
  });
  it("sends at most 30 URLs per call", () => {
    expect(chunk(Array.from({ length: 61 }, (_, i) => i)).map((c) => c.length)).toEqual([
      30, 30, 1,
    ]);
  });
});
