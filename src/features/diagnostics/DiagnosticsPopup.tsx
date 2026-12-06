import { useEffect, useRef, useState } from "react";
import { Stethoscope, X } from "lucide-react";
import { useStore, setUi, get } from "@/state/store";
import { api } from "@/lib/api";
import * as reg from "@/terminal/registry";
import { IconButton } from "@/ui/primitives";
import { GlyphCredit } from "@/ui/GlyphCredit";
import type { DiagnosticCheck, DiagnosticsView } from "./view";

type Check = DiagnosticCheck;
const STEPS = ["shells", "agents", "git", "conpty", "webview", "config", "explorer", "openrouter"] as const;
const LABELS: Record<(typeof STEPS)[number], string> = {
  shells: "Shells",
  agents: "Coding agents",
  git: "Git",
  conpty: "Console layer",
  webview: "WebView2",
  config: "Settings folder",
  explorer: "Explorer menu",
  openrouter: "OpenRouter",
};

/** Runs every check, reporting each result as soon as it is known. */
async function runChecks(report: (c: Check[]) => void) {
  const checks: Check[] = STEPS.map((id) => ({ id, label: LABELS[id], status: "pending" }));
  const set = (id: string, c: Partial<Check>) => {
    const i = checks.findIndex((x) => x.id === id);
    checks[i] = { ...checks[i], ...c };
    report([...checks]);
  };
  report([...checks]);
  // Facts from the backend come in one call; the rest the UI already knows.
  set("shells", { status: "running" });
  const [diag, explorer, openrouter] = await Promise.all([
    api.diagnostics().catch(() => null),
    api.explorerStatus().catch(() => null),
    api.openrouterStatus().catch(() => null),
  ]);
  const step = () => new Promise((r) => setTimeout(r, 90)); // let each result land visibly

  const shells = get().profiles.shells;
  set("shells", shells.length
    ? { status: "pass", detail: shells.map((s) => s.name).join(", ") }
    : { status: "fail", detail: "none found", fix: "Install PowerShell 7 or Git for Windows, then run this again" });
  await step();

  set("agents", { status: "running" });
  const agents = get().profiles.agents.filter((a) => a.installed);
  set("agents", agents.length
    ? { status: "pass", detail: agents.map((a) => a.name).join(", ") }
    : { status: "warn", detail: "none on PATH", fix: "Install one (New session shows how), then open a new tab" });
  await step();

  set("git", { status: "running" });
  set("git", diag?.git
    ? { status: "pass", detail: diag.git }
    : { status: "warn", detail: "not found", fix: "Install Git for Windows: Changes and checkpoints need it" });
  await step();

  set("conpty", { status: "running" });
  set("conpty", diag?.conptyBundled
    ? { status: "pass", detail: "bundled ConPTY (fast output)" }
    : { status: "warn", detail: "Windows' built-in ConPTY (slower output)", fix: "Reinstall Termium to restore conpty.dll and OpenConsole.exe" });
  await step();

  set("webview", { status: "running" });
  set("webview", diag?.webview
    ? { status: "pass", detail: diag.webview }
    : { status: "fail", detail: "version unknown", fix: "Install or repair the Microsoft Edge WebView2 Runtime" });
  await step();

  set("config", { status: "running" });
  set("config", diag?.configWritable
    ? { status: "pass", detail: diag.configDir }
    : { status: "fail", detail: diag ? `can't write to ${diag.configDir}` : "unknown", fix: "Check that the folder exists and isn't read-only" });
  await step();

  set("explorer", { status: "running" });
  set("explorer", !explorer?.installed
    ? { status: "pass", detail: "off (optional)" }
    : explorer.exeMatches
      ? { status: "pass", detail: "on" }
      : { status: "warn", detail: "points to another Termium build", fix: "Settings → Integrations: turn the menu off and on" });
  await step();

  set("openrouter", { status: "running" });
  set("openrouter", !openrouter?.configured
    ? { status: "pass", detail: "not set (optional)" }
    : openrouter.valid
      ? { status: "pass", detail: openrouter.label ? `key works · ${openrouter.label}` : "key works" }
      : { status: "warn", detail: openrouter.error || "key rejected", fix: "Settings → Models: paste a new key" });
}

/** Settings → Help → Check setup, or "Run diagnostics" in the command palette. */
export function DiagnosticsPopup() {
  const open = useStore((s) => s.ui.diagnostics);
  if (!open) return null;
  return <DiagnosticsInner />;
}

function DiagnosticsInner() {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string | null>(null);
  const close = () => setUi({ diagnostics: false });

  useEffect(() => {
    let alive = true;
    let view: DiagnosticsView | null = null;
    let ro: ResizeObserver | null = null;
    let running = false;
    const run = async () => {
      if (running) return;
      running = true;
      try { await runChecks((c) => alive && view?.update(c)); } finally { running = false; }
    };
    import("./view")
      .then(({ mountDiagnostics }) => {
        if (!alive || !ref.current) return;
        view = mountDiagnostics(ref.current, close, () => void run());
        view.focus();
        ro = new ResizeObserver(() => view?.fit());
        ro.observe(ref.current);
        void run();
      })
      .catch((e) => alive && setError(String(e)));
    return () => {
      alive = false;
      ro?.disconnect();
      view?.dispose();
      const id = get().focusedPaneId;
      if (id) setTimeout(() => reg.focus(id), 0);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <>
      <div className="scrim" onMouseDown={close} />
      <div className="usage-pop diag-pop anim-up" role="dialog" aria-label="Diagnostics">
        <div className="usage-head">
          <Stethoscope size={16} />
          <div className="uh-titles">
            <div className="uh-title">Diagnostics</div>
            <div className="uh-sub">Agents, shells, git and the Windows pieces Termium relies on</div>
          </div>
          <GlyphCredit />
          <IconButton size="sm" tip="Close|Esc" onClick={close}><X size={15} /></IconButton>
        </div>
        <div className="usage-body">
          <div className="usage-term" ref={ref} />
          {error && <div className="usage-note err">Couldn't run the checks: {error}</div>}
        </div>
      </div>
    </>
  );
}
