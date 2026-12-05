// Vendored from Glyph (packages/core/src/provider.tsx) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
import React, { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useIsScreenReaderEnabled } from 'ink';
import { darkTheme, type Theme } from './theme.js';
import { asciiGlyphs, asciiSpinner, spinners, unicodeGlyphs, type Glyphs, type SpinnerPreset } from './glyphs.js';
import { detectCapabilities, type Capabilities } from './capabilities.js';
import { ResponsiveProvider, type Breakpoints } from './responsive.js';

export interface GlyphContextValue {
  theme: Theme;
  glyphs: Glyphs;
  caps: Capabilities;
  /** Accessible mode: no animation, linear output. */
  screenReader: boolean;
}

let detected: Capabilities | undefined;
const defaultCaps = (): Capabilities => (detected ??= detectCapabilities());

const GlyphContext = createContext<Omit<GlyphContextValue, 'screenReader'> | null>(null);

export interface GlyphProviderProps {
  theme?: Theme;
  /** Override detected capabilities (e.g. force ASCII or disable motion). */
  capabilities?: Partial<Capabilities>;
  breakpoints?: Partial<Breakpoints>;
  /** Force layout width — handy for previews and tests. */
  width?: number;
  children: ReactNode;
}

export function GlyphProvider({ theme = darkTheme, capabilities, breakpoints, width, children }: GlyphProviderProps) {
  const value = useMemo(() => {
    const caps = { ...defaultCaps(), ...capabilities };
    return { theme, caps, glyphs: caps.unicode ? unicodeGlyphs : asciiGlyphs };
  }, [theme, capabilities]);
  return (
    <GlyphContext.Provider value={value}>
      <ResponsiveProvider breakpoints={breakpoints} width={width}>
        {children}
      </ResponsiveProvider>
    </GlyphContext.Provider>
  );
}

/** Access theme, glyphs and capabilities. Works without a provider (uses defaults). */
export function useGlyph(): GlyphContextValue {
  const ctx = useContext(GlyphContext);
  const screenReader = useIsScreenReaderEnabled();
  const value = ctx ?? {
    theme: darkTheme,
    caps: defaultCaps(),
    glyphs: defaultCaps().unicode ? unicodeGlyphs : asciiGlyphs,
  };
  return { ...value, screenReader };
}

export function useTheme(): Theme {
  return useGlyph().theme;
}

/** Resolve a spinner preset honoring unicode support. */
export function useSpinnerPreset(name?: string): SpinnerPreset {
  const { theme, caps } = useGlyph();
  if (!caps.unicode) return asciiSpinner;
  const key = (name ?? theme.spinner) as keyof typeof spinners;
  return spinners[key] ?? spinners.dots;
}
