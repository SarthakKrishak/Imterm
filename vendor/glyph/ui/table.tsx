// Vendored from Glyph (packages/ui/src/table/table.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React, { type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { fit, solveColumns, textWidth, truncate, useBreakpoint, useContainerWidth, useGlyph, useKeymap, useListNav, type Breakpoint } from '@glyph/core';

export interface TableColumn<T> {
  key: string;
  header: string;
  /** Cell text. Defaults to `String(row[key])`. */
  value?: (row: T) => string;
  /** Optional color for a cell. */
  color?: (row: T) => string | undefined;
  align?: 'left' | 'right' | 'center';
  /** Minimum width before the column gets hidden. Defaults to min(header, 6). */
  minWidth?: number;
  /** Fixed max width. */
  maxWidth?: number;
  /** Extra space weight. */
  grow?: number;
  /**
   * Responsive importance: 0 = always shown (default for the first column);
   * higher numbers are hidden first when the terminal is narrow.
   */
  priority?: number;
}

export interface TableProps<T> {
  columns: TableColumn<T>[];
  data: T[];
  /**
   * Switch to a stacked "card" layout below this breakpoint
   * (each row becomes a block of label: value lines). @default 'sm'
   */
  stackBelow?: Breakpoint | false;
  /** Enable keyboard row selection. */
  selectable?: boolean;
  onSelect?: (row: T, index: number) => void;
  /** Visible rows when selectable (scrolls). */
  limit?: number;
  focus?: boolean;
  /** Rendered when `data` is empty. */
  empty?: ReactNode;
  gap?: number;
  /** Draw the table inside a rounded border. */
  boxed?: boolean;
  /** Tint every other row with the surface color. */
  striped?: boolean;
}

/**
 * Responsive data table.
 *  - Columns shrink toward their minimum width (with ellipsis) as space runs out.
 *  - Low-importance columns (`priority` > 0) are hidden before content gets unreadable.
 *  - Below `stackBelow`, rows render as stacked cards.
 */
export function Table<T extends Record<string, unknown>>(props: TableProps<T>) {
  const { theme } = useGlyph();
  if (!props.boxed) return <TableBody {...props} />;
  return (
    <Box borderStyle={theme.border} borderColor={theme.colors.border} paddingX={1} flexGrow={1} minWidth={0}>
      <TableBody {...props} />
    </Box>
  );
}

function TableBody<T extends Record<string, unknown>>({
  columns,
  data,
  stackBelow = 'sm',
  selectable = false,
  onSelect,
  limit,
  focus = true,
  empty,
  gap = 2,
  striped = false,
}: TableProps<T>) {
  const { theme, glyphs } = useGlyph();
  const { down, rows } = useBreakpoint();
  const { ref, width } = useContainerWidth();
  const stacked = stackBelow !== false && down(stackBelow);
  // In stacked mode each row is a multi-line card, so fewer rows fit on screen.
  const linesPerRow = stacked ? columns.length + 1 : 1;
  const fitRows = Math.max(1, Math.floor((rows - 6) / linesPerRow));
  const nav = useListNav(data.length, { limit: limit ?? (selectable ? fitRows : data.length || 1), loop: false });

  useKeymap(
    [
      { keys: ['up', 'k'], run: nav.prev },
      { keys: ['down', 'j'], run: nav.next },
      { keys: 'pageup', run: nav.pageUp },
      { keys: 'pagedown', run: nav.pageDown },
      { keys: ['home', 'g'], run: nav.first },
      { keys: ['end', 'G'], run: nav.last },
      { keys: 'enter', run: () => data[nav.index] && onSelect?.(data[nav.index]!, nav.index) },
    ],
    { isActive: selectable && focus },
  );

  const cell = (col: TableColumn<T>, row: T) => (col.value ? col.value(row) : String(row[col.key] ?? ''));

  if (data.length === 0) {
    return (
      <Box ref={ref} flexGrow={1}>
        {empty ?? <Text color={theme.colors.subtle}>No results</Text>}
      </Box>
    );
  }

  const windowRows = selectable ? data.slice(nav.offset, nav.end) : data;
  const indexOf = (n: number) => (selectable ? nav.offset + n : n);
  const marker = selectable ? 2 : 0;

  /* ---------- stacked layout for narrow terminals ---------- */
  if (stacked) {
    const labelW = Math.min(Math.max(...columns.map((c) => textWidth(c.header))), Math.floor(width / 3));
    return (
      <Box ref={ref} flexDirection="column" flexGrow={1} minWidth={0}>
        {windowRows.map((row, n) => {
          const i = indexOf(n);
          const active = selectable && i === nav.index;
          return (
            <Box key={i} flexDirection="column" marginBottom={n < windowRows.length - 1 ? 1 : 0}>
              {columns.map((col, c) => {
                const valueW = Math.max(4, width - labelW - 1 - marker);
                const isTitle = c === 0;
                return (
                  <Box key={col.key}>
                    {selectable && <Text color={theme.colors.accent}>{active && isTitle ? glyphs.pointer : ' '} </Text>}
                    <Text color={theme.colors.subtle}>{fit(col.header, labelW)} </Text>
                    <Text color={col.color?.(row) ?? (isTitle ? (active ? theme.colors.accent : theme.colors.fg) : theme.colors.fg)} bold={isTitle}>
                      {truncate(cell(col, row), valueW)}
                    </Text>
                  </Box>
                );
              })}
            </Box>
          );
        })}
        {selectable && data.length > windowRows.length && (
          <Text color={theme.colors.subtle}>{`${nav.index + 1}/${data.length}`}</Text>
        )}
      </Box>
    );
  }

  /* ---------- tabular layout ---------- */
  const specs = columns.map((col, c) => {
    const content = Math.max(textWidth(col.header), ...data.map((r) => textWidth(cell(col, r))));
    const ideal = col.maxWidth ? Math.min(col.maxWidth, content) : content;
    return {
      min: Math.min(ideal, col.minWidth ?? Math.max(3, Math.min(textWidth(col.header), 6))),
      ideal,
      grow: col.grow ?? 0,
      priority: col.priority ?? (c === 0 ? 0 : 1),
    };
  });
  const widths = solveColumns(specs, width - marker, gap);
  const visible = columns.map((col, c) => ({ col, w: widths[c] })).filter((x): x is { col: TableColumn<T>; w: number } => x.w !== null);
  const hidden = columns.length - visible.length;
  const spacer = ' '.repeat(gap);
  const lineW = visible.reduce((s, v) => s + v.w, 0) + gap * Math.max(0, visible.length - 1) + marker;

  return (
    <Box ref={ref} flexDirection="column" flexGrow={1} minWidth={0}>
      <Text wrap="truncate">
        {' '.repeat(marker)}
        {visible.map((v, c) => (
          <Text key={v.col.key} color={theme.colors.subtle} bold>
            {c > 0 ? spacer : ''}
            {fit(v.col.header, v.w, v.col.align)}
          </Text>
        ))}
      </Text>
      <Text color={theme.colors.border} wrap="truncate">
        {glyphs.line.repeat(Math.max(0, Math.min(width, lineW)))}
      </Text>
      {windowRows.map((row, n) => {
        const i = indexOf(n);
        const active = selectable && i === nav.index;
        return (
          <Text key={i} wrap="truncate" backgroundColor={active ? theme.colors.selection : striped && n % 2 === 1 ? theme.colors.surface : undefined}>
            {selectable && <Text color={theme.colors.accent}>{active ? glyphs.pointer : ' '} </Text>}
            {visible.map((v, c) => (
              <Text key={v.col.key} color={v.col.color?.(row) ?? (active ? theme.colors.selectionFg : c === 0 ? theme.colors.fg : theme.colors.muted)} bold={c === 0 && active}>
                {c > 0 ? spacer : ''}
                {fit(cell(v.col, row), v.w, v.col.align)}
              </Text>
            ))}
          </Text>
        );
      })}
      {(hidden > 0 || (selectable && data.length > windowRows.length)) && (
        <Text color={theme.colors.subtle}>
          {selectable && data.length > windowRows.length ? `${nav.index + 1}/${data.length}` : ''}
          {selectable && data.length > windowRows.length && hidden > 0 ? `  ${glyphs.separator}  ` : ''}
          {hidden > 0 ? `${hidden} column${hidden > 1 ? 's' : ''} hidden ${glyphs.separator} widen terminal to see all` : ''}
        </Text>
      )}
    </Box>
  );
}
