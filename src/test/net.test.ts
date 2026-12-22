import { beforeEach, describe, expect, it } from "vitest";
import {
  dataSaverOn,
  nextPreload,
  pickRendition,
  playUrl,
  rememberSound,
  setDataSaver,
  soundChosen,
} from "@/lib/net";

beforeEach(() => localStorage.clear());

describe("video size and data saver rules", () => {
  it("plays 360 when data saver is on or the network is slow", () => {
    expect(pickRendition({ effectiveType: "4g" }, true)).toBe(360);
    expect(pickRendition({ saveData: true, effectiveType: "4g" }, false)).toBe(360);
    for (const speed of ["slow-2g", "2g", "3g"])
      expect(pickRendition({ effectiveType: speed }, false)).toBe(360);
  });
  it("plays 540 on fast mobile data and 720 otherwise", () => {
    expect(pickRendition({ effectiveType: "4g", type: "cellular" }, false)).toBe(540);
    expect(pickRendition({ effectiveType: "4g", type: "wifi" }, false)).toBe(720);
    expect(pickRendition(undefined, false)).toBe(720);
  });
  it("builds the rendition address from the content hash and leaves other videos alone", () => {
    const hash = "0123456789abcdef";
    expect(playUrl({ hash, videoUrl: "" }, 540)).toMatch(new RegExp(`/v/${hash}_540\\.mp4$`));
    expect(playUrl({ hash: "", videoUrl: "https://example.com/a.mp4" }, 360)).toBe(
      "https://example.com/a.mp4",
    );
  });
  it("remembers the data saver switch and loads only the header of the next video while it is on", () => {
    expect(dataSaverOn()).toBe(false);
    expect(nextPreload()).toBe("auto");
    setDataSaver(true);
    expect(dataSaverOn()).toBe(true);
    expect(nextPreload()).toBe("metadata");
    setDataSaver(false);
    expect(dataSaverOn()).toBe(false);
  });
  it("starts muted until the visitor has turned sound on", () => {
    expect(soundChosen()).toBe(false);
    rememberSound(true);
    expect(soundChosen()).toBe(true);
  });
});
