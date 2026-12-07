// The usage dashboard: Glyph terminal components (Ink) rendered into an xterm.js
// terminal by Glyph's browser runtime. Loaded on demand when the popup opens, so Ink and
// its layout engine never cost anything at startup.

// First: the runtime installs the `process` shim Ink expects before Ink itself loads.
import { mountInk, type MountedInk } from "@glyph/browser-runtime";
import { Box, Text } from "ink";
import { createTheme, darkTheme, GlyphProvider, type Tone } from "@glyph/core";
import { BarChart, Columns, KeyHints, Panel, ProgressBar, Sparkline, StatusBar, Table } from "@glyph/ui";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { Usage, UsageProc } from "@/types";

const GB = 1024 ** 3;
const MB = 1024 ** 2;
export const fmtBytes = (b: number) => (b >= GB ? `${(b / GB).toFixed(b >= 10 * GB ? 0 : 1)} GB` : `${Math.round(b / MB)} MB`);
export const fmtPct = (v: number) => (v < 10 ? `${v.toFixed(1)}%` : `${Math.round(v)}%`);

/** Glyph's dark theme in Termium's graphite colours: near-white accent, blue → green → white gradient. */
export function termiumTheme(background: string) {
  return createTheme(darkTheme, {
    name: "termium",
    gradient: ["#6ea8ff", "#4cc38a", "#e6e6e6"],
    colors: {
      fg: "#ededf0",
      muted: "#a3a3ad",
      subtle: "#5c5c66",
      accent: "#e6e6e6",
      accentMuted: "#26272c",
      info: "#5b9dff",
      success: "#3ecf8e",
      warning: "#f0844c",
      danger: "#f26b70",
      border: "#2c2d33",
      borderFocus: "#e6e6e6",
      selection: "#23252c",
      background,
      surface: "#16171b",
      surfaceRaised: "#1e1f24",
    },
  });
}

const GROUP_LABEL = { app: "Termium app", ui: "Interface", hosts: "Console hosts" } as const;

/** A panel's headline figure: the number in bold, what it means dimmed beside it. */
function Figure({ value, detail, theme }: { value: string; detail: string; theme: ReturnType<typeof termiumTheme> }) {
  return (
    <Text wrap="truncate">
      <Text bold color={theme.colors.fg}>{value}</Text>
      <Text color={theme.colors.muted}>{"  "}{detail}</Text>
    </Text>
  );
}

/**
 * Termium itself (the app, its interface and console hosts) apart from what runs in its panes
 * (shells and agents): an agent such as Claude Code often uses more memory than Termium, and one
 * total for both made that look like Termium's own cost.
 */
function split(u: Usage) {
  let ownCpu = 0, ownMem = 0, paneCpu = 0, paneMem = 0;
  for (const g of u.groups) {
    if (g.kind === "pane") { paneCpu += g.cpu; paneMem += g.mem; }
    else { ownCpu += g.cpu; ownMem += g.mem; }
  }
  return { ownCpu, ownMem, paneCpu, paneMem };
}

type Row = {
  name: string;
  where: string;
  cpu: string;
  mem: string;
  hot: boolean;
};

function Dashboard({ samples, labels, theme, rows }: { samples: Usage[]; labels: Record<number, string>; theme: ReturnType<typeof termiumTheme>; rows: number }) {
  const u = samples[samples.length - 1];
  if (!u) return <Text color={theme.colors.muted}>Measuring…</Text>;
  const series = (f: (s: Usage) => number) => {
    const v = samples.map(f);
    return v.length > 1 ? v : [v[0] ?? 0, v[0] ?? 0];
  };
  const load: { text: string; tone: Tone } = u.termiumCpu < 15 ? { text: "● light load", tone: "success" } : u.termiumCpu < 40 ? { text: "● busy", tone: "warning" } : { text: "● heavy load", tone: "danger" };
  const where = (p: UsageProc) => (p.ptyId != null ? labels[p.ptyId] ?? `Pane ${p.ptyId}` : /msedgewebview2/i.test(p.name) ? "Interface" : /conhost|openconsole/i.test(p.name) ? "Console host" : "Termium");
  const procRows: Row[] = u.top.map((p) => ({
    name: p.name.replace(/\.exe$/i, ""),
    where: where(p),
    cpu: fmtPct(p.cpu),
    mem: fmtBytes(p.mem),
    hot: p.cpu >= 10,
  }));
  const bars = u.groups.map((g) => ({
    label: g.kind === "pane" ? labels[g.ptyId ?? -1] ?? `Pane ${g.ptyId}` : GROUP_LABEL[g.kind],
    value: Math.round(g.mem / MB),
    tone: (g.kind === "pane" ? "accent" : "info") as Tone,
  }));
  const parts = split(u);
  const sysMem = u.systemMemTotal ? (u.systemMemUsed / u.systemMemTotal) * 100 : 0;
  const clock = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    // Never taller than the terminal: a frame that scrolls leaves a stale line behind.
    <Box flexDirection="column" gap={1} paddingX={1} paddingTop={1} height={rows} overflow="hidden">
      <StatusBar
        background
        left={[
          { text: "TERMIUM", tone: "accent", pill: true, bold: true },
          { text: load.text, tone: load.tone, bold: true },
          { text: `${u.procs} processes · ${u.threads} threads`, priority: 2 },
          { text: `${u.cpuCount} cores`, priority: 3 },
        ]}
        right={[{ text: `live · ${clock}`, priority: 1 }]}
      />
      {/* The figures sit inside each panel, not in its border: a panel drops a border
          subtitle that doesn't fit, and at four panels per row none of them did. */}
      <Columns count={{ xs: 1, sm: 2, lg: 4 }} gap={1}>
        <Panel title="Termium itself" tone={parts.ownCpu >= 40 ? "danger" : undefined}>
          <Figure value={fmtBytes(parts.ownMem)} detail={`${fmtPct(parts.ownCpu)} CPU`} theme={theme} />
          <Sparkline data={series((s) => split(s).ownCpu)} gradient />
        </Panel>
        <Panel title="Agents and shells">
          <Figure value={fmtBytes(parts.paneMem)} detail={`${fmtPct(parts.paneCpu)} CPU`} theme={theme} />
          <Sparkline data={series((s) => split(s).paneMem / MB)} gradient />
        </Panel>
        <Panel title="Laptop CPU">
          <Figure value={fmtPct(u.systemCpu)} detail={`of ${u.cpuCount} cores`} theme={theme} />
          <Sparkline data={series((s) => s.systemCpu)} tone="info" />
        </Panel>
        <Panel title="Laptop memory">
          <Figure value={fmtBytes(u.systemMemUsed)} detail={`of ${fmtBytes(u.systemMemTotal)}`} theme={theme} />
          <ProgressBar value={sysMem / 100} variant="thin" gradient showPercent />
        </Panel>
      </Columns>
      <Columns count={{ xs: 1, md: 2 }} gap={1}>
        <Panel title="Busiest processes" gradient>
          <Table<Row>
            focus
            selectable
            limit={8}
            data={procRows}
            columns={[
              { key: "name", header: "Process", grow: 1 },
              { key: "where", header: "Part of", grow: 1, priority: 1 },
              { key: "cpu", header: "CPU", align: "right", color: (r) => (r.hot ? theme.colors.warning : undefined) },
              { key: "mem", header: "Memory", align: "right" },
            ]}
          />
        </Panel>
        <Panel title="Memory by part">
          <BarChart data={bars} format={(v) => (v >= 1024 ? `${(v / 1024).toFixed(1)} GB` : v < 1 ? "<1 MB" : `${v} MB`)} sort />
        </Panel>
      </Columns>
      <KeyHints hints={[{ keys: "esc", label: "close" }, { keys: "↑↓", label: "select a process" }, { keys: "1s", label: "refresh", priority: 2 }]} />
    </Box>
  );
}

export interface UsageView {
  update(samples: Usage[], labels: Record<number, string>): void;
  fit(): void;
  focus(): void;
  dispose(): void;
}

/** Mount the dashboard into `el`. `onClose` runs when Esc is pressed inside it. */
export function mountUsage(el: HTMLElement, onClose: () => void): UsageView {
  const bg = getComputedStyle(document.documentElement).getPropertyValue("--bg-elev").trim() || "#111215";
  const theme = termiumTheme(bg);
  const term = new Terminal({
    fontFamily: '"JetBrains Mono Variable", "Cascadia Code", Consolas, monospace',
    fontSize: 12,
    lineHeight: 1.15,
    scrollback: 0,
    cursorBlink: false,
    cursorInactiveStyle: "none",
    customGlyphs: true,
    theme: { background: bg, foreground: "#ededf0", cursor: bg, cursorAccent: bg, selectionBackground: "#ffffff26" },
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(el);
  fit.fit();
  term.attachCustomKeyEventHandler((ev) => {
    if (ev.type === "keydown" && ev.key === "Escape") {
      onClose();
      return false;
    }
    return true;
  });
  let ink: MountedInk | null = null;
  let last: [Usage[], Record<number, string>] = [[], {}];
  const render = () => {
    const tree = (
      <GlyphProvider theme={theme}>
        <Dashboard samples={last[0]} labels={last[1]} theme={theme} rows={term.rows} />
      </GlyphProvider>
    );
    if (ink) ink.rerender(tree);
    else ink = mountInk(tree, term);
  };
  // After a resize the runtime clears the screen; draw again at the new height.
  term.onResize(() => { if (ink) render(); });
  return {
    update(samples, labels) {
      last = [samples, labels];
      render();
    },
    fit: () => fit.fit(),
    focus: () => term.focus(),
    dispose() {
      ink?.unmount();
      term.dispose();
    },
  };
}
