// Vendored from Glyph (packages/ui/src/progress-bar/progress-bar.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text, useAnimation } from 'ink';
import { clamp, gradientAt, mix, parseHex, textWidth, toneColor, useContainerWidth, useGlyph, useGradientStops, type Tone } from '@glyph/core';

export interface ProgressBarProps {
  /** Progress between 0 and 1. Omit for an indeterminate bar. */
  value?: number;
  /** Label rendered before the bar. Hidden automatically when space is tight. */
  label?: string;
  /** Dimmed text after the percentage, e.g. "12.4 MB/s". Dropped first when narrow. */
  detail?: string;
  /** Show percentage after the bar. @default true */
  showPercent?: boolean;
  /** Fixed bar width. By default the bar fills the available width. */
  width?: number;
  /** Max width of the bar track when auto-sizing. @default 60 */
  maxWidth?: number;
  /** Flat tone color. Ignored when `gradient` is on and the terminal supports it. */
  tone?: Tone;
  /** Paint the fill with the theme gradient. @default true */
  gradient?: boolean;
  /**
   * - `smooth`: solid blocks with 1/8-cell precision
   * - `thin`: a sleek ━━━─── line
   * - `meter`: segmented ▰▰▰▱▱
   * @default 'smooth'
   */
  variant?: 'smooth' | 'thin' | 'meter';
}

const LABEL_MIN_TRACK = 12;

export function ProgressBar({
  value,
  label,
  detail,
  showPercent = true,
  width,
  maxWidth = 60,
  tone = 'accent',
  gradient = true,
  variant = 'smooth',
}: ProgressBarProps) {
  const { theme, glyphs, caps, screenReader } = useGlyph();
  const container = useContainerWidth();
  const stops = useGradientStops();
  const indeterminate = value === undefined;
  const { frame } = useAnimation({ interval: 50, isActive: indeterminate && caps.motion && !screenReader });

  const pct = indeterminate ? 0 : clamp(value, 0, 1);
  const pctText = showPercent && !indeterminate ? `${Math.round(pct * 100)}%`.padStart(4) : '';
  const available = container.width;

  // Responsive: drop detail, then the label, then the percentage, before squeezing the track.
  let labelText = label ?? '';
  let detailText = detail ?? '';
  let pctShown = pctText;
  const reserved = () =>
    (labelText ? textWidth(labelText) + 1 : 0) + (pctShown ? pctShown.length + 1 : 0) + (detailText ? textWidth(detailText) + 1 : 0);
  if (detailText && available - reserved() < LABEL_MIN_TRACK + 4) detailText = '';
  if (labelText && available - reserved() < LABEL_MIN_TRACK) labelText = '';
  if (pctShown && available - reserved() < 6) pctShown = '';
  const track = width ?? clamp(available - reserved(), 4, maxWidth);

  const flat = pct >= 1 ? theme.colors.success : toneColor(theme, tone);
  const useGrad = gradient && stops && pct < 1;
  const colorAt = (i: number) => (useGrad ? gradientAt(stops!, i / Math.max(1, track - 1)) : flat);
  const trackColor = theme.colors.border;

  const full = variant === 'thin' ? '━' : variant === 'meter' ? glyphs.meterFull : glyphs.barFull;
  const empty = variant === 'thin' ? glyphs.line : variant === 'meter' ? glyphs.meterEmpty : glyphs.barEmpty;

  let cells: { ch: string; color: string | undefined }[];
  if (indeterminate) {
    // A comet with a fading tail sweeping across the track.
    const size = Math.max(4, Math.floor(track / 4));
    const period = track + size;
    const head = (frame % period) - 1;
    cells = Array.from({ length: track }, (_, i) => {
      const d = head - i;
      if (d < 0 || d >= size) return { ch: empty, color: trackColor };
      const k = 1 - d / size;
      const head_ = gradOr(stops, i, track, flat);
      return { ch: full, color: parseHex(trackColor) && parseHex(head_) ? mix(trackColor, head_, Math.max(0.15, k)) : head_ };
    });
  } else {
    const exact = pct * track;
    const n = Math.floor(exact);
    const partials = variant === 'smooth' ? glyphs.barPartials : [''];
    const partialIdx = partials.length > 1 ? Math.floor((exact - n) * partials.length) : 0;
    const partial = n < track ? (partials[partialIdx] ?? '') : '';
    cells = Array.from({ length: track }, (_, i) =>
      i < n ? { ch: full, color: colorAt(i) } : i === n && partial ? { ch: partial, color: colorAt(i) } : { ch: empty, color: trackColor },
    );
  }

  // Merge runs of the same color into one <Text> to keep the tree small.
  const runs: { text: string; color: string | undefined }[] = [];
  for (const c of cells) {
    const last = runs.at(-1);
    if (last && last.color === c.color) last.text += c.ch;
    else runs.push({ text: c.ch, color: c.color });
  }

  return (
    <Box ref={container.ref} flexGrow={1} minWidth={0} gap={1}>
      {labelText && <Text color={theme.colors.fg}>{labelText}</Text>}
      <Text>
        {runs.map((r, i) => (
          <Text key={i} color={r.color}>
            {r.text}
          </Text>
        ))}
      </Text>
      {pctShown && (
        <Text color={pct >= 1 ? theme.colors.success : theme.colors.fg} bold={pct >= 1}>
          {pctShown}
        </Text>
      )}
      {detailText && <Text color={theme.colors.subtle}>{detailText}</Text>}
    </Box>
  );
}

function gradOr(stops: string[] | undefined, i: number, track: number, fallback: string | undefined) {
  return stops ? gradientAt(stops, i / Math.max(1, track - 1)) : fallback;
}
