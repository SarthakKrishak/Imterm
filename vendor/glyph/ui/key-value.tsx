// Vendored from Glyph (packages/ui/src/key-value/key-value.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React from 'react';
import { Box, Text } from 'ink';
import { fit, textWidth, toneColor, truncate, useContainerWidth, useGlyph, type Tone, wrap } from '@glyph/core';

export interface KeyValueItem {
  label: string;
  value: string;
  tone?: Tone;
}

export interface KeyValueProps {
  items: KeyValueItem[];
  /** Below this container width, labels stack above values. @default 40 */
  stackBelow?: number;
  /** Fill the gap between label and value with dim leader dots. */
  leaders?: boolean;
}

/** Aligned `label  value` list. Long values wrap with a hanging indent; stacks when narrow. */
export function KeyValue({ items, stackBelow = 40, leaders = false }: KeyValueProps) {
  const { theme, glyphs } = useGlyph();
  const { ref, width } = useContainerWidth();
  const labelW = Math.min(Math.max(...items.map((i) => textWidth(i.label))) + (leaders ? 4 : 0), Math.floor(width * 0.45));
  const stacked = width < stackBelow;

  return (
    <Box ref={ref} flexDirection="column" flexGrow={1} minWidth={0}>
      {items.map((item, i) => {
        const color = item.tone ? toneColor(theme, item.tone) : theme.colors.fg;
        if (stacked) {
          return (
            <Box key={i} flexDirection="column" marginBottom={i < items.length - 1 ? 1 : 0}>
              <Text color={theme.colors.muted}>{item.label}</Text>
              <Text color={color}>{item.value}</Text>
            </Box>
          );
        }
        const lines = wrap(item.value, Math.max(4, width - labelW - 2));
        return (
          <Box key={i} flexDirection="column">
            {lines.map((line, l) => {
              let label: React.ReactNode;
              if (l === 0 && leaders) {
                const t = truncate(item.label, Math.max(1, labelW - 2));
                label = (
                  <Text>
                    <Text color={theme.colors.muted}>{t} </Text>
                    <Text color={theme.colors.border}>{glyphs.separator.repeat(Math.max(0, labelW - textWidth(t) - 1))}</Text>
                  </Text>
                );
              } else {
                label = <Text color={theme.colors.muted}>{fit(l === 0 ? item.label : '', labelW)}</Text>;
              }
              return (
                <Text key={l}>
                  {label}
                  {'  '}
                  <Text color={color}>{line}</Text>
                </Text>
              );
            })}
          </Box>
        );
      })}
    </Box>
  );
}
