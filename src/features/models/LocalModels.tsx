// Local models through Ollama: detect it, install or start it, list and pull models, and pick the
// model agents use when they run on "Local" (src-tauri/src/ollama.rs).

import { useEffect, useState, type MouseEvent } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronDown, Download, ExternalLink, MessageSquare, Play } from "lucide-react";
import { useStore, setUi, get, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import type { OllamaStatus } from "@/types";
import { Button } from "@/ui/primitives";
import { Group, Row } from "@/features/settings/controls";

const GB = 1024 ** 3;
const fmtSize = (b: number) => (b >= GB ? `${(b / GB).toFixed(1)} GB` : `${Math.round(b / 1024 ** 2)} MB`);

/** Coding models that run well locally, smallest first. Names as in Ollama's library. */
const SUGGESTED = [
  { name: "qwen3-coder:30b", note: "Best all-round coder · ~19 GB" },
  { name: "gpt-oss:20b", note: "OpenAI's open model · ~14 GB" },
  { name: "devstral:24b", note: "Mistral's agentic coder · ~14 GB" },
  { name: "qwen2.5-coder:7b", note: "Light, for 8 GB GPUs · ~5 GB" },
];

let last: OllamaStatus | null = null;

/** Ollama's status, refreshed every few seconds while something shows it. */
export function useOllama(every = 4000) {
  const [st, setSt] = useState<OllamaStatus | null>(last);
  useEffect(() => {
    let alive = true;
    const load = () => api.ollamaStatus().then((s) => { last = s; if (alive) setSt(s); }).catch(() => {});
    load();
    const t = window.setInterval(load, every);
    return () => { alive = false; clearInterval(t); };
  }, [every]);
  return st;
}

/** Run an Ollama command in a new tab of the current space. */
function inTab(name: string, cmd: string) {
  setUi({ settings: false, settingsSection: undefined, launcher: null });
  A.openPane({ where: "tab", tabName: name, typeText: `${cmd}\r` });
}

export const pullModel = (m: string) => inTab(`Pull ${m}`, `ollama pull ${m}`);
const chatWith = (m: string) => inTab(m, `ollama run ${m}`);

/** The local model chip in New session → Run on: opens a menu of installed models. */
export function LocalModelChip() {
  const model = useStore((s) => s.settings.ollamaModel);
  const st = useOllama(8000);
  const open = (e: MouseEvent) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const models = st?.models ?? [];
    setUi({
      menu: {
        x: r.left,
        y: r.bottom + 4,
        items: [
          ...models.map((m) => ({ label: m.name, hint: m.name === get().settings.ollamaModel ? "Current" : fmtSize(m.size), action: () => A.updateSettings({ ollamaModel: m.name }) })),
          ...(models.length ? [{ separator: true, label: "" }] : []),
          { label: !st?.installed ? "Install Ollama…" : !st.running ? "Start Ollama…" : "Manage local models…", action: () => setUi({ launcher: null, settings: true, settingsSection: "models" }) },
        ],
      },
    });
  };
  return (
    <button className="model-chip" onClick={open}>
      <span>{model || (st && !st.running ? "Ollama isn't running" : "Choose model")}</span> <ChevronDown size={12} />
    </button>
  );
}

/** Settings → Models → Local models. */
export function LocalModelsGroup() {
  const st = useOllama();
  const model = useStore((s) => s.settings.ollamaModel);
  const [draft, setDraft] = useState("");
  const [starting, setStarting] = useState(false);
  const start = async () => {
    setStarting(true);
    try {
      await api.ollamaStart();
      toast("Starting Ollama — It takes a few seconds.", "success");
    } catch (e) {
      toast(String(e), "error");
    } finally {
      setTimeout(() => setStarting(false), 4000);
    }
  };
  const installed = new Set(st?.models.map((m) => m.name));
  return (
    <Group
      title="Local models (Ollama)"
      footer={<>Runs Claude Code, Codex and OpenCode on a model on this PC, with no API key, through Ollama. Coding agents want a large context window and a strong GPU; small models may struggle with tools. <button className="link" onClick={() => openUrl("https://ollama.com/search?c=tools")}>Browse models <ExternalLink size={11} /></button></>}
    >
      {!st ? (
        <Row label="Looking for Ollama…" />
      ) : !st.installed ? (
        <Row label="Ollama isn't installed" desc="Termium runs Ollama's official installer (ollama.com/install.ps1) in a new tab.">
          <Button size="sm" variant="primary" icon={<Download size={13} />} onClick={() => { setUi({ settings: false }); A.installAgent("ollama"); }}>Install Ollama</Button>
        </Row>
      ) : !st.running ? (
        <Row label="Ollama is installed, but not running" desc={<span className="mono">{st.path}</span>}>
          <Button size="sm" variant="primary" icon={<Play size={13} />} disabled={starting} onClick={start}>{starting ? "Starting…" : "Start Ollama"}</Button>
        </Row>
      ) : (
        <Row label="Ollama is running" desc={<span className="mono">v{st.version} · {st.models.length} model{st.models.length === 1 ? "" : "s"} · localhost:11434</span>}>
          <span className="pill ok">Running</span>
        </Row>
      )}
      {st?.running && st.models.map((m) => (
        <div key={m.name} className={`set-row compact local-model ${m.name === model ? "current" : ""}`}>
          <div className="set-text">
            <div className="set-label mono">{m.name}</div>
            <div className="set-desc">{[m.params, m.quant, fmtSize(m.size), m.family].filter(Boolean).join(" · ")}</div>
          </div>
          <div className="set-control">
            <Button size="sm" variant="ghost" icon={<MessageSquare size={13} />} onClick={() => chatWith(m.name)}>Chat</Button>
            {m.name === model
              ? <span className="pill ok">Default</span>
              : <Button size="sm" variant="secondary" onClick={() => A.updateSettings({ ollamaModel: m.name })}>Use for agents</Button>}
          </div>
        </div>
      ))}
      {st?.running && (
        <>
          <Row label="Pull a model" desc="Downloads it in a new tab. Any name from ollama.com/library works.">
            <input className="input w-md mono" placeholder="e.g. qwen3-coder:30b" spellCheck={false} value={draft}
              onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === "Enter" && /^[\w./:-]+$/.test(draft.trim()) && pullModel(draft.trim())} />
            <Button size="sm" variant="primary" disabled={!/^[\w./:-]+$/.test(draft.trim())} onClick={() => pullModel(draft.trim())}>Pull</Button>
          </Row>
          <div className="local-suggest">
            {SUGGESTED.filter((s) => !installed.has(s.name)).map((s) => (
              <button key={s.name} className="suggest-chip" onClick={() => pullModel(s.name)}>
                <Download size={12} />
                <span className="mono">{s.name}</span>
                <span className="muted">{s.note}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </Group>
  );
}
