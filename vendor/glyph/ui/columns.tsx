// Vendored from Glyph (packages/ui/src/columns/columns.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React, { Children, type ReactNode } from 'react';
import { Box } from 'ink';
import { ResponsiveBox, ResponsiveProvider, useContainerWidth, resolveResponsive, getBreakpoint, type Responsive } from '@glyph/core';

export interface ColumnsProps {
  /** Number of columns, responsive: `{ xs: 1, md: 2, lg: 3 }`. @default { xs: 1, md: 2 } */
  count?: Responsive<number>;
  /** Horizontal gap between columns. @default 2 */
  gap?: number;
  /** Vertical gap between wrapped rows. @default 1 */
  rowGap?: number;
  children: ReactNode;
}

/**
 * Responsive grid. Children flow into `count` equal columns and wrap into
 * rows; on narrow terminals they stack. Each cell is its own responsive scope.
 */
export function Columns({ count = { xs: 1, md: 2 }, gap = 2, rowGap = 1, children }: ColumnsProps) {
  const { ref, width } = useContainerWidth();
  // Resolve the breakpoint against the container width (container-query semantics).
  const containerBp = getBreakpoint(width);
  const n = Math.max(1, resolveResponsive(count, containerBp) ?? 1);
  const items = Children.toArray(children);
  const rows: ReactNode[][] = [];
  for (let i = 0; i < items.length; i += n) rows.push(items.slice(i, i + n));
  const cellW = Math.max(1, Math.floor((width - gap * (n - 1)) / n));

  return (
    <Box ref={ref} flexDirection="column" flexGrow={1} minWidth={0} rowGap={rowGap}>
      {rows.map((row, r) => (
        <Box key={r} columnGap={gap}>
          {Array.from({ length: n }, (_, c) => (
            <Box key={c} width={cellW} flexShrink={0} flexDirection="column">
              <ResponsiveProvider width={cellW}>
                <ResponsiveBox>{row[c] ?? null}</ResponsiveBox>
              </ResponsiveProvider>
            </Box>
          ))}
        </Box>
      ))}
    </Box>
  );
}
