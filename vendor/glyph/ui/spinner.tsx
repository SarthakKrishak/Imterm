// Vendored from Glyph (packages/ui/src/spinner/spinner.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text, useAnimation } from 'ink';
import { gradientAt, toneColor, useGlyph, useGradientStops, useSpinnerPreset, type SpinnerName, type Tone } from '@glyph/core';
import { ShimmerText } from './shimmer-text';

export type SpinnerStatus = 'loading' | 'success' | 'error' | 'warning' | 'idle';

export interface SpinnerProps {
  /** Text shown next to the spinner. */
  label?: string;
  /** Spinner preset name (dots, arc, flower, orbit, wave…). Defaults to the theme's spinner. */
  type?: SpinnerName;
  /** Color tone of the spinner glyph. Use `gradient` to cycle through the theme gradient. */
  tone?: Tone | 'gradient';
  /**
   * Replace the spinner with a status icon when work finishes.
   * @default 'loading'
   */
  status?: SpinnerStatus;
  /** Dimmed text shown after the label (e.g. elapsed time). */
  detail?: string;
  /** Sweep a shimmer across the label while loading. */
  shimmer?: boolean;
}

export function Spinner({ label, type, tone = 'accent', status = 'loading', detail, shimmer = false }: SpinnerProps) {
  const { theme, glyphs, caps, screenReader } = useGlyph();
  const preset = useSpinnerPreset(type);
  const stops = useGradientStops();
  const animate = status === 'loading' && caps.motion && !screenReader;
  const { frame } = useAnimation({ interval: preset.interval, isActive: animate });

  let icon: string;
  let color: string | undefined;
  switch (status) {
    case 'success':
      icon = glyphs.tick;
      color = theme.colors.success;
      break;
    case 'error':
      icon = glyphs.cross;
      color = theme.colors.danger;
      break;
    case 'warning':
      icon = glyphs.warning;
      color = theme.colors.warning;
      break;
    case 'idle':
      icon = glyphs.circle;
      color = theme.colors.subtle;
      break;
    default:
      icon = animate ? preset.frames[frame % preset.frames.length]! : glyphs.ellipsis;
      color =
        tone === 'gradient'
          ? stops
            ? gradientAt(stops, (Math.sin(frame / 6) + 1) / 2)
            : theme.colors.accent
          : toneColor(theme, tone);
  }

  const loading = status === 'loading';
  return (
    <Box gap={1} flexShrink={1} minWidth={0}>
      <Text color={color}>{icon}</Text>
      {label !== undefined &&
        (loading && shimmer ? (
          <ShimmerText color={theme.colors.fg}>{label}</ShimmerText>
        ) : (
          <Text color={status === 'idle' ? theme.colors.muted : theme.colors.fg} wrap="truncate-end">
            {label}
          </Text>
        ))}
      {detail !== undefined && (
        <Text color={theme.colors.subtle} wrap="truncate-end">
          {detail}
        </Text>
      )}
    </Box>
  );
}
