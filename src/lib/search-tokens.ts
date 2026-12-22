// Shared by the publisher (which writes the search files) and the browser (which reads them),
// so both cut words the same way. Pure: no network, no storage.
const STOPWORDS = new Set(
  "the and for with you are this that from not but was has have had how who why what when your they them then than too very will into its our his her".split(
    " ",
  ),
);

export type Token = { word: string; prefix: string };

export const normalizeText = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Words of a title, tag list or search box: lowercase, accents removed, short and filler words dropped. */
export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  const seen = new Set<string>();
  for (const word of normalizeText(text).split(/[^\p{L}\p{N}]+/u)) {
    if (!word || seen.has(word)) continue;
    const latin = /^[a-z0-9]+$/.test(word);
    // Latin words file under their first 3 letters; other scripts under their first 2 characters.
    const chars = [...word];
    if (latin ? word.length < 3 || STOPWORDS.has(word) : chars.length < 2) continue;
    seen.add(word);
    out.push({ word, prefix: latin ? word.slice(0, 3) : chars.slice(0, 2).join("") });
  }
  return out;
}

/** A topic tag as it appears in file names and links: lowercase letters, digits and dashes. */
export function tagSlug(raw: string): string {
  return normalizeText(raw)
    .replace(/^#+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 30);
}

/** Address of one search file. Page 0 has no page suffix. */
export function shardKey(prefix: string, page = 0): string {
  return `search/idx/${prefix}${page > 0 ? `.p${page}` : ""}.json`;
}

export type SearchEntry = { id: string; title: string; thumb: string; tags: string[] };

/** Entries that contain every word of the query (a query word may be the start of a longer word). */
export function matchEntries<T extends { title: string; tags: string[] }>(
  entries: T[],
  query: Token[],
): T[] {
  if (!query.length) return [];
  return entries.filter((e) => {
    const words = tokenize(`${e.title} ${e.tags.join(" ")}`).map((t) => t.word);
    return query.every((q) => words.some((w) => w.startsWith(q.word)));
  });
}
