import { describe, expect, it } from "vitest";
import { niceTitle, pickTopTen } from "@/lib/discover";

describe("niceTitle", () => {
  it("hides saved file-name codes and uses the description instead", () => {
    expect(
      niceTitle(
        { title: "798bffcd4aba4640072c383c53f5933e 1795206768198", text: "why is this so funny" },
        "Video",
      ),
    ).toBe("why is this so funny");
  });
  it("falls back when both are empty or codes", () => {
    expect(niceTitle({ title: "798bffcd4aba4640072c383c53f5933e", text: "" }, "Video")).toBe(
      "Video",
    );
  });
  it("keeps real titles", () => {
    expect(niceTitle({ title: "How I feel with this jacket", text: "" }, "Video")).toBe(
      "How I feel with this jacket",
    );
  });
});

describe("owner picks for Explore", () => {
  const list = [
    { id: "a", title: "A", text: "", imageUrl: "a.jpg" },
    { id: "b", title: "B", text: "", imageUrl: "b.jpg" },
    { id: "c", title: "C", text: "", imageUrl: "c.jpg" },
  ];
  it("Top 10 starts with the owner's picks in their order, then fills automatically", () => {
    expect(
      pickTopTen(
        list,
        ["c", "gone", "a"],
        [list[1], list[0], list[2]].filter((p) => p !== undefined),
      ).map((p) => p.id),
    ).toEqual(["c", "a", "b"]);
  });
  it("Top 10 never shows more than 10", () => {
    const many = Array.from({ length: 15 }, (_, i) => ({ id: `p${i}` }));
    expect(pickTopTen(many, [], many)).toHaveLength(10);
  });
});
