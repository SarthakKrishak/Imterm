import { Check } from "lucide-react";
import type { TermiumTheme } from "@/lib/themes";

/** A tiny fake agent session rendered in the theme's own colours. */
export function ThemePreview({ theme }: { theme: TermiumTheme }) {
  const c = theme.term;
  return (
    <span className="theme-preview" style={{ background: c.background, color: c.foreground }}>
      <span><span style={{ color: c.green }}>❯</span> claude <span style={{ color: c.brightBlack }}>--continue</span></span>
      <span><span style={{ color: c.magenta }}>⏺</span> Update(<span style={{ color: c.cyan }}>src/app.ts</span>)</span>
      <span><span style={{ color: c.green }}>+ added</span> <span style={{ color: c.red }}>− removed</span> <span style={{ color: c.yellow }}>! warn</span></span>
      <span className="tp-swatches">
        {[c.red, c.yellow, c.green, c.cyan, c.blue, c.magenta].map((col, i) => <i key={i} style={{ background: col }} />)}
      </span>
    </span>
  );
}

export function ThemeCard({ theme, active, onPick, showBy }: { theme: TermiumTheme; active: boolean; onPick: () => void; showBy?: boolean }) {
  return (
    <button className={`theme-card ${active ? "active" : ""}`} onClick={onPick} aria-pressed={active}>
      <ThemePreview theme={theme} />
      <span className="tc-name">
        <span className="truncate">{theme.name}</span>
        {showBy && theme.by && <span className="tc-by">{theme.by}</span>}
        {active && <Check size={13} className="tc-check" />}
      </span>
    </button>
  );
}
