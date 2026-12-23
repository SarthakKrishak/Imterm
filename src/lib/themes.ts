import type { ITheme } from "@xterm/xterm";

export interface TermiumTheme {
  id: string;
  name: string;
  light?: boolean;
  /** short attribution for community palettes */
  by?: string;
  term: ITheme;
}

type P = [string, string, string, string, string, string, string, string]; // black red green yellow blue magenta cyan white
const t = (id: string, name: string, bg: string, fg: string, cursor: string, sel: string, n: P, b: P, opts: Partial<TermiumTheme> = {}): TermiumTheme => ({
  id,
  name,
  ...opts,
  term: {
    background: bg,
    foreground: fg,
    cursor,
    cursorAccent: bg,
    selectionBackground: sel,
    selectionInactiveBackground: sel,
    black: n[0], red: n[1], green: n[2], yellow: n[3], blue: n[4], magenta: n[5], cyan: n[6], white: n[7],
    brightBlack: b[0], brightRed: b[1], brightGreen: b[2], brightYellow: b[3], brightBlue: b[4], brightMagenta: b[5], brightCyan: b[6], brightWhite: b[7],
  },
});

// Community palettes are MIT/permissively licensed colour schemes, credited by name.
export const THEMES: TermiumTheme[] = [
  // The default since 0.2.7: neutral graphite, no tint, so agents' own colours read true.
  t("termium-graphite", "Termium Graphite", "#161616", "#e4e4e4", "#e4e4e4", "#ffffff26",
    ["#262626", "#f26d6d", "#8fd17a", "#f0c674", "#73a7ff", "#c19bf5", "#62d0d8", "#c8c8c8"],
    ["#5e5e5e", "#ff8f8f", "#a9e396", "#ffd88f", "#94bdff", "#d4b6ff", "#86e1e7", "#ffffff"]),
  t("termium-ink", "Termium Ink", "#0e1014", "#e3e6ea", "#8f97ff", "#8f97ff30",
    ["#1c1f26", "#ff6b6b", "#b5e853", "#ffcb6b", "#6ab0ff", "#c792ea", "#5ccfe6", "#c8ccd4"],
    ["#5c6370", "#ff8a8a", "#c9f07a", "#ffd98c", "#8ec5ff", "#d7a8f5", "#82defa", "#ffffff"]),
  t("tokyo-night", "Tokyo Night", "#1a1b26", "#c0caf5", "#c0caf5", "#33467c",
    ["#15161e", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#a9b1d6"],
    ["#414868", "#f7768e", "#9ece6a", "#e0af68", "#7aa2f7", "#bb9af7", "#7dcfff", "#c0caf5"], { by: "enkia" }),
  t("catppuccin-mocha", "Catppuccin Mocha", "#1e1e2e", "#cdd6f4", "#f5e0dc", "#585b7066",
    ["#45475a", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#bac2de"],
    ["#585b70", "#f38ba8", "#a6e3a1", "#f9e2af", "#89b4fa", "#f5c2e7", "#94e2d5", "#a6adc8"], { by: "Catppuccin" }),
  t("dracula", "Dracula", "#282a36", "#f8f8f2", "#f8f8f2", "#44475a",
    ["#21222c", "#ff5555", "#50fa7b", "#f1fa8c", "#bd93f9", "#ff79c6", "#8be9fd", "#f8f8f2"],
    ["#6272a4", "#ff6e6e", "#69ff94", "#ffffa5", "#d6acff", "#ff92df", "#a4ffff", "#ffffff"], { by: "Dracula" }),
  t("one-dark", "One Dark", "#282c34", "#abb2bf", "#528bff", "#3e4451",
    ["#282c34", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#abb2bf"],
    ["#5c6370", "#e06c75", "#98c379", "#e5c07b", "#61afef", "#c678dd", "#56b6c2", "#ffffff"], { by: "Atom" }),
  t("github-dark", "GitHub Dark", "#0d1117", "#e6edf3", "#2f81f7", "#1f6feb55",
    ["#484f58", "#ff7b72", "#3fb950", "#d29922", "#58a6ff", "#bc8cff", "#39c5cf", "#b1bac4"],
    ["#6e7681", "#ffa198", "#56d364", "#e3b341", "#79c0ff", "#d2a8ff", "#56d4dd", "#ffffff"], { by: "GitHub" }),
  t("rose-pine", "Rosé Pine", "#191724", "#e0def4", "#e0def4", "#403d52",
    ["#26233a", "#eb6f92", "#31748f", "#f6c177", "#9ccfd8", "#c4a7e7", "#ebbcba", "#e0def4"],
    ["#6e6a86", "#eb6f92", "#31748f", "#f6c177", "#9ccfd8", "#c4a7e7", "#ebbcba", "#e0def4"], { by: "Rosé Pine" }),
  t("kanagawa", "Kanagawa", "#1f1f28", "#dcd7ba", "#c8c093", "#2d4f67",
    ["#16161d", "#c34043", "#76946a", "#c0a36e", "#7e9cd8", "#957fb8", "#6a9589", "#c8c093"],
    ["#727169", "#e82424", "#98bb6c", "#e6c384", "#7fb4ca", "#938aa9", "#7aa89f", "#dcd7ba"], { by: "rebelot" }),
  t("gruvbox-dark", "Gruvbox Dark", "#282828", "#ebdbb2", "#ebdbb2", "#504945",
    ["#282828", "#cc241d", "#98971a", "#d79921", "#458588", "#b16286", "#689d6a", "#a89984"],
    ["#928374", "#fb4934", "#b8bb26", "#fabd2f", "#83a598", "#d3869b", "#8ec07c", "#ebdbb2"], { by: "morhetz" }),
  t("nord", "Nord", "#2e3440", "#d8dee9", "#d8dee9", "#434c5e",
    ["#3b4252", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#88c0d0", "#e5e9f0"],
    ["#4c566a", "#bf616a", "#a3be8c", "#ebcb8b", "#81a1c1", "#b48ead", "#8fbcbb", "#eceff4"], { by: "Arctic Ice Studio" }),
  t("everforest", "Everforest", "#2d353b", "#d3c6aa", "#d3c6aa", "#475258",
    ["#475258", "#e67e80", "#a7c080", "#dbbc7f", "#7fbbb3", "#d699b6", "#83c092", "#d3c6aa"],
    ["#859289", "#e67e80", "#a7c080", "#dbbc7f", "#7fbbb3", "#d699b6", "#83c092", "#d3c6aa"], { by: "sainnhe" }),
  t("night-owl", "Night Owl", "#011627", "#d6deeb", "#80a4c2", "#1d3b53",
    ["#011627", "#ef5350", "#22da6e", "#addb67", "#82aaff", "#c792ea", "#21c7a8", "#ffffff"],
    ["#575656", "#ef5350", "#22da6e", "#ffeb95", "#82aaff", "#c792ea", "#7fdbca", "#ffffff"], { by: "Sarah Drasner" }),
  t("solarized-dark", "Solarized Dark", "#002b36", "#839496", "#93a1a1", "#073642",
    ["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5"],
    ["#586e75", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3"], { by: "Ethan Schoonover" }),
  t("phosphor", "Phosphor", "#060a06", "#9cf59c", "#9cf59c", "#1e3a1e",
    ["#0c140c", "#e06c6c", "#7ee07e", "#d7e07e", "#6fc2c2", "#b98ad6", "#7ee0c2", "#b8f5b8"],
    ["#3b5a3b", "#ff8f8f", "#a6ffa6", "#efff9e", "#9ae6e6", "#d3a8f0", "#a6ffe0", "#e6ffe6"]),
  t("graphite", "Graphite", "#15161a", "#e4e4ea", "#f2f2f7", "#3d4a6b99",
    ["#1f2026", "#ff6b6b", "#5fd38d", "#f5c46b", "#6aa8ff", "#c49bff", "#5fd3d0", "#d6d6de"],
    ["#6b6e7a", "#ff8787", "#7fe3a5", "#ffd68a", "#8cbcff", "#d6b8ff", "#82e6e2", "#ffffff"]),
  // light
  t("catppuccin-latte", "Catppuccin Latte", "#eff1f5", "#4c4f69", "#dc8a78", "#acb0be88",
    ["#5c5f77", "#d20f39", "#40a02b", "#df8e1d", "#1e66f5", "#ea76cb", "#179299", "#acb0be"],
    ["#6c6f85", "#d20f39", "#40a02b", "#df8e1d", "#1e66f5", "#ea76cb", "#179299", "#bcc0cc"], { light: true, by: "Catppuccin" }),
  t("github-light", "GitHub Light", "#ffffff", "#1f2328", "#0969da", "#0969da33",
    ["#24292f", "#cf222e", "#116329", "#4d2d00", "#0969da", "#8250df", "#1b7c83", "#6e7781"],
    ["#57606a", "#a40e26", "#1a7f37", "#633c01", "#218bff", "#a475f9", "#3192aa", "#8c959f"], { light: true, by: "GitHub" }),
  t("solarized-light", "Solarized Light", "#fdf6e3", "#657b83", "#586e75", "#eee8d5",
    ["#073642", "#dc322f", "#859900", "#b58900", "#268bd2", "#d33682", "#2aa198", "#eee8d5"],
    ["#002b36", "#cb4b16", "#586e75", "#657b83", "#839496", "#6c71c4", "#93a1a1", "#fdf6e3"], { light: true, by: "Ethan Schoonover" }),
];

export const DEFAULT_THEME = "termium-graphite";
export const themeById = (id: string) => THEMES.find((x) => x.id === id) ?? THEMES[0];

// ── Chrome tinting ─────────────────────────────────────────────────────────
// The app chrome takes on the terminal theme's hue (sidebar, title bar, panels), so a
// theme feels like the whole product, not a coloured box. Light themes keep dark chrome.

const hex = (h: string) => {
  const s = h.replace("#", "").slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16));
};
const toHex = (c: number[]) => "#" + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");
const mix = (a: string, b: string, w: number) => {
  const x = hex(a), y = hex(b);
  return toHex(x.map((v, i) => v * (1 - w) + y[i] * w));
};

export function applyChrome(theme: TermiumTheme) {
  const root = document.documentElement.style;
  const bg = theme.light ? "#0e1014" : (theme.term.background as string);
  const set = (k: string, v: string) => root.setProperty(k, v);
  document.documentElement.dataset.term = theme.light ? "light" : "dark"; // primitives.css: dark text on a light terminal
  set("--term-bg", theme.term.background as string);
  set("--page", bg);
  // Window chrome (title bar, rail, sidebar) sits darker than the terminal; cards and menus a
  // touch lighter.
  set("--bg-chrome", mix(bg, "#000000", 0.4));
  set("--bg-content", mix(bg, "#000000", 0.52));
  set("--bg-elev", mix(bg, "#ffffff", 0.028));
  set("--bg-input", mix(bg, "#000000", 0.28));
  set("--bg-raised", mix(bg, "#ffffff", 0.058));
  set("--bg-raised-2", mix(bg, "#ffffff", 0.09));
  set("--line", mix(bg, "#ffffff", 0.055));
  set("--line-2", mix(bg, "#ffffff", 0.09));
  set("--line-3", mix(bg, "#ffffff", 0.15));
}
