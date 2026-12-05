// Vendored from Glyph (packages/core/src/braille.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * A tiny braille "pixel" canvas: every terminal cell holds 2×4 dots, so a
 * 10×5 cell area is a 20×20 dot canvas. Used for rings, helixes and orbits.
 */

// Dot bit for (x, y) inside a cell, per the Unicode braille layout.
const BIT = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
] as const;

export interface BrailleCell {
  ch: string;
  color: string | undefined;
}

export class BrailleCanvas {
  readonly cols: number;
  readonly rows: number;
  private bits: Uint8Array;
  private colors: (string | undefined)[];
  private weight: Float32Array;

  constructor(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
    this.bits = new Uint8Array(cols * rows);
    this.colors = new Array(cols * rows).fill(undefined);
    this.weight = new Float32Array(cols * rows).fill(-1);
  }

  /** Width / height in dots. */
  get width() {
    return this.cols * 2;
  }
  get height() {
    return this.rows * 4;
  }

  /**
   * Light the dot at (x, y). A cell takes the color of its highest-`weight`
   * dot, so brighter strokes win when two share a cell.
   */
  set(x: number, y: number, color?: string, weight = 0): void {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= this.width || yi >= this.height) return;
    const c = (yi >> 2) * this.cols + (xi >> 1);
    this.bits[c]! |= BIT[yi & 3]![xi & 1]!;
    if (weight >= this.weight[c]!) {
      this.weight[c] = weight;
      this.colors[c] = color;
    }
  }

  /** True when the cell already has any dot lit. */
  cellLit(col: number, row: number): boolean {
    return this.bits[row * this.cols + col]! !== 0;
  }

  /** Rows of cells; empty cells are spaces with no color. */
  cells(): BrailleCell[][] {
    return Array.from({ length: this.rows }, (_, r) =>
      Array.from({ length: this.cols }, (_, c) => {
        const i = r * this.cols + c;
        const b = this.bits[i]!;
        return { ch: b ? String.fromCharCode(0x2800 + b) : ' ', color: this.colors[i] };
      }),
    );
  }
}

/** Deterministic pseudo-random in [0, 1) for scramble effects (stable per seed). */
export function hash01(n: number): number {
  const x = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
}
