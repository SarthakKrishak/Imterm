// Vendored from Glyph (packages/core/src/responsive.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Responsive layout for the terminal.
 *
 * Two levels of responsiveness:
 *  1. Viewport breakpoints — based on terminal columns (like CSS media queries).
 *  2. Container width — components measure the box they live in, so they
 *     adapt correctly inside split panes and sidebars (like CSS container queries).
 *
 * `<ResponsiveBox>` measures itself and makes its width the "viewport" for all
 * descendants, so `useBreakpoint()` inside it reflects the box, not the window.
 */
import React, { createContext, useContext, useRef, type ReactNode } from 'react';
import { Box, useBoxMetrics, useWindowSize, type BoxProps, type DOMElement } from 'ink';

export const defaultBreakpoints = { xs: 0, sm: 50, md: 80, lg: 120, xl: 160 } as const;

export type Breakpoint = keyof typeof defaultBreakpoints;
export type Breakpoints = Record<Breakpoint, number>;

const ORDER: readonly Breakpoint[] = ['xs', 'sm', 'md', 'lg', 'xl'];

/** A value, or a mobile-first map of breakpoint → value. */
export type Responsive<T> = T | Partial<Record<Breakpoint, T>>;

export function isResponsiveObject<T>(value: Responsive<T>): value is Partial<Record<Breakpoint, T>> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((k) => (ORDER as readonly string[]).includes(k));
}

export function getBreakpoint(columns: number, bps: Breakpoints = defaultBreakpoints): Breakpoint {
  let current: Breakpoint = 'xs';
  for (const bp of ORDER) if (columns >= bps[bp]) current = bp;
  return current;
}

/** Resolve a responsive value mobile-first: falls back to the nearest smaller breakpoint. */
export function resolveResponsive<T>(value: Responsive<T>, bp: Breakpoint): T | undefined {
  if (!isResponsiveObject(value)) return value as T;
  const idx = ORDER.indexOf(bp);
  for (let i = idx; i >= 0; i--) {
    const v = value[ORDER[i]!];
    if (v !== undefined) return v;
  }
  // Nothing at or below — use the smallest defined value above.
  for (let i = idx + 1; i < ORDER.length; i++) {
    const v = value[ORDER[i]!];
    if (v !== undefined) return v;
  }
  return undefined;
}

/* -------------------------------------------------------------------------- */

interface ResponsiveContextValue {
  breakpoints: Breakpoints;
  /** Width override from the nearest <ResponsiveBox> / forced width. */
  width?: number;
}

const ResponsiveContext = createContext<ResponsiveContextValue>({ breakpoints: defaultBreakpoints });

export interface ResponsiveProviderProps {
  breakpoints?: Partial<Breakpoints>;
  /** Force a width (useful for tests, previews and fixed-width renders). */
  width?: number;
  children: ReactNode;
}

export function ResponsiveProvider({ breakpoints, width, children }: ResponsiveProviderProps) {
  const parent = useContext(ResponsiveContext);
  const value: ResponsiveContextValue = {
    breakpoints: { ...parent.breakpoints, ...breakpoints },
    width: width ?? parent.width,
  };
  return <ResponsiveContext.Provider value={value}>{children}</ResponsiveContext.Provider>;
}

/** Width of the current responsive scope (nearest ResponsiveBox, else terminal columns). */
export function useAvailableWidth(): number {
  const ctx = useContext(ResponsiveContext);
  const { columns } = useWindowSize();
  return ctx.width ?? (columns > 0 ? columns : 80);
}

export interface BreakpointInfo {
  breakpoint: Breakpoint;
  /** Width of the current scope in columns. */
  width: number;
  /** Terminal rows. */
  rows: number;
  /** True when width ≥ breakpoint. */
  up: (bp: Breakpoint) => boolean;
  /** True when width < breakpoint. */
  down: (bp: Breakpoint) => boolean;
}

export function useBreakpoint(): BreakpointInfo {
  const ctx = useContext(ResponsiveContext);
  const width = useAvailableWidth();
  const { rows } = useWindowSize();
  return {
    breakpoint: getBreakpoint(width, ctx.breakpoints),
    width,
    rows: rows > 0 ? rows : 24,
    up: (bp) => width >= ctx.breakpoints[bp],
    down: (bp) => width < ctx.breakpoints[bp],
  };
}

/** Pick a value for the current breakpoint: `useResponsive({ xs: 1, md: 2, lg: 3 })`. */
export function useResponsive<T>(value: Responsive<T>): T | undefined {
  const { breakpoint } = useBreakpoint();
  return resolveResponsive(value, breakpoint);
}

/* -------------------------------------------------------------------------- */

export interface ContainerWidth {
  ref: React.RefObject<DOMElement | null>;
  /** Measured width of the box (falls back to the scope width before first layout). */
  width: number;
  measured: boolean;
}

/**
 * Measure the box a component renders into. Attach `ref` to an Ink `<Box>`.
 * The box should be able to stretch (block-level), e.g. `flexGrow={1}`.
 */
export function useContainerWidth(fixed?: number): ContainerWidth {
  const ref = useRef<DOMElement | null>(null);
  const metrics = useBoxMetrics(ref);
  const fallback = useAvailableWidth();
  if (fixed !== undefined) return { ref, width: fixed, measured: true };
  const measured = metrics.hasMeasured && metrics.width > 0;
  return { ref, width: measured ? metrics.width : fallback, measured };
}

export type ResponsiveBoxProps = BoxProps & { children: ReactNode };

/**
 * A block-level Box that measures itself and becomes the responsive scope for
 * its children — container queries for the terminal.
 */
export function ResponsiveBox({ children, ...props }: ResponsiveBoxProps) {
  const { ref, width } = useContainerWidth();
  const ctx = useContext(ResponsiveContext);
  return (
    <Box ref={ref} flexDirection="column" flexGrow={1} flexShrink={1} minWidth={0} {...props}>
      <ResponsiveContext.Provider value={{ ...ctx, width }}>{children}</ResponsiveContext.Provider>
    </Box>
  );
}

export interface ShowProps {
  /** Render only when width ≥ this breakpoint. */
  above?: Breakpoint;
  /** Render only when width < this breakpoint. */
  below?: Breakpoint;
  children: ReactNode;
  /** Rendered when hidden. */
  fallback?: ReactNode;
}

/** Conditionally render by breakpoint: `<Show above="md">…</Show>`. */
export function Show({ above, below, children, fallback = null }: ShowProps) {
  const { up, down } = useBreakpoint();
  const visible = (above === undefined || up(above)) && (below === undefined || down(below));
  return <>{visible ? children : fallback}</>;
}
