// Vendored from Glyph (packages/ui/src/panel/panel.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React, { type ReactNode } from 'react';
import { Box, Text } from 'ink';
import { gradientAt, ResponsiveBox, textWidth, toneColor, truncate, useContainerWidth, useGlyph, useGradientStops, type BorderStyleName, type Tone } from '@glyph/core';

export interface PanelProps {
  title?: string;
  /** Small glyph before the title. */
  icon?: string;
  /** Right-aligned text in the top border (e.g. a status). */
  subtitle?: string;
  /** Dimmed footer line inside the panel. */
  footer?: ReactNode;
  children?: ReactNode;
  /** Highlight border (e.g. when focused). */
  active?: boolean;
  /** Paint the whole border with the theme gradient. */
  gradient?: boolean;
  /** Tint the border with a tone color. */
  tone?: Tone;
  border?: BorderStyleName;
  /** Fixed width; defaults to available width. */
  width?: number;
  /** Fixed height in rows (including borders). */
  height?: number;
  /** Horizontal padding. Collapses to 0 below 30 columns. @default 1 */
  padding?: number;
}

const borderChars: Record<BorderStyleName, { tl: string; tr: string; bl: string; br: string; h: string }> = {
  round: { tl: '╭', tr: '╮', bl: '╰', br: '╯', h: '─' },
  single: { tl: '┌', tr: '┐', bl: '└', br: '┘', h: '─' },
  bold: { tl: '┏', tr: '┓', bl: '┗', br: '┛', h: '━' },
  double: { tl: '╔', tr: '╗', bl: '╚', br: '╝', h: '═' },
  classic: { tl: '+', tr: '+', bl: '+', br: '+', h: '-' },
};

type Seg = { text: string; kind: 'border' | 'title' | 'sub' | 'icon' };

/**
 * A bordered container with a title embedded in the top border.
 * Supports gradient and tone-tinted borders. Padding collapses on narrow
 * terminals, and children are a responsive scope (breakpoints inside reflect
 * the panel's inner width).
 */
export function Panel({ title, icon, subtitle, footer, children, active = false, gradient = false, tone, border, width, height, padding = 1 }: PanelProps) {
  const { theme, caps } = useGlyph();
  const stops = useGradientStops();
  const { ref, width: w } = useContainerWidth(width);
  const style: BorderStyleName = caps.unicode ? (border ?? theme.border) : 'classic';
  const chars = borderChars[style];
  const flat = tone ? toneColor(theme, tone) : active ? theme.colors.borderFocus : theme.colors.border;
  const grad = gradient && stops ? stops : undefined;
  const colorAt = (c: number) => (grad ? gradientAt(grad, c / Math.max(1, w - 1)) : flat);
  const padX = w < 30 ? 0 : padding;

  const inner = Math.max(0, w - 2);
  const iconText = icon ? `${icon} ` : '';
  const titleBody = title ? truncate(title, Math.max(0, inner - 4 - textWidth(iconText))) : '';
  const titleW = title ? textWidth(iconText) + textWidth(titleBody) + 2 : 0;
  const subText = subtitle && inner - titleW > textWidth(subtitle) + 6 ? subtitle : '';
  const subW = subText ? textWidth(subText) + 2 : 0;
  const fill = Math.max(0, inner - titleW - subW - (titleW ? 1 : 0) - (subW ? 1 : 0));

  const top: Seg[] = [{ text: chars.tl + (titleW ? chars.h : ''), kind: 'border' }];
  if (titleW) {
    top.push({ text: ' ', kind: 'border' });
    if (iconText) top.push({ text: iconText, kind: 'icon' });
    top.push({ text: titleBody + ' ', kind: 'title' });
  }
  top.push({ text: chars.h.repeat(fill), kind: 'border' });
  if (subW) top.push({ text: ` ${subText} `, kind: 'sub' });
  top.push({ text: (subW ? chars.h : '') + chars.tr, kind: 'border' });

  const titleColor = active || gradient ? theme.colors.highlight : theme.colors.fg;
  const renderLine = (segs: Seg[]) => {
    let col = 0;
    return segs.map((s, i) => {
      const start = col;
      col += textWidth(s.text);
      if (s.kind === 'title')
        return (
          <Text key={i} color={titleColor} bold>
            {s.text}
          </Text>
        );
      if (s.kind === 'icon')
        return (
          <Text key={i} color={grad ? colorAt(start) : active ? theme.colors.accent : (toneColor(theme, tone ?? 'accent'))}>
            {s.text}
          </Text>
        );
      if (s.kind === 'sub')
        return (
          <Text key={i} color={theme.colors.muted}>
            {s.text}
          </Text>
        );
      if (!grad)
        return (
          <Text key={i} color={flat}>
            {s.text}
          </Text>
        );
      return (
        <Text key={i}>
          {[...s.text].map((ch, k) => (
            <Text key={k} color={colorAt(start + k)}>
              {ch}
            </Text>
          ))}
        </Text>
      );
    });
  };

  const bottom: Seg[] = [{ text: chars.bl + chars.h.repeat(inner) + chars.br, kind: 'border' }];
  const left = grad ? grad[0] : flat;
  const right = grad ? grad[grad.length - 1] : flat;

  return (
    <Box ref={ref} flexDirection="column" flexGrow={width === undefined ? 1 : 0} width={width} height={height} minWidth={0}>
      <Text wrap="truncate">{renderLine(top)}</Text>
      <Box
        borderStyle={style}
        borderLeftColor={left}
        borderRightColor={right}
        borderTop={false}
        borderBottom={false}
        paddingX={padX}
        flexDirection="column"
        flexGrow={height !== undefined ? 1 : 0}
        minWidth={0}
      >
        <ResponsiveBox>{children}</ResponsiveBox>
        {footer !== undefined && (
          <Box marginTop={1}>{typeof footer === 'string' ? <Text color={theme.colors.subtle}>{footer}</Text> : footer}</Box>
        )}
      </Box>
      <Text wrap="truncate">{renderLine(bottom)}</Text>
    </Box>
  );
}
