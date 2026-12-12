let counter = 0;
export const uid = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export const basename = (p: string) => {
  const parts = p.replace(/[\\/]+$/, "").split(/[\\/]/);
  return parts[parts.length - 1] || p;
};

export const shortPath = (p: string, home?: string) => {
  if (home && p.toLowerCase().startsWith(home.toLowerCase())) return "~" + p.slice(home.length);
  return p;
};

export function elapsed(since: number, now = Date.now()) {
  const s = Math.max(0, Math.floor((now - since) / 1000));
  if (s < 60) return "<1m";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}

/** Format a Windows path for pasting into a pane, based on the shell that will receive it. */
export function formatPathForShell(p: string, kind: string, isAgent: boolean): string {
  const needsQuote = /[\s'"&()^%!$`;]/.test(p);
  if (!isAgent && (kind === "gitbash" || kind === "wsl")) {
    let x = p.replace(/\\/g, "/");
    const m = /^([A-Za-z]):\/?(.*)$/.exec(x);
    if (m) x = (kind === "wsl" ? "/mnt/" : "/") + m[1].toLowerCase() + "/" + m[2];
    return needsQuote ? `'${x.replace(/'/g, `'\\''`)}'` : x;
  }
  if (!isAgent && (kind === "pwsh" || kind === "powershell")) {
    // Anything but plain path characters is quoted (PowerShell also reads , { } @ # [ ] specially).
    // PowerShell treats the curly quotes ‘ ’ ‚ ‛ as single quotes too: a file named x’;calc;’.png
    // would end the string early and run `calc`. Each one is doubled, like '.
    return /[^A-Za-z0-9_\-.:\\/]/.test(p) ? `'${p.replace(/['‘’‚‛]/g, "$&$&")}'` : p;
  }
  return needsQuote ? `"${p}"` : p;
}

/** Strip spinner glyphs and decorations agents put at the start of the window title. */
export function cleanTitle(raw: string): string {
  return raw
    .replace(/^[\s⠀-⣿✻✽✶✳✢·*●◐◓◑◒◇◆○•⏺>|\-–—]+/u, "")
    .trim();
}

export const isSpinnerTitle = (raw: string) => /^[\s]*[⠀-⣿]/u.test(raw);

export function fuzzyScore(query: string, text: string): number {
  if (!query) return 1;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const idx = t.indexOf(q);
  if (idx >= 0) return 1000 - idx * 2 - (t.length - q.length) * 0.1;
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return -1;
    streak = found === ti ? streak + 1 : 0;
    score += 10 + streak * 5 - (found - ti);
    ti = found + 1;
  }
  return score;
}

// Space and group colours. Existing sessions store an index, so new colours only ever go at
// the end. -1 means no colour.
export const SPACE_COLORS = ["#5e9eff", "#f5a524", "#a78bfa", "#3ecf8e", "#f472b6", "#22d3ee", "#fb7185", "#a3e635", "#a1a1aa"];
export const SPACE_COLOR_NAMES = ["Blue", "Amber", "Violet", "Green", "Pink", "Cyan", "Rose", "Lime", "Grey"];

/** A space or group colour as CSS, or undefined for "no colour". */
export const colorOf = (c: number | undefined): string | undefined =>
  c == null || c < 0 ? undefined : SPACE_COLORS[c % SPACE_COLORS.length];

/** The colour used least among `used`, earliest first: new spaces and groups don't repeat. */
export function nextColor(used: number[]): number {
  const n = SPACE_COLORS.length - 1; // grey is never picked automatically
  const counts = new Array(n).fill(0);
  for (const c of used) if (c >= 0 && c < n) counts[c]++;
  return counts.indexOf(Math.min(...counts));
}
