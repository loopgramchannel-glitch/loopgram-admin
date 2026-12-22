import { describe, expect, it } from "vitest";
import {
  MEDIA_LIMIT_MAX,
  MEDIA_LIMIT_MIN,
  MEDIA_PAGE_SIZES,
  clampMediaLimit,
} from "@/lib/media-page";

describe("media page sizes", () => {
  it("offers sizes up to the R2 listing cap of 1000", () => {
    expect(MEDIA_PAGE_SIZES).toEqual([50, 100, 250, 500, 1000]);
    expect(Math.max(...MEDIA_PAGE_SIZES)).toBe(MEDIA_LIMIT_MAX);
  });

  it("clamps limits into the safe listing range", () => {
    expect(clampMediaLimit(250)).toBe(250);
    expect(clampMediaLimit(5)).toBe(MEDIA_LIMIT_MIN);
    expect(clampMediaLimit(9999)).toBe(MEDIA_LIMIT_MAX);
    expect(clampMediaLimit(NaN)).toBe(250);
    expect(clampMediaLimit(1234.9)).toBe(1000);
  });
});
