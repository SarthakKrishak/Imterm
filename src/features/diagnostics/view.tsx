// The diagnostics check: Glyph's Diagnostics component (Ink) rendered into an xterm.js
// terminal by Glyph's browser runtime, like the usage dashboard. Loaded only when opened.

import { mountInk, type MountedInk } from "@glyph/browser-runtime";
import { Box } from "ink";
import { GlyphProvider } from "@glyph/core";
import { Diagnostics, KeyHints, type DiagnosticCheck } from "@glyph/ui";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { termiumTheme } from "@/features/usage/dashboard";

export type { DiagnosticCheck };

export interface DiagnosticsView {
  update(checks: DiagnosticCheck[]): void;
  fit(): void;
  focus(): void;
  dispose(): void;
}

/** Mount into `el`. Esc runs `onClose`; R runs `onRerun`. */
export function mountDiagnostics(el: HTMLElement, onClose: () => void, onRerun: () => void): DiagnosticsView {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-elev").trim() || "#111215";
  const theme = termiumTheme(bg);
  const term = new Terminal({
    fontFamily: '"JetBrains Mono Variable", "Cascadia Code", Consolas, monospace',
    fontSize: 12.5,
    lineHeight: 1.25,
    scrollback: 0,
    cursorBlink: false,
    cursorInactiveStyle: "none",
    customGlyphs: true,
    theme: { background: bg, foreground: "#ededf0", cursor: bg, cursorAccent: bg, selectionBackground: "#8f97ff33" },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(el);
  fit.fit();
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type !== "keydown") return true;
    if (ev.key === "Escape") { onClose(); return false; }
    if (ev.key === "r" || ev.key === "R") { onRerun(); return false; }
    return true;
  });

  let ink: MountedInk | null = null;
  let checks: DiagnosticCheck[] = [];
  const render = () => {
    const tree = (
      <GlyphProvider theme={theme}>
        <Box flexDirection="column" paddingX={1} paddingY={1}>
          <Diagnostics checks={checks} title="Termium setup" />
          <Box marginTop={1}>
            <KeyHints hints={[{ keys: "r", label: "run again" }, { keys: "esc", label: "close" }]} />
          </Box>
        </Box>
      </GlyphProvider>
    );
    if (ink) ink.rerender(tree);
    else ink = mountInk(tree, term);
  };
  term.onResize(() => { if (ink) render(); });
  render();

  return {
    update(next) { checks = next; render(); },
    fit() { try { fit.fit(); } catch { /* hidden */ } },
    focus() { term.focus(); },
    dispose() { ink?.unmount(); term.dispose(); },
  };
}
