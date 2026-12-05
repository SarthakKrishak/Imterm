// Vendored from Glyph (packages/core/src/text.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import stringWidth from 'string-width';
import cliTruncate from 'cli-truncate';
import wrapAnsi from 'wrap-ansi';

/** Visible width of a string in terminal cells (handles CJK, emoji, ANSI). */
export function textWidth(text: string): number {
  return stringWidth(text);
}

export type TruncatePosition = 'start' | 'middle' | 'end';

/** Truncate to `width` cells with an ellipsis. Never returns a string wider than `width`. */
export function truncate(text: string, width: number, position: TruncatePosition = 'end'): string {
  if (width <= 0) return '';
  if (stringWidth(text) <= width) return text;
  return cliTruncate(text, width, { position, truncationCharacter: '…' });
}

/** Pad (or truncate) a string to exactly `width` cells. */
export function fit(text: string, width: number, align: 'left' | 'right' | 'center' = 'left'): string {
  const t = truncate(text, width);
  const gap = Math.max(0, width - stringWidth(t));
  if (align === 'right') return ' '.repeat(gap) + t;
  if (align === 'center') {
    const left = Math.floor(gap / 2);
    return ' '.repeat(left) + t + ' '.repeat(gap - left);
  }
  return t + ' '.repeat(gap);
}

/** Word-wrap text to `width` cells (hard-breaks words longer than a line). Trims spaces at line breaks. */
export function wrap(text: string, width: number): string[] {
  if (width <= 0) return [];
  return wrapAnsi(text, width, { hard: true, trim: true }).split('\n');
}

export interface ColumnSpec {
  /** Minimum width in cells. */
  min: number;
  /** Ideal width (usually content width). */
  ideal: number;
  /** Relative growth weight once ideals are satisfied. */
  grow?: number;
  /** Lower = more important. Columns with higher priority values are dropped first. */
  priority?: number;
}

/**
 * Responsive column solver.
 * Given `available` cells (excluding gaps), returns widths for each column, or
 * `null` for columns that must be hidden because even their minimum does not fit.
 * Hides lowest-importance (highest `priority`) columns first, then shrinks
 * the widest columns toward their minimums.
 */
export function solveColumns(specs: readonly ColumnSpec[], available: number, gap = 0): (number | null)[] {
  const visible = specs.map(() => true);
  // Flexible (grow) columns hold free text that truncates gracefully, so they
  // only need their minimum; fixed columns need their ideal width to stay readable.
  const need = (c: ColumnSpec) => ((c.grow ?? 0) > 0 ? c.min : c.ideal);
  const sumOf = () =>
    specs.reduce((s, c, i) => (visible[i] ? s + need(c) : s), 0) + gap * Math.max(0, visible.filter(Boolean).length - 1);

  // Hiding a less important column beats truncating every column: drop optional
  // columns (priority > 0, least important first) until the needed widths fit.
  const dropOrder = specs
    .map((c, i) => ({ i, p: c.priority ?? 0 }))
    .filter((x) => x.p > 0)
    .sort((a, b) => b.p - a.p || b.i - a.i);
  for (const { i } of dropOrder) {
    if (sumOf() <= available || visible.filter(Boolean).length <= 1) break;
    visible[i] = false;
  }

  const idx = specs.map((_, i) => i).filter((i) => visible[i]);
  const space = Math.max(0, available - gap * Math.max(0, idx.length - 1));
  const widths = new Map<number, number>();
  for (const i of idx) widths.set(i, specs[i]!.ideal);

  let total = idx.reduce((s, i) => s + widths.get(i)!, 0);
  // Shrink the widest shrinkable column one cell at a time.
  while (total > space) {
    let widest = -1;
    for (const i of idx) {
      const w = widths.get(i)!;
      if (w > specs[i]!.min && (widest === -1 || w > widths.get(widest)!)) widest = i;
    }
    if (widest === -1) break;
    widths.set(widest, widths.get(widest)! - 1);
    total--;
  }
  // Distribute leftover space by grow weight.
  const growers = idx.filter((i) => (specs[i]!.grow ?? 0) > 0);
  const weight = growers.reduce((s, i) => s + specs[i]!.grow!, 0);
  if (total < space && weight > 0) {
    const extra = space - total;
    let given = 0;
    growers.forEach((i, n) => {
      const add = n === growers.length - 1 ? extra - given : Math.floor((extra * specs[i]!.grow!) / weight);
      widths.set(i, widths.get(i)! + add);
      given += add;
    });
  }
  return specs.map((_, i) => (visible[i] ? widths.get(i)! : null));
}

export function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}
