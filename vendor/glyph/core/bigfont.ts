// Vendored from Glyph (packages/core/src/bigfont.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * A 5px-tall pixel font for banners. Rendered with half blocks (▀▄█) so two
 * pixel rows share one terminal row and pixels come out roughly square.
 */

const F: Record<string, string> = {
  A: '.##.|#..#|####|#..#|#..#',
  B: '###.|#..#|###.|#..#|###.',
  C: '.###|#...|#...|#...|.###',
  D: '###.|#..#|#..#|#..#|###.',
  E: '####|#...|###.|#...|####',
  F: '####|#...|###.|#...|#...',
  G: '.###|#...|#.##|#..#|.###',
  H: '#..#|#..#|####|#..#|#..#',
  I: '###|.#.|.#.|.#.|###',
  J: '..##|...#|...#|#..#|.##.',
  K: '#..#|#.#.|##..|#.#.|#..#',
  L: '#...|#...|#...|#...|####',
  M: '#...#|##.##|#.#.#|#...#|#...#',
  N: '#..#|##.#|#.##|#..#|#..#',
  O: '.##.|#..#|#..#|#..#|.##.',
  P: '###.|#..#|###.|#...|#...',
  Q: '.##.|#..#|#..#|#.##|.###',
  R: '###.|#..#|###.|#.#.|#..#',
  S: '.###|#...|.##.|...#|###.',
  T: '#####|..#..|..#..|..#..|..#..',
  U: '#..#|#..#|#..#|#..#|.##.',
  V: '#...#|#...#|#...#|.#.#.|..#..',
  W: '#...#|#...#|#.#.#|##.##|#...#',
  X: '#...#|.#.#.|..#..|.#.#.|#...#',
  Y: '#...#|.#.#.|..#..|..#..|..#..',
  Z: '####|...#|.##.|#...|####',
  '0': '.##.|#.##|##.#|#..#|.##.',
  '1': '.#.|##.|.#.|.#.|###',
  '2': '###.|...#|.##.|#...|####',
  '3': '###.|...#|.##.|...#|###.',
  '4': '#..#|#..#|####|...#|...#',
  '5': '####|#...|###.|...#|###.',
  '6': '.##.|#...|###.|#..#|.##.',
  '7': '####|...#|..#.|.#..|.#..',
  '8': '.##.|#..#|.##.|#..#|.##.',
  '9': '.##.|#..#|.###|...#|.##.',
  ' ': '..|..|..|..|..',
  '-': '...|...|###|...|...',
  '_': '...|...|...|...|###',
  '.': '.|.|.|.|#',
  ',': '..|..|..|.#|#.',
  '!': '#|#|#|.|#',
  '?': '###|..#|.#.|...|.#.',
  ':': '.|#|.|#|.',
  '/': '..#|..#|.#.|#..|#..',
  '+': '...|.#.|###|.#.|...',
  '>': '#..|.#.|..#|.#.|#..',
  '<': '..#|.#.|#..|.#.|..#',
  '*': '#.#|.#.|#.#|...|...',
  '◆': '..#..|.###.|#####|.###.|..#..',
};

/** Pixel rows for a string: 5 strings of '#' / '.', one column gap between letters. */
export function bigTextPixels(text: string): string[] {
  const rows = ['', '', '', '', ''];
  [...text.toUpperCase()].forEach((ch, n) => {
    const glyph = (F[ch] ?? F['?']!).split('|');
    for (let r = 0; r < 5; r++) rows[r] += (n > 0 ? '.' : '') + glyph[r]!;
  });
  return rows;
}

export type BigTextSize = 'sm' | 'lg';

/** Width in terminal cells a banner needs. */
export function bigTextWidth(text: string, size: BigTextSize = 'sm'): number {
  return (bigTextPixels(text)[0]?.length ?? 0) * (size === 'lg' ? 2 : 1);
}

/**
 * Render pixel rows to terminal lines.
 *  - sm: half blocks, 3 rows tall, 1 cell per pixel column
 *  - lg: full blocks, 5 rows tall, 2 cells per pixel column
 */
export function renderBigText(text: string, size: BigTextSize = 'sm', chars = { full: '█', top: '▀', bottom: '▄' }): string[] {
  const px = bigTextPixels(text);
  if (size === 'lg') return px.map((row) => [...row].map((p) => (p === '#' ? chars.full + chars.full : '  ')).join(''));
  const lines: string[] = [];
  for (let r = 0; r < 5; r += 2) {
    const top = px[r]!;
    const bottom = px[r + 1];
    let line = '';
    for (let c = 0; c < top.length; c++) {
      const t = top[c] === '#';
      const b = bottom?.[c] === '#';
      line += t && b ? chars.full : t ? chars.top : b ? chars.bottom : ' ';
    }
    lines.push(line);
  }
  return lines;
}
