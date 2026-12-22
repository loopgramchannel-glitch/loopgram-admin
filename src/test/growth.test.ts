import { describe, expect, it } from "vitest";
import {
  isYouTubeEnded,
  parseStartTime,
  postShareMeta,
  shareUrlAt,
} from "@/lib/growth";
import { Post } from "@/lib/posts";

const p = (id: string, extra = {}) => Post.parse({ id, createdAt: 1, title: "T " + id, ...extra });

describe("share previews", () => {
  it("uses the post title, picture and mp4", () => {
    const m = postShareMeta(
      p("abc", { imageUrl: "https://media.x/a.jpg", videoUrl: "https://media.x/a.mp4" }),
    );
    expect(m).toContainEqual({ property: "og:title", content: "T abc — LoopgramChannel" });
    expect(m).toContainEqual({ property: "og:image", content: "https://media.x/a.jpg" });
    expect(m).toContainEqual({ property: "og:video", content: "https://media.x/a.mp4" });
  });
  it("YouTube posts without a picture use the YouTube thumbnail", () => {
    expect(postShareMeta(p("abc", { videoUrl: "https://youtu.be/dQw4w9WgXcQ" }))).toContainEqual({
      property: "og:image",
      content: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
    });
  });
  it("omits image tags when there is no absolute picture", () => {
    expect(postShareMeta(p("abc")).some((t) => "property" in t && t.property === "og:image")).toBe(
      false,
    );
  });
});

describe("timestamp share", () => {
  it("adds t= seconds", () =>
    expect(shareUrlAt("https://x.com/post/a", 45.7)).toBe("https://x.com/post/a?t=45"));
  it("shares from the start under 3 seconds", () =>
    expect(shareUrlAt("https://x.com/post/a?t=9", 1)).toBe("https://x.com/post/a"));
  it("reads 45, 45s, 1m30s", () => {
    expect(parseStartTime("45")).toBe(45);
    expect(parseStartTime("45s")).toBe(45);
    expect(parseStartTime("1m30s")).toBe(90);
    expect(parseStartTime("abc")).toBe(0);
    expect(parseStartTime(null)).toBe(0);
  });
});

describe("up next after YouTube ends", () => {
  it("detects the ended state only", () => {
    expect(isYouTubeEnded(JSON.stringify({ event: "onStateChange", info: 0 }))).toBe(true);
    expect(
      isYouTubeEnded(JSON.stringify({ event: "infoDelivery", info: { playerState: 0 } })),
    ).toBe(true);
    expect(isYouTubeEnded(JSON.stringify({ event: "onStateChange", info: 1 }))).toBe(false);
    expect(isYouTubeEnded("junk")).toBe(false);
  });
});
