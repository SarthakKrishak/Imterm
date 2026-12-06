// Agents and Models (OpenRouter).
import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ChevronDown, ExternalLink } from "lucide-react";
import { useStore, setUi, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { uid } from "@/lib/util";
import type { KeyStatus, Provider } from "@/types";
import { LocalModelsGroup } from "@/features/models/LocalModels";
import { AgentGlyph } from "@/ui/icons";
import { Button, Segmented } from "@/ui/primitives";
import { Group, Header, Row, Toggle } from "../controls";

export function AgentsSettings() {
  const agents = useStore((s) => s.profiles.agents);
  const custom = useStore((s) => s.settings.customAgents);
  const [draft, setDraft] = useState({ name: "", command: "" });
  const add = () => {
    A.updateSettings({ customAgents: [...custom, { id: `custom-${uid()}`, name: draft.name.trim(), command: draft.command.trim() }] });
    toast(`Added ${draft.name.trim()}`, "success");
    setDraft({ name: "", command: "" });
  };
  return (
    <>
      <Header title="Agents" desc="How Termium runs and tracks coding agents." />
      <Group>
        <Row label="Continue Codex after a usage limit" desc="When the limit resets, types “continue” for you, unless you've typed in that pane since. Claude Code already does this on its own."><Toggle k="resumeAfterLimit" label="Continue after usage limit" /></Row>
        <Row label="Shift+Enter inserts a new line" desc="Sends a line feed, which Claude Code and Codex read as a new line"><Toggle k="shiftEnterNewline" label="Shift+Enter newline" /></Row>
        <Row label="Resume conversations on relaunch" desc="claude --continue, codex resume --last, opencode --continue, pi --continue"><Toggle k="resumeAgents" label="Resume conversations" /></Row>
        <Row label="Checkpoint before an agent starts" desc="A restorable git snapshot each time an agent starts in a repo, skipped when nothing changed"><Toggle k="autoCheckpoint" label="Auto checkpoints" /></Row>
      </Group>
      <Group title="Installed agents" footer={<>Install runs the agent's official installer in a new tab, adding Node.js first if it needs it. Detected from your PATH; installs made outside Termium appear after <button className="link" onClick={() => A.reloadProfiles().then(() => toast("Agents re-detected", "success"))}>re-detecting</button>.</>}>
        {agents.map((a) => (
          <Row key={a.id} lead={<AgentGlyph id={a.id} size={18} />} label={a.name} desc={<span className="mono">{a.installed ? a.path : a.installHint}</span>}>
            {custom.some((c) => c.id === a.id)
              ? <Button size="sm" variant="ghost" onClick={() => A.updateSettings({ customAgents: custom.filter((c) => c.id !== a.id) })}>Remove</Button>
              : a.installed
                ? <span className="pill ok">Installed</span>
                : <Button size="sm" variant="ghost" onClick={() => { setUi({ settings: false }); A.installAgent(a.id); }}>Install</Button>}
          </Row>
        ))}
      </Group>
      <Group title="Add a custom agent" footer="Any CLI works, for example aider, goose or your own script. It runs inside PowerShell.">
        <div className="set-row">
          <input className="input" style={{ width: 150 }} placeholder="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <input className="input grow" placeholder="Command, e.g. aider --model sonnet" spellCheck={false} value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.target.value })}
            onKeyDown={(e) => e.key === "Enter" && draft.name.trim() && draft.command.trim() && add()} />
          <Button variant="primary" size="sm" disabled={!draft.name.trim() || !draft.command.trim()} onClick={add}>Add agent</Button>
        </div>
      </Group>
    </>
  );
}

export function Models() {
  const agents = useStore((s) => s.profiles.agents);
  const model = useStore((s) => s.settings.openrouterModel);
  const provider = useStore((s) => s.settings.defaultProvider);
  const ollamaModel = useStore((s) => s.settings.ollamaModel);
  const [st, setSt] = useState<KeyStatus | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => api.openrouterStatus().then(setSt).catch(() => setSt(null));
  useEffect(() => { refresh(); }, []);
  const save = async () => {
    setBusy(true);
    try {
      setSt(await api.openrouterSetKey(key));
      setKey("");
      toast("OpenRouter connected", "success");
    } catch (e) {
      toast(`Couldn't save the key — ${e}`, "error");
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    await api.openrouterClearKey();
    if (provider === "openrouter") A.updateSettings({ defaultProvider: "account" });
    refresh();
    toast("OpenRouter key removed", "success");
  };
  const usage = st?.usage != null ? `$${st.usage.toFixed(2)} used${st.limit != null ? ` of $${st.limit.toFixed(2)}` : ""}` : "";
  return (
    <>
      <Header title="Models" desc="Run Claude Code, Codex and OpenCode on any model through OpenRouter, on a local model through Ollama, or keep using each agent's own login." />
      <Group
        title="OpenRouter"
        footer={<>Your key is stored in Windows Credential Manager. It's never written to a file and only goes to openrouter.ai and the agent you start. <button className="link" onClick={() => openUrl("https://openrouter.ai/keys")}>Get a key <ExternalLink size={11} /></button></>}
      >
        {st?.configured ? (
          <Row
            label={st.valid ? "Connected" : "Key saved, but not working"}
            desc={<span className="mono">{st.hint}{st.label ? ` · ${st.label}` : ""}{usage ? ` · ${usage}` : ""}{st.isFreeTier ? " · free tier" : ""}{st.error ? ` · ${st.error}` : ""}</span>}
          >
            <span className={`pill ${st.valid ? "ok" : "warn"}`}>{st.valid ? "Active" : "Check key"}</span>
            <Button size="sm" variant="ghost" onClick={remove}>Remove</Button>
          </Row>
        ) : (
          <Row label="API key" desc="Starts with sk-or-">
            <input className="input w-md" type="password" placeholder="sk-or-v1-…" value={key} spellCheck={false} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key.trim() && save()} />
            <Button size="sm" variant="primary" disabled={!key.trim() || busy} onClick={save}>Connect</Button>
          </Row>
        )}
        <Row label="Default model" desc="Used when you start an agent on OpenRouter">
          <button className="model-chip" onClick={() => setUi({ modelPicker: true })}><span>{model || "Choose a model"}</span> <ChevronDown size={12} /></button>
        </Row>
      </Group>
      <LocalModelsGroup />
      <Group title="Default">
        <Row label="Start agents on" desc="Change it per session from New session → Run on">
          <Segmented<Provider>
            value={provider}
            onChange={(v) => {
              if (v === "openrouter" && !st?.configured) return toast("Connect OpenRouter first — Add your API key above.", "error");
              if (v === "ollama" && !ollamaModel) return toast("Pick a local model first — Use for agents, under Local models.", "error");
              A.updateSettings({ defaultProvider: v });
            }}
            options={[{ value: "account", label: "Their own login" }, { value: "openrouter", label: "OpenRouter" }, { value: "ollama", label: "Local model" }]}
          />
        </Row>
      </Group>
      <Group title="Supported agents">
        {agents.filter((a) => !a.id.startsWith("custom") && a.id !== "ollama").map((a) => {
          const ok = A.OPENROUTER_AGENTS.includes(a.id);
          const local = A.LOCAL_AGENTS.includes(a.id);
          return (
            <div key={a.id} className="set-row compact">
              <AgentGlyph id={a.id} size={16} />
              <div className="set-label grow">{a.name}</div>
              {ok && <span className="pill ok">OpenRouter</span>}
              {local && <span className="pill ok">Local models</span>}
              {!ok && !local && <span className="pill">Own login only</span>}
            </div>
          );
        })}
      </Group>
    </>
  );
}
