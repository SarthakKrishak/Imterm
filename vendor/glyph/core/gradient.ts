// Vendored from Glyph (packages/core/src/gradient.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Color math for gradients, shimmer and tinted surfaces.
 * Pure functions on hex strings; anything that is not a hex color passes through.
 */
import { useGlyph } from './provider.js';

export type RGB = [number, number, number];

export function parseHex(color: string | undefined): RGB | null {
  if (!color || color[0] !== '#') return null;
  let h = color.slice(1);
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  if (h.length !== 6) return null;
  const n = Number.parseInt(h, 16);
  if (Number.isNaN(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function toHex([r, g, b]: RGB): string {
  const c = (v: number) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`.toUpperCase();
}

/** Linear blend of two colors. `t` = 0 → a, 1 → b. Non-hex inputs return `a`. */
export function mix(a: string | undefined, b: string | undefined, t: number): string | undefined {
  const x = parseHex(a);
  const y = parseHex(b);
  if (!x || !y) return a;
  return toHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
}

/** Color at position `t` (0..1) along a multi-stop gradient. */
export function gradientAt(stops: readonly string[], t: number): string | undefined {
  if (stops.length === 0) return undefined;
  if (stops.length === 1) return stops[0];
  const p = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(p));
  return mix(stops[i], stops[i + 1], p - i);
}

/** `n` evenly spaced colors along a gradient. */
export function gradientColors(stops: readonly string[], n: number): (string | undefined)[] {
  if (n <= 0) return [];
  if (n === 1) return [gradientAt(stops, 0)];
  return Array.from({ length: n }, (_, i) => gradientAt(stops, i / (n - 1)));
}

/** True when every stop is a hex color (named colors can't be interpolated). */
export function isGradient(stops: readonly (string | undefined)[] | undefined): stops is string[] {
  return Boolean(stops && stops.length >= 2 && stops.every((s) => parseHex(s) !== null));
}

/**
 * A soft tinted background for a tone color: the color blended toward the
 * theme background. Returns undefined for non-hex (mono) themes.
 */
export function tint(color: string | undefined, background: string | undefined, appearance: 'dark' | 'light', amount = 0.82): string | undefined {
  if (!parseHex(color)) return undefined;
  return mix(color, background ?? (appearance === 'dark' ? '#000000' : '#FFFFFF'), amount);
}

/** Triangle wave in [0,1] — loops a gradient position back and forth smoothly. */
export function pingPong(x: number): number {
  const m = ((x % 2) + 2) % 2;
  return m > 1 ? 2 - m : m;
}

/**
 * The gradient to use right now, or `undefined` when gradients should not be
 * drawn (mono theme, 16-color terminals, NO_COLOR).
 */
export function useGradientStops(override?: readonly string[]): string[] | undefined {
  const { theme, caps } = useGlyph();
  const stops = override ?? theme.gradient;
  if (caps.colorLevel !== 0 && caps.colorLevel < 2) return undefined;
  return isGradient(stops) ? [...stops] : undefined;
}
