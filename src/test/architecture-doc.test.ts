import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CACHE_FIVE_MIN, CACHE_FOREVER, CACHE_LATEST } from "@/lib/static-feed";

const doc = readFileSync("docs/ARCHITECTURE.md", "utf8");
const shell = readFileSync("src/components/Shell.tsx", "utf8");

// Rebuild spec Step 1: docs/ARCHITECTURE.md contains Parts 0-9 and matches the code.
describe("docs/ARCHITECTURE.md", () => {
  it("contains Parts 0 to 9, plus 1B and 7B", () => {
    for (let part = 0; part <= 9; part++) expect(doc).toMatch(new RegExp(`^## Part ${part} `, "m"));
    expect(doc).toMatch(/^### Part 1B /m);
    expect(doc).toMatch(/^### Part 7B /m);
  });
  it("names only files that exist", () => {
    const paths = [...doc.matchAll(/`((?:src|worker|db|scripts|docs)\/[\w./-]+\.\w+)`/g)].map((m) => m[1] ?? "");
    expect(paths.length).toBeGreaterThan(15);
    expect(paths.filter((path) => !existsSync(path))).toEqual([]);
  });
  it("states the cache values the code uses", () => {
    for (const rule of [CACHE_LATEST, CACHE_FIVE_MIN, CACHE_FOREVER]) expect(doc).toContain(rule);
  });
  it("describes none of the old movie site and makes no audience-size claim", () => {
    expect(doc).not.toMatch(/tmdb|dynamo|upstash|redis|billion/i);
  });
});

describe("Step 1 page frame", () => {
  it("has Home, Shorts and Explore in the nav, and search, Install and Data Saver in the top bar", () => {
    for (const word of ["Home", "Shorts", "Explore", "InstallButton", "DataSaverToggle", "/search"])
      expect(shell).toContain(word);
  });
});
