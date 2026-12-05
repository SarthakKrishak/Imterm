// Vendored from Glyph (packages/ui/src/key-hints/key-hints.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text } from 'ink';
import { textWidth, useContainerWidth, useGlyph } from '@glyph/core';

export interface KeyHint {
  /** Key(s) as displayed, e.g. '↑↓', 'enter', '^C'. */
  keys: string;
  label: string;
  /** 0 = always visible. Higher numbers are dropped first when space is short. */
  priority?: number;
}

export interface KeyHintsProps {
  hints: KeyHint[];
  /**
   * - `plain`: bold keys, dim labels
   * - `caps`: keys drawn as raised key caps
   * @default 'plain'
   */
  variant?: 'plain' | 'caps';
}

/**
 * `↑↓ navigate · enter select · esc back` — drops low-priority hints to fit,
 * and falls back to keys-only on very narrow terminals.
 */
export function KeyHints({ hints, variant = 'plain' }: KeyHintsProps) {
  const { theme, glyphs } = useGlyph();
  const { ref, width } = useContainerWidth();
  const caps = variant === 'caps' && theme.colors.surfaceRaised !== undefined;
  const sep = caps ? '  ' : ` ${glyphs.separator} `;
  const keyW = (k: string) => textWidth(k) + (caps ? 2 : 0);

  const measure = (list: KeyHint[], withLabels: boolean) =>
    list.reduce((s, h, i) => s + keyW(h.keys) + (withLabels ? 1 + textWidth(h.label) : 0) + (i > 0 ? sep.length : 0), 0);

  let shown = hints.map((h, i) => ({ ...h, i }));
  const byDrop = [...shown].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || b.i - a.i);
  for (const h of byDrop) {
    if (measure(shown, true) <= width) break;
    if ((h.priority ?? 0) > 0) shown = shown.filter((x) => x.i !== h.i);
  }
  const labels = measure(shown, true) <= width;

  return (
    <Box ref={ref} flexGrow={1} minWidth={0}>
      <Text wrap="truncate">
        {shown.map((h, n) => (
          <Text key={h.i}>
            {n > 0 && <Text color={theme.colors.subtle}>{sep}</Text>}
            {caps ? (
              <Text backgroundColor={theme.colors.surfaceRaised} color={theme.colors.fg} bold>
                {` ${h.keys} `}
              </Text>
            ) : (
              <Text color={theme.colors.fg} bold>
                {h.keys}
              </Text>
            )}
            {labels && <Text color={theme.colors.subtle}> {h.label}</Text>}
          </Text>
        ))}
      </Text>
    </Box>
  );
}
