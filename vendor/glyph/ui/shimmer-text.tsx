// Vendored from Glyph (packages/ui/src/shimmer-text/shimmer-text.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Text, useAnimation } from 'ink';
import { gradientAt, mix, parseHex, useGlyph, useGradientStops } from '@glyph/core';

export interface ShimmerTextProps {
  children: string;
  /** Base text color. Defaults to the theme's muted color. */
  color?: string;
  /** Peak color of the moving highlight. Defaults to the theme highlight. */
  highlight?: string;
  /** Use the theme gradient as the base color instead of a flat color. */
  gradient?: boolean;
  /** Half-width of the highlight band in cells. @default 3 */
  band?: number;
  /** Milliseconds per step. @default 70 */
  speed?: number;
  /** Stop the sweep (renders the base color). @default true */
  active?: boolean;
  bold?: boolean;
}

/**
 * A light band sweeping across text — the "Thinking…" shimmer of modern AI
 * CLIs. Static when motion is disabled or colors can't be blended.
 */
export function ShimmerText({ children, color, highlight, gradient = false, band = 3, speed = 70, active = true, bold = false }: ShimmerTextProps) {
  const { theme, caps, screenReader } = useGlyph();
  const stops = useGradientStops();
  const base = color ?? theme.colors.muted;
  const peak = highlight ?? theme.colors.highlight;
  const chars = [...children];
  const blendable = Boolean(parseHex(base) && parseHex(peak));
  const moving = active && caps.motion && !screenReader && blendable;
  const { frame } = useAnimation({ interval: speed, isActive: moving });

  if (!blendable) {
    return (
      <Text color={base} bold={bold}>
        {children}
      </Text>
    );
  }
  // Sweep across, then pause briefly off-screen before the next pass.
  const period = chars.length + band * 2 + 8;
  const pos = moving ? (frame % period) - band : -999;
  const n = Math.max(1, chars.length - 1);
  return (
    <Text bold={bold}>
      {chars.map((ch, i) => {
        const from = gradient && stops ? gradientAt(stops, i / n) : base;
        const d = Math.abs(i - pos);
        const k = d >= band ? 0 : Math.cos((d / band) * (Math.PI / 2)) ** 2;
        return (
          <Text key={i} color={k > 0 ? mix(from, peak, k) : from}>
            {ch}
          </Text>
        );
      })}
    </Text>
  );
}
