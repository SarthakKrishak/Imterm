// Vendored from Glyph (packages/ui/src/sparkline/sparkline.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text } from 'ink';
import { gradientAt, toneColor, useContainerWidth, useGlyph, useGradientStops, type Tone } from '@glyph/core';

export interface SparklineProps {
  data: number[];
  /** Fixed width; by default fills available width (data is resampled to fit). */
  width?: number;
  /** Max width when auto-sizing. @default 40 */
  maxWidth?: number;
  tone?: Tone;
  /** Label before the sparkline. */
  label?: string;
  /** Show the latest value after the sparkline. */
  showValue?: boolean | ((v: number) => string);
  /** Color each bar by its height using the theme gradient. */
  gradient?: boolean;
}

/** Resample `data` to `n` points by averaging buckets (or repeating when upsampling). */
export function resample(data: number[], n: number): number[] {
  if (n <= 0 || data.length === 0) return [];
  if (data.length <= n) return data;
  const out: number[] = [];
  const step = data.length / n;
  for (let i = 0; i < n; i++) {
    const from = Math.floor(i * step);
    const to = Math.max(from + 1, Math.floor((i + 1) * step));
    const slice = data.slice(from, to);
    out.push(slice.reduce((a, b) => a + b, 0) / slice.length);
  }
  return out;
}

export function Sparkline({ data, width, maxWidth = 40, tone = 'accent', label, showValue = false, gradient = false }: SparklineProps) {
  const { theme, glyphs } = useGlyph();
  const stops = useGradientStops();
  const container = useContainerWidth(width);
  const last = data.at(-1);
  const valueText = showValue && last !== undefined ? (typeof showValue === 'function' ? showValue(last) : String(Math.round(last * 100) / 100)) : '';
  const reserved = (label ? label.length + 1 : 0) + (valueText ? valueText.length + 1 : 0);
  const n = Math.max(1, Math.min(maxWidth, container.width - reserved));
  const points = resample(data, n);
  const min = Math.min(...points);
  const max = Math.max(...points);
  const levels = glyphs.sparks;
  const levelOf = (v: number) => (max === min ? Math.floor(levels.length / 2) : Math.round(((v - min) / (max - min)) * (levels.length - 1)));
  const line = points.map((v) => levels[levelOf(v)]).join('');
  const painted =
    gradient && stops ? (
      <Text>
        {points.map((v, i) => (
          <Text key={i} color={gradientAt(stops, levelOf(v) / (levels.length - 1))}>
            {levels[levelOf(v)]}
          </Text>
        ))}
      </Text>
    ) : (
      <Text color={toneColor(theme, tone)}>{line}</Text>
    );

  return (
    <Box ref={container.ref} flexGrow={1} minWidth={0} gap={1}>
      {label && <Text color={theme.colors.muted}>{label}</Text>}
      {painted}
      {valueText && (
        <Text color={theme.colors.fg} bold>
          {valueText}
        </Text>
      )}
    </Box>
  );
}
