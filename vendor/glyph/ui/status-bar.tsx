// Vendored from Glyph (packages/ui/src/status-bar/status-bar.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text } from 'ink';
import { textWidth, toneColor, truncate, useContainerWidth, useGlyph, type Tone } from '@glyph/core';

const segW = (s: StatusSegment) => textWidth(s.text) + (s.pill ? 2 : 0);

export interface StatusSegment {
  text: string;
  tone?: Tone;
  bold?: boolean;
  /** 0 = always shown; higher values are dropped first on narrow terminals. */
  priority?: number;
  /** Render the segment as a filled pill (e.g. a mode indicator). */
  pill?: boolean;
}

export interface StatusBarProps {
  left?: StatusSegment[];
  right?: StatusSegment[];
  /** Draw a divider line above the bar. @default false */
  border?: boolean;
  /** Draw the bar on the raised surface color. @default false */
  background?: boolean;
}

/**
 * Single-line status bar with left and right groups.
 * Segments are dropped by priority, then the left group truncates, so the bar
 * never wraps — at any width.
 */
export function StatusBar({ left = [], right = [], border = false, background = false }: StatusBarProps) {
  const { theme, glyphs } = useGlyph();
  const { ref, width } = useContainerWidth();
  const sep = ` ${glyphs.separator} `;

  type Seg = StatusSegment & { side: 'l' | 'r'; i: number };
  let segs: Seg[] = [...left.map((s, i) => ({ ...s, side: 'l' as const, i })), ...right.map((s, i) => ({ ...s, side: 'r' as const, i: i + 1000 }))];
  const total = (list: Seg[]) => {
    const group = (side: 'l' | 'r') => {
      const g = list.filter((s) => s.side === side);
      return g.reduce((n, s, k) => n + segW(s) + (k > 0 ? sep.length : 0), 0);
    };
    return group('l') + group('r') + 2 + (background ? 2 : 0);
  };
  for (const s of [...segs].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.i - a.i)) {
    if (total(segs) <= width) break;
    if ((s.priority ?? 0) > 0) segs = segs.filter((x) => x !== s);
  }

  const render = (list: Seg[], room: number) => {
    let used = 0;
    return list.map((s, k) => {
      const prefix = k > 0 ? sep : '';
      const avail = Math.max(0, room - used - prefix.length);
      const text = truncate(s.text, Math.max(0, avail - (s.pill ? 2 : 0)));
      used += prefix.length + textWidth(text) + (s.pill ? 2 : 0);
      const color = s.tone ? toneColor(theme, s.tone) : theme.colors.muted;
      if (s.pill && color?.startsWith('#')) {
        return (
          <Text key={s.i}>
            {prefix && <Text color={theme.colors.subtle}>{prefix}</Text>}
            <Text backgroundColor={color} color={theme.appearance === 'dark' ? '#0B0B10' : '#FFFFFF'} bold>
              {` ${text} `}
            </Text>
          </Text>
        );
      }
      return (
        <Text key={s.i}>
          {prefix && <Text color={theme.colors.subtle}>{prefix}</Text>}
          <Text color={s.tone ? toneColor(theme, s.tone) : theme.colors.muted} bold={s.bold}>
            {text}
          </Text>
        </Text>
      );
    });
  };

  const l = segs.filter((s) => s.side === 'l');
  const r = segs.filter((s) => s.side === 'r');
  const rightW = r.reduce((n, s, k) => n + segW(s) + (k > 0 ? sep.length : 0), 0);
  const leftRoom = Math.max(0, width - rightW - 2 - (background ? 2 : 0));

  return (
    <Box ref={ref} flexDirection="column" flexGrow={1} minWidth={0}>
      {border && <Text color={theme.colors.border}>{glyphs.line.repeat(width)}</Text>}
      <Box justifyContent="space-between" backgroundColor={background ? theme.colors.surface : undefined} paddingX={background ? 1 : 0}>
        <Text wrap="truncate">{render(l, leftRoom)}</Text>
        <Text wrap="truncate">{render(r, rightW)}</Text>
      </Box>
    </Box>
  );
}
