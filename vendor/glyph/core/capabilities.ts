// Vendored from Glyph (packages/core/src/capabilities.ts) by scripts/sync-glyph.mjs. Edit it in Glyph, then re-sync.
// @ts-nocheck
/** Terminal capability detection (pure, environment-driven, overridable). */

export interface Capabilities {
  /** Unicode box-drawing / braille glyphs render correctly. */
  unicode: boolean;
  /** 0 = no color, 1 = 16 colors, 2 = 256 colors, 3 = truecolor. */
  colorLevel: 0 | 1 | 2 | 3;
  /** Running inside CI. */
  ci: boolean;
  /** stdout is an interactive terminal. */
  isTTY: boolean;
  /** Animations allowed (false in CI / reduced motion / non-TTY). */
  motion: boolean;
}

type Env = Record<string, string | undefined>;

export function detectUnicode(env: Env = process.env, platform: string = process.platform): boolean {
  if (env.GLYPH_ASCII === '1') return false;
  if (env.GLYPH_ASCII === '0') return true;
  if (platform !== 'win32') return env.TERM !== 'linux';
  return (
    Boolean(env.WT_SESSION) || // Windows Terminal
    Boolean(env.TERMINUS_SUBLIME) ||
    env.ConEmuTask === '{cmd::Cmder}' ||
    env.TERM_PROGRAM === 'vscode' ||
    env.TERM === 'xterm-256color' ||
    env.TERM === 'alacritty' ||
    env.TERMINAL_EMULATOR === 'JetBrains-JediTerm' ||
    Boolean(env.POWERSHELL_DISTRIBUTION_CHANNEL)
  );
}

export function detectColorLevel(env: Env = process.env, isTTY = Boolean(process.stdout?.isTTY)): 0 | 1 | 2 | 3 {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return 0;
  if (env.FORCE_COLOR !== undefined) {
    const n = env.FORCE_COLOR === '' || env.FORCE_COLOR === 'true' ? 1 : Number(env.FORCE_COLOR);
    return Math.max(0, Math.min(3, Number.isFinite(n) ? n : 1)) as 0 | 1 | 2 | 3;
  }
  if (!isTTY) return 0;
  if (env.TERM === 'dumb') return 0;
  if (env.COLORTERM === 'truecolor' || env.COLORTERM === '24bit' || env.WT_SESSION) return 3;
  if (env.TERM_PROGRAM === 'iTerm.app' || env.TERM_PROGRAM === 'vscode' || env.TERM_PROGRAM === 'WezTerm') return 3;
  if (env.TERM?.includes('256')) return 2;
  return 1;
}

export function detectCI(env: Env = process.env): boolean {
  return Boolean(env.CI || env.CONTINUOUS_INTEGRATION || env.BUILD_NUMBER || env.GITHUB_ACTIONS);
}

export function detectCapabilities(env: Env = process.env): Capabilities {
  const isTTY = Boolean(process.stdout?.isTTY);
  const ci = detectCI(env);
  return {
    unicode: detectUnicode(env),
    colorLevel: detectColorLevel(env, isTTY),
    ci,
    isTTY,
    motion: isTTY && !ci && env.GLYPH_REDUCED_MOTION !== '1',
  };
}
