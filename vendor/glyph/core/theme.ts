// Vendored from Glyph (packages/core/src/theme.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/**
 * Design tokens & themes.
 *
 * Colors are hex strings (or undefined for "terminal default"). Ink/chalk
 * automatically downgrades truecolor → 256 → 16 colors based on the
 * terminal's capabilities and respects NO_COLOR / FORCE_COLOR.
 */

export type BorderStyleName = 'round' | 'single' | 'bold' | 'double' | 'classic';

export interface ThemeColors {
  /** Primary text. `undefined` = terminal default foreground. */
  fg: string | undefined;
  /** Secondary text (descriptions, hints). */
  muted: string | undefined;
  /** Tertiary text (placeholders, disabled). */
  subtle: string | undefined;
  /** Brightest text, used for emphasis and shimmer highlights. */
  highlight: string | undefined;
  /** Brand / focus accent. */
  accent: string | undefined;
  /** Softer accent, used for subtle highlights and tinted backgrounds. */
  accentMuted: string | undefined;
  success: string | undefined;
  warning: string | undefined;
  danger: string | undefined;
  info: string | undefined;
  border: string | undefined;
  borderFocus: string | undefined;
  /** Background for selected/highlighted rows. */
  selection: string | undefined;
  /** Foreground on top of `selection`. */
  selectionFg: string | undefined;
  /** Suggested terminal background (hosts like the web playground use it). */
  background: string | undefined;
  /** Raised surface: input boxes, code blocks, key caps. */
  surface: string | undefined;
  /** A second, slightly brighter surface level. */
  surfaceRaised: string | undefined;
  added: string | undefined;
  removed: string | undefined;
  /** Background tint for added diff lines. */
  addedBg: string | undefined;
  /** Background tint for removed diff lines. */
  removedBg: string | undefined;
}

export interface SyntaxColors {
  keyword: string | undefined;
  string: string | undefined;
  number: string | undefined;
  comment: string | undefined;
  function: string | undefined;
  type: string | undefined;
  property: string | undefined;
  operator: string | undefined;
  punctuation: string | undefined;
  plain: string | undefined;
}

export interface Theme {
  name: string;
  appearance: 'dark' | 'light';
  colors: ThemeColors;
  syntax: SyntaxColors;
  /**
   * Brand gradient stops (hex). Used by gradient text, banners, progress bars
   * and borders. Empty = no gradients (falls back to `accent`).
   */
  gradient: readonly string[];
  /** Default border for panels/cards. */
  border: BorderStyleName;
  /** Default spinner preset (see `spinners`). */
  spinner: string;
}

export const darkTheme: Theme = {
  name: 'glyph-dark',
  appearance: 'dark',
  border: 'round',
  spinner: 'dots',
  gradient: ['#7DD3FC', '#A78BFA', '#F472B6'],
  colors: {
    fg: '#E4E4EC',
    muted: '#A0A0B4',
    subtle: '#62627A',
    highlight: '#FFFFFF',
    accent: '#A78BFA',
    accentMuted: '#2A2342',
    success: '#6EE7A8',
    warning: '#FBC56A',
    danger: '#FB7185',
    info: '#67C8FF',
    border: '#33333F',
    borderFocus: '#A78BFA',
    selection: '#221E35',
    selectionFg: '#FFFFFF',
    background: '#09090D',
    surface: '#14141C',
    surfaceRaised: '#1C1C27',
    added: '#6EE7A8',
    removed: '#FB7185',
    addedBg: '#0F2A1E',
    removedBg: '#311622',
  },
  syntax: {
    keyword: '#C4A7FF',
    string: '#A5E8B5',
    number: '#FDBA74',
    comment: '#5E5E78',
    function: '#7DD3FC',
    type: '#F9A8D4',
    property: '#C9D3F5',
    operator: '#8F8FB0',
    punctuation: '#70708A',
    plain: '#E4E4EC',
  },
};

export const lightTheme: Theme = {
  name: 'glyph-light',
  appearance: 'light',
  border: 'round',
  spinner: 'dots',
  gradient: ['#0284C7', '#7C3AED', '#DB2777'],
  colors: {
    fg: '#1D1D27',
    muted: '#585868',
    subtle: '#9696A8',
    highlight: '#000000',
    accent: '#6D3FF5',
    accentMuted: '#ECE6FF',
    success: '#11834A',
    warning: '#A35E00',
    danger: '#D21F4A',
    info: '#1567CC',
    border: '#D6D6E0',
    borderFocus: '#6D3FF5',
    selection: '#EEE9FF',
    selectionFg: '#1D1D27',
    background: '#FBFBFD',
    surface: '#F1F1F6',
    surfaceRaised: '#E8E8F0',
    added: '#11834A',
    removed: '#D21F4A',
    addedBg: '#E2F6EA',
    removedBg: '#FCE7EC',
  },
  syntax: {
    keyword: '#7C3AED',
    string: '#11834A',
    number: '#C2410C',
    comment: '#9696A8',
    function: '#0369A1',
    type: '#BE185D',
    property: '#334155',
    operator: '#64748B',
    punctuation: '#8A8A9C',
    plain: '#1D1D27',
  },
};

/** Cool teal/green aurora palette. */
export const auroraTheme: Theme = {
  name: 'aurora',
  appearance: 'dark',
  border: 'round',
  spinner: 'arc',
  gradient: ['#34D399', '#22D3EE', '#818CF8'],
  colors: {
    fg: '#DDEDEA',
    muted: '#8FB1AC',
    subtle: '#4F6B68',
    highlight: '#FFFFFF',
    accent: '#5EEAD4',
    accentMuted: '#123A36',
    success: '#86EFAC',
    warning: '#FDE68A',
    danger: '#FDA4AF',
    info: '#93C5FD',
    border: '#22383A',
    borderFocus: '#5EEAD4',
    selection: '#10302E',
    selectionFg: '#FFFFFF',
    background: '#061012',
    surface: '#0D1B1D',
    surfaceRaised: '#132628',
    added: '#86EFAC',
    removed: '#FDA4AF',
    addedBg: '#0D2B1F',
    removedBg: '#2C1520',
  },
  syntax: {
    keyword: '#5EEAD4',
    string: '#BEF264',
    number: '#FDE68A',
    comment: '#4F6B68',
    function: '#93C5FD',
    type: '#C4B5FD',
    property: '#CDE6E2',
    operator: '#7FA39E',
    punctuation: '#5F807C',
    plain: '#DDEDEA',
  },
};

/** Warm amber / rose palette. */
export const emberTheme: Theme = {
  name: 'ember',
  appearance: 'dark',
  border: 'round',
  spinner: 'star',
  gradient: ['#FDE68A', '#FB923C', '#F43F5E'],
  colors: {
    fg: '#EFE6DF',
    muted: '#B4A196',
    subtle: '#6E5E56',
    highlight: '#FFFFFF',
    accent: '#F0997D',
    accentMuted: '#3A2219',
    success: '#A3E3A0',
    warning: '#FCD34D',
    danger: '#FB7185',
    info: '#93C5FD',
    border: '#3A2D28',
    borderFocus: '#F0997D',
    selection: '#33211B',
    selectionFg: '#FFFFFF',
    background: '#110C0A',
    surface: '#1B1411',
    surfaceRaised: '#241A16',
    added: '#A3E3A0',
    removed: '#FB7185',
    addedBg: '#1B2A16',
    removedBg: '#33151A',
  },
  syntax: {
    keyword: '#F0997D',
    string: '#D9E3A0',
    number: '#FCD34D',
    comment: '#6E5E56',
    function: '#FDBA74',
    type: '#F9A8D4',
    property: '#E8D9CF',
    operator: '#A08C82',
    punctuation: '#7D6B62',
    plain: '#EFE6DF',
  },
};

/** Uses only the terminal's own 16-color palette — safe for any color scheme. */
export const monoTheme: Theme = {
  name: 'mono',
  appearance: 'dark',
  border: 'single',
  spinner: 'line',
  gradient: [],
  colors: {
    fg: undefined,
    muted: 'gray',
    subtle: 'gray',
    highlight: 'whiteBright',
    accent: 'cyan',
    accentMuted: undefined,
    success: 'green',
    warning: 'yellow',
    danger: 'red',
    info: 'blue',
    border: 'gray',
    borderFocus: 'cyan',
    selection: undefined,
    selectionFg: undefined,
    background: undefined,
    surface: undefined,
    surfaceRaised: undefined,
    added: 'green',
    removed: 'red',
    addedBg: undefined,
    removedBg: undefined,
  },
  syntax: {
    keyword: 'magenta',
    string: 'green',
    number: 'yellow',
    comment: 'gray',
    function: 'cyan',
    type: 'blue',
    property: undefined,
    operator: undefined,
    punctuation: 'gray',
    plain: undefined,
  },
};

export const themes = { dark: darkTheme, light: lightTheme, aurora: auroraTheme, ember: emberTheme, mono: monoTheme } as const;

export type ThemeOverrides = Partial<Omit<Theme, 'colors' | 'syntax'>> & {
  colors?: Partial<ThemeColors>;
  syntax?: Partial<SyntaxColors>;
};

/** Create a theme by extending a base theme. */
export function createTheme(base: Theme, overrides: ThemeOverrides): Theme {
  return {
    ...base,
    ...overrides,
    colors: { ...base.colors, ...overrides.colors },
    syntax: { ...base.syntax, ...overrides.syntax },
  };
}

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

export function toneColor(theme: Theme, tone: Tone): string | undefined {
  return tone === 'neutral' ? theme.colors.muted : theme.colors[tone];
}
