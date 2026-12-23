import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Circle, Loader2, RefreshCw, X, XCircle } from "lucide-react";
import { useStore, setUi, get } from "@/state/store";
import { api } from "@/lib/api";
import * as reg from "@/terminal/registry";
import { Button, IconButton } from "@/ui/primitives";

interface Check { id: string; label: string; status: "pending" | "running" | "pass" | "warn" | "fail"; detail?: string; fix?: string }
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

  const shells = get().profiles.shells.filter((x) => x.kind !== "ssh");
  set("shells", shells.length
    ? { status: "pass", detail: shells.map((s) => s.name).join(", ") }
    : { status: "fail", detail: "none found", fix: "Install PowerShell 7 or Git for Windows, then run this again" });

  set("agents", { status: "running" });
  const agents = get().profiles.agents.filter((a) => a.installed);
  set("agents", agents.length
    ? { status: "pass", detail: agents.map((a) => a.name).join(", ") }
    : { status: "warn", detail: "none on PATH", fix: "Install one (New session shows how), then open a new tab" });

  set("git", { status: "running" });
  set("git", diag?.git
    ? { status: "pass", detail: diag.git }
    : { status: "warn", detail: "not found", fix: "Install Git for Windows: Changes and checkpoints need it" });

  set("conpty", { status: "running" });
  set("conpty", diag?.conptyBundled
    ? { status: "pass", detail: "bundled ConPTY (fast output)" }
    : { status: "warn", detail: "Windows' built-in ConPTY (slower output)", fix: "Reinstall Termium to restore conpty.dll and OpenConsole.exe" });

  set("webview", { status: "running" });
  set("webview", diag?.webview
    ? { status: "pass", detail: diag.webview }
    : { status: "fail", detail: "version unknown", fix: "Install or repair the Microsoft Edge WebView2 Runtime" });

  set("config", { status: "running" });
  set("config", diag?.configWritable
    ? { status: "pass", detail: diag.configDir }
    : { status: "fail", detail: diag ? `can't write to ${diag.configDir}` : "unknown", fix: "Check that the folder exists and isn't read-only" });

  set("explorer", { status: "running" });
  set("explorer", !explorer?.installed
    ? { status: "pass", detail: "off (optional)" }
    : explorer.exeMatches
      ? { status: "pass", detail: "on" }
      : { status: "warn", detail: "points to another Termium build", fix: "In Settings, Windows, turn the menu off and on" });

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

const ICON = { pending: Circle, running: Loader2, pass: CheckCircle2, warn: AlertTriangle, fail: XCircle } as const;

function DiagnosticsInner() {
  const [checks, setChecks] = useState<Check[]>([]);
  const [busy, setBusy] = useState(true);
  const alive = useRef(true);
  const close = () => setUi({ diagnostics: false });
  const run = async () => {
    setBusy(true);
    try { await runChecks((c) => { if (alive.current) setChecks(c); }); } finally { if (alive.current) setBusy(false); }
  };

  useEffect(() => {
    alive.current = true;
    void run();
    return () => {
      alive.current = false;
      const id = get().focusedPaneId;
      if (id) setTimeout(() => reg.focus(id), 0);
    };
  }, []);

  const off = checks.filter((c) => c.status === "warn" || c.status === "fail").length;
  return (
    <>
      <div className="scrim dim" onMouseDown={close} />
      <div className="usage-pop diag-pop anim-up" role="dialog" aria-label="Diagnostics">
        <div className="usage-head">
          <div className="uh-titles">
            <div className="uh-title">Diagnostics</div>
            <div className="uh-sub">{busy ? "Checking what Termium relies on" : off ? `${off} thing${off === 1 ? "" : "s"} to look at` : "Everything Termium relies on works"}</div>
          </div>
          <Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} disabled={busy} onClick={() => void run()}>Check again</Button>
          <IconButton size="sm" tip="Close|Esc" onClick={close}><X size={15} /></IconButton>
        </div>
        <div className="usage-body">
          <div className="diag-list">
            {checks.map((c) => {
              const Icon = ICON[c.status];
              return (
                <div key={c.id} className={`diag-row diag-${c.status}`}>
                  <Icon size={15} className={c.status === "running" ? "spin" : undefined} aria-label={c.status} />
                  <span className="diag-name">{c.label}</span>
                  <span className="diag-detail">{c.detail ?? "…"}</span>
                  {c.fix && <span className="diag-fix">{c.fix}</span>}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </>
  );
}
