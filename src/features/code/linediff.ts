// Which lines of a file differ from its last commit, for the Code view's change marks (the
// coloured bar and background VS Code shows). A Myers line diff on the part between the
// unchanged start and end; capped, so a huge rewrite costs a bounded amount and is shown as
// one modified block instead.

export interface LineChanges {
  /** 1-based inclusive line ranges in the current text. */
  added: [number, number][];
  modified: [number, number][];
  /** Lines removed just above this line (1-based); `lines + 1` means at the very end. */
  deleted: number[];
}

const MAX_MIDDLE = 20_000; // lines on either side, after trimming the common start and end
const MAX_D = 2_000; // edits Myers explores before giving up on detail

export function splitLines(text: string): string[] {
  if (text === "") return [];
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop(); // a final newline doesn't start a new line
  return lines;
}

/**
 * Myers' O(ND) diff on two id arrays. Returns, for the shortest edit script, the matched pairs
 * as [aIndex, bIndex] in order, or null when the edit distance exceeds `maxD`.
 */
export function myersMatches(a: Int32Array, b: Int32Array, maxD: number): [number, number][] | null {
  const n = a.length, m = b.length, max = n + m;
  const offset = max + 1;
  const v = new Int32Array(2 * max + 3);
  // trace[d] = the furthest x on each diagonal before step d (only the 2d+1 diagonals used).
  const trace: Int32Array[] = [];
  const limit = Math.min(max, maxD);
  for (let d = 0; d <= limit; d++) {
    trace.push(v.slice(offset - d - 1, offset + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1]) ? v[offset + k + 1] : v[offset + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[offset + k] = x;
      if (x >= n && y >= m) return backtrack(trace, d, n, m);
    }
  }
  return null;
}

/** Recover the matched pairs from the saved frontiers, walking from the end to the start. */
function backtrack(trace: Int32Array[], dEnd: number, n: number, m: number): [number, number][] {
  const pairs: [number, number][] = [];
  let x = n, y = m;
  for (let d = dEnd; d > 0; d--) {
    const v = trace[d];
    const at = (k: number) => v[k + d + 1]; // trace[d] starts at diagonal -d-1
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1)); // came by an insertion
    const prevK = down ? k + 1 : k - 1;
    const prevX = at(prevK);
    const prevY = prevX - prevK;
    const midX = down ? prevX : prevX + 1;
    const midY = down ? prevY + 1 : prevY;
    while (x > midX && y > midY) { pairs.push([x - 1, y - 1]); x--; y--; }
    x = prevX; y = prevY;
  }
  while (x > 0 && y > 0) { pairs.push([x - 1, y - 1]); x--; y--; }
  return pairs.reverse();
}

/** Changes from `oldText` (the last commit) to `newText` (the editor). */
export function lineChanges(oldText: string, newText: string): LineChanges {
  const out: LineChanges = { added: [], modified: [], deleted: [] };
  const a = splitLines(oldText), b = splitLines(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  if (start === endA && start === endB) return out;

  // Lines as small integers, so comparisons are cheap.
  const ids = new Map<string, number>();
  const idOf = (s: string) => { let i = ids.get(s); if (i === undefined) { i = ids.size; ids.set(s, i); } return i; };
  const ma = endA - start, mb = endB - start;
  let pairs: [number, number][] | null = null;
  if (ma <= MAX_MIDDLE && mb <= MAX_MIDDLE) {
    const ai = new Int32Array(ma), bi = new Int32Array(mb);
    for (let i = 0; i < ma; i++) ai[i] = idOf(a[start + i]);
    for (let i = 0; i < mb; i++) bi[i] = idOf(b[start + i]);
    pairs = myersMatches(ai, bi, MAX_D);
  }
  pairs ??= []; // too big to detail: the whole middle is one change

  // Hunks between matches: deleted lines from a, inserted lines in b.
  let pa = 0, pb = 0;
  const hunk = (aFrom: number, aTo: number, bFrom: number, bTo: number) => {
    const del = aTo - aFrom, ins = bTo - bFrom;
    const first = start + bFrom + 1, last = start + bTo; // 1-based, inclusive
    if (ins > 0 && del > 0) out.modified.push([first, last]);
    else if (ins > 0) out.added.push([first, last]);
    else if (del > 0) out.deleted.push(start + bFrom + 1);
  };
  for (const [x, y] of pairs) {
    if (x > pa || y > pb) hunk(pa, x, pb, y);
    pa = x + 1; pb = y + 1;
  }
  if (pa < ma || pb < mb) hunk(pa, ma, pb, mb);
  return out;
}

/** Every line of a file that isn't in the last commit yet. */
export function allAdded(text: string): LineChanges {
  const n = splitLines(text).length;
  return { added: n ? [[1, n]] : [], modified: [], deleted: [] };
}
