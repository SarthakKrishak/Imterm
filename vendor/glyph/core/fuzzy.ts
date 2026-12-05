// Vendored from Glyph (packages/core/src/fuzzy.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Small, fast fuzzy matcher for command palettes, slash menus and pickers.
 * Subsequence match with bonuses for word starts and consecutive runs.
 */

export interface FuzzyMatch {
  score: number;
  /** Indices of matched characters in the target (for highlighting). */
  indices: number[];
}

const isBoundary = (text: string, i: number) => i === 0 || /[\s\-_/.:@]/.test(text[i - 1]!) || (/[a-z]/.test(text[i - 1]!) && /[A-Z]/.test(text[i]!));

export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  if (!query) return { score: 0, indices: [] };
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  // Fast path: contiguous substring scores highest.
  const sub = t.indexOf(q);
  if (sub !== -1) {
    const indices = Array.from({ length: q.length }, (_, k) => sub + k);
    return { score: 100 + (sub === 0 ? 50 : isBoundary(text, sub) ? 25 : 0) - sub * 0.5 - (t.length - q.length) * 0.1, indices };
  }
  const indices: number[] = [];
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    let found = -1;
    // Prefer a boundary match ahead, else the first occurrence.
    for (let j = ti; j < t.length; j++) {
      if (t[j] === ch) {
        if (found === -1) found = j;
        if (isBoundary(text, j)) {
          found = j;
          break;
        }
      }
    }
    if (found === -1) return null;
    score += 1 + (found === prev + 1 ? 5 : 0) + (isBoundary(text, found) ? 8 : 0) - Math.min(3, (found - ti) * 0.2);
    indices.push(found);
    prev = found;
    ti = found + 1;
  }
  return { score: score - (t.length - q.length) * 0.05, indices };
}

/** Filter and rank items by a fuzzy query. Stable for equal scores. */
export function fuzzyFilter<T>(items: readonly T[], query: string, text: (item: T) => string): { item: T; match: FuzzyMatch }[] {
  const out: { item: T; match: FuzzyMatch; i: number }[] = [];
  items.forEach((item, i) => {
    const match = fuzzyMatch(query.trim(), text(item));
    if (match) out.push({ item, match, i });
  });
  if (query.trim()) out.sort((a, b) => b.match.score - a.match.score || a.i - b.i);
  return out.map(({ item, match }) => ({ item, match }));
}
