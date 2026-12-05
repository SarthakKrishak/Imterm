// Vendored from Glyph (packages/ui/src/bar-chart/bar-chart.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text } from 'ink';
import { fit, gradientAt, textWidth, toneColor, useContainerWidth, useGlyph, useGradientStops, type Tone } from '@glyph/core';

export interface BarDatum {
  label: string;
  value: number;
  tone?: Tone;
}

export interface BarChartProps {
  data: BarDatum[];
  /** Format the value shown after each bar. */
  format?: (v: number) => string;
  /** Scale maximum. Defaults to the largest value. */
  max?: number;
  /** Paint bars with the theme gradient. @default true */
  gradient?: boolean;
  /** Sort bars by value, largest first. */
  sort?: boolean;
}

/** Horizontal bar chart with 1/8-cell precision, aligned labels and values. Bars scale to the container. */
export function BarChart({ data, format = (v) => String(Math.round(v * 100) / 100), max, gradient = true, sort = false }: BarChartProps) {
  const { theme, glyphs } = useGlyph();
  const stops = useGradientStops();
  const { ref, width } = useContainerWidth();
  const rows = sort ? [...data].sort((a, b) => b.value - a.value) : data;
  const top = max ?? Math.max(0, ...rows.map((d) => d.value));
  const labelW = Math.min(Math.max(0, ...rows.map((d) => textWidth(d.label))), Math.floor(width * 0.3));
  const valueW = Math.max(0, ...rows.map((d) => textWidth(format(d.value))));
  const showValues = width - labelW - valueW - 4 >= 8;
  const track = Math.max(4, width - labelW - 2 - (showValues ? valueW + 1 : 0));
  const partials = glyphs.barPartials;

  return (
    <Box ref={ref} flexDirection="column" flexGrow={1} minWidth={0}>
      {rows.map((d, i) => {
        const exact = top > 0 ? (Math.max(0, d.value) / top) * track : 0;
        const full = Math.floor(exact);
        const partial = partials.length > 1 ? (partials[Math.floor((exact - full) * partials.length)] ?? '') : '';
        const color = d.tone ? toneColor(theme, d.tone) : undefined;
        const cells = glyphs.barFull.repeat(full) + partial;
        return (
          <Box key={i}>
            <Text color={theme.colors.muted}>{fit(d.label, labelW)} </Text>
            <Text color={theme.colors.border}>{glyphs.lineVertical}</Text>
            <Text>
              {!color && gradient && stops
                ? [...cells].map((ch, c) => (
                    <Text key={c} color={gradientAt(stops, c / Math.max(1, track - 1))}>
                      {ch}
                    </Text>
                  ))
                : <Text color={color ?? theme.colors.accent}>{cells}</Text>}
            </Text>
            {showValues && (
              <Text color={theme.colors.fg} bold>
                {' '}
                {format(d.value)}
              </Text>
            )}
          </Box>
        );
      })}
    </Box>
  );
}
