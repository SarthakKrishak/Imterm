// Vendored from Glyph (packages/core/src/glyphs.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/** Single source of truth for icons, with ASCII fallbacks. */

export interface Glyphs {
  tick: string;
  cross: string;
  warning: string;
  info: string;
  bullet: string;
  circle: string;
  circleDotted: string;
  diamond: string;
  pointer: string;
  pointerSmall: string;
  triangleRight: string;
  triangleDown: string;
  arrowUp: string;
  arrowDown: string;
  arrowLeft: string;
  arrowRight: string;
  checkboxOn: string;
  checkboxOff: string;
  radioOn: string;
  radioOff: string;
  ellipsis: string;
  separator: string;
  line: string;
  lineVertical: string;
  branch: string;
  record: string;
  barFull: string;
  barEmpty: string;
  /** Eighth-block partials for smooth progress bars (index 0 = empty). */
  barPartials: readonly string[];
  /** Sparkline levels, lowest → highest. */
  sparks: readonly string[];
  /** Agent "working" mark (✻). */
  star: string;
  sparkle: string;
  dot: string;
  /** Thin vertical rail used for accents and quotes. */
  rail: string;
  /** Half-block caps that turn a background run into a pill: ▐ label ▌ */
  capLeft: string;
  capRight: string;
  treeBranch: string;
  treeLast: string;
  treeVertical: string;
  cursor: string;
  meterFull: string;
  meterEmpty: string;
  halfTop: string;
  halfBottom: string;
  enter: string;
  folder: string;
  folderOpen: string;
  file: string;
  lightning: string;
}

export const unicodeGlyphs: Glyphs = {
  tick: '✓',
  cross: '✗',
  warning: '▲',
  info: 'ℹ',
  bullet: '●',
  circle: '○',
  circleDotted: '◌',
  diamond: '◆',
  pointer: '❯',
  pointerSmall: '›',
  triangleRight: '▸',
  triangleDown: '▾',
  arrowUp: '↑',
  arrowDown: '↓',
  arrowLeft: '←',
  arrowRight: '→',
  checkboxOn: '◼',
  checkboxOff: '◻',
  radioOn: '◉',
  radioOff: '◯',
  ellipsis: '…',
  separator: '·',
  line: '─',
  lineVertical: '│',
  branch: '⎿',
  record: '⏺',
  barFull: '█',
  barEmpty: '░',
  barPartials: ['', '▏', '▎', '▍', '▌', '▋', '▊', '▉'],
  sparks: ['▁', '▂', '▃', '▄', '▅', '▆', '▇', '█'],
  star: '✻',
  sparkle: '✦',
  dot: '•',
  rail: '▎',
  capLeft: '▐',
  capRight: '▌',
  treeBranch: '├─',
  treeLast: '└─',
  treeVertical: '│ ',
  cursor: '▍',
  meterFull: '▰',
  meterEmpty: '▱',
  halfTop: '▀',
  halfBottom: '▄',
  enter: '⏎',
  folder: '▸',
  folderOpen: '▾',
  file: '·',
  lightning: 'ϟ',
};

export const asciiGlyphs: Glyphs = {
  tick: 'v',
  cross: 'x',
  warning: '!',
  info: 'i',
  bullet: '*',
  circle: 'o',
  circleDotted: 'o',
  diamond: '*',
  pointer: '>',
  pointerSmall: '>',
  triangleRight: '>',
  triangleDown: 'v',
  arrowUp: '^',
  arrowDown: 'v',
  arrowLeft: '<',
  arrowRight: '>',
  checkboxOn: '[x]',
  checkboxOff: '[ ]',
  radioOn: '(*)',
  radioOff: '( )',
  ellipsis: '...',
  separator: '|',
  line: '-',
  lineVertical: '|',
  branch: '`-',
  record: '*',
  barFull: '#',
  barEmpty: '-',
  barPartials: [''],
  sparks: ['_', '.', '-', '~', '=', '+', '*', '#'],
  star: '*',
  sparkle: '*',
  dot: '-',
  rail: '|',
  capLeft: '',
  capRight: '',
  treeBranch: '|-',
  treeLast: '`-',
  treeVertical: '| ',
  cursor: '_',
  meterFull: '#',
  meterEmpty: '-',
  halfTop: '#',
  halfBottom: '#',
  enter: '<-',
  folder: '+',
  folderOpen: '-',
  file: ' ',
  lightning: '!',
};

export interface SpinnerPreset {
  interval: number;
  frames: readonly string[];
}

export const spinners = {
  dots: { interval: 80, frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'] },
  dots2: { interval: 80, frames: ['⣾', '⣽', '⣻', '⢿', '⡿', '⣟', '⣯', '⣷'] },
  line: { interval: 130, frames: ['-', '\\', '|', '/'] },
  arc: { interval: 100, frames: ['◜', '◠', '◝', '◞', '◡', '◟'] },
  circle: { interval: 120, frames: ['◐', '◓', '◑', '◒'] },
  pulse: { interval: 140, frames: ['·', '•', '●', '•'] },
  star: { interval: 110, frames: ['✶', '✸', '✹', '✺', '✹', '✷'] },
  bounce: { interval: 120, frames: ['⠁', '⠂', '⠄', '⡀', '⢀', '⠠', '⠐', '⠈'] },
  bar: { interval: 90, frames: ['▏', '▎', '▍', '▌', '▋', '▊', '▉', '▊', '▋', '▌', '▍', '▎'] },
  toggle: { interval: 250, frames: ['⊶', '⊷'] },
  arrows: { interval: 100, frames: ['←', '↖', '↑', '↗', '→', '↘', '↓', '↙'] },
  grow: { interval: 120, frames: ['▁', '▃', '▄', '▅', '▆', '▇', '▆', '▅', '▄', '▃'] },
  /** The agent "thinking" flower: ·✢✳✶✻✽ breathing in and out. */
  flower: { interval: 120, frames: ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢'] },
  orbit: { interval: 90, frames: ['⢎⡰', '⢎⡡', '⢎⡑', '⢎⠱', '⠎⡱', '⢊⡱', '⢌⡱', '⢆⡱'] },
  wave: { interval: 100, frames: ['▁▂▃', '▂▃▄', '▃▄▅', '▄▅▆', '▅▆▇', '▆▇█', '▇█▇', '█▇▆', '▇▆▅', '▆▅▄', '▅▄▃', '▄▃▂', '▃▂▁'] },
  meter: { interval: 110, frames: ['▰▱▱▱', '▰▰▱▱', '▰▰▰▱', '▰▰▰▰', '▱▰▰▰', '▱▱▰▰', '▱▱▱▰', '▱▱▱▱'] },
} satisfies Record<string, SpinnerPreset>;

export type SpinnerName = keyof typeof spinners;

/** ASCII-only spinner used when unicode is unavailable. */
export const asciiSpinner: SpinnerPreset = spinners.line;
