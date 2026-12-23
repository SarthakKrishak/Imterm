// Agents and Models (OpenRouter).
import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, ChevronDown, Download, ExternalLink, RefreshCw, Search, Trash2 } from "lucide-react";
import { useStore, setUi, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { uid } from "@/lib/util";
import { agentInfo, matchesAgent } from "@/lib/agents";
import type { KeyStatus, Provider } from "@/types";
import { LocalModelsGroup } from "@/features/models/LocalModels";
import { AgentGlyph } from "@/ui/icons";
import { Button, IconButton, Segmented } from "@/ui/primitives";
import { Group, Header, Row, Toggle } from "../controls";

export function AgentsSettings() {
  const agents = useStore((s) => s.profiles.agents);
  const custom = useStore((s) => s.settings.customAgents);
  const [draft, setDraft] = useState({ name: "", command: "" });
  const [q, setQ] = useState("");
  const installed = agents.filter((a) => a.installed);
  const missing = agents.filter((a) => !a.installed);
  const offered = missing.filter((a) => matchesAgent(a, q));
  const add = () => {
    A.updateSettings({ customAgents: [...custom, { id: `custom-${uid()}`, name: draft.name.trim(), command: draft.command.trim() }] });
    toast(`Added ${draft.name.trim()}`, "success");
    setDraft({ name: "", command: "" });
  };
  return (
    <>
      <Header title="Agents" desc="The coding agents on this PC, and how Termium runs them." />
      <Group
        title="On this PC"
        action={<Button size="sm" variant="ghost" icon={<RefreshCw size={13} />} tip="Look again for agents installed outside Termium" onClick={() => A.reloadProfiles().then(() => toast("Looked for agents again", "success"))}>Refresh</Button>}
      >
        {installed.map((a) => (
          <Row key={a.id} lead={<AgentGlyph id={a.id} size={18} />} label={a.name} desc={custom.some((c) => c.id === a.id) ? <span className="mono">{a.command}</span> : agentInfo(a.id)?.by}>
            {custom.some((c) => c.id === a.id)
              ? <IconButton size="sm" tip="Remove" onClick={() => A.updateSettings({ customAgents: custom.filter((c) => c.id !== a.id) })}><Trash2 size={14} /></IconButton>
              : <span className="set-ok" data-tip={a.path ?? undefined}><Check size={13} /> Ready</span>}
            <Button size="sm" onClick={() => { setUi({ settings: false, settingsSection: undefined }); A.launchAgent(a.id); }}>Start</Button>
          </Row>
        ))}
        {!installed.length && <Row label="No agents yet" desc="Install one below. Termium runs its official installer in a tab, so you see every step." />}
      </Group>
      {missing.length > 0 && (
        <Group
          title="More agents" bare
          desc="Installed with each maker's own installer. Node.js is added first when an agent needs it."
          action={(
            <div className="field-search sm">
              <Search size={13} />
              <input placeholder={`Search ${missing.length} agents`} value={q} spellCheck={false} aria-label="Search agents" onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
        >
          <div className="agent-grid">
            {offered.map((a) => (
              <div key={a.id} className="agent-tile">
                <AgentGlyph id={a.id} size={20} />
                <span className="at-text">
                  <span className="at-name">{a.name}</span>
                  <span className="at-about" data-tip={agentInfo(a.id)?.about}>{agentInfo(a.id)?.by}</span>
                </span>
                <Button size="sm" icon={<Download size={13} />} onClick={() => { setUi({ settings: false, settingsSection: undefined }); A.installAgent(a.id); }}>Install</Button>
              </div>
            ))}
            {!offered.length && <div className="agent-none">No agent matches “{q.trim()}”. Add its command below.</div>}
          </div>
        </Group>
      )}
      <Group title="Custom agent" desc="Any command works. It runs inside PowerShell." bare>
        <div className="set-card">
          <div className="set-row set-form">
            <input className="input" style={{ width: 160 }} placeholder="Name" aria-label="Name" value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
            <input className="input grow" placeholder="Command, for example aider --model sonnet" aria-label="Command" spellCheck={false} value={draft.command} onChange={(e) => setDraft({ ...draft, command: e.target.value })}
              onKeyDown={(e) => e.key === "Enter" && draft.name.trim() && draft.command.trim() && add()} />
            <Button disabled={!draft.name.trim() || !draft.command.trim()} onClick={add}>Add</Button>
          </div>
        </div>
      </Group>
      <Group title="Behaviour">
        <Row label="Resume conversations on relaunch" desc="Agents that can continue their last conversation do, when Termium reopens their tabs"><Toggle k="resumeAgents" label="Resume conversations" /></Row>
        <Row label="Checkpoint before an agent starts" desc="A git snapshot you can restore, skipped when nothing changed"><Toggle k="autoCheckpoint" label="Auto checkpoints" /></Row>
        <Row label="Continue Codex after a usage limit" desc="Types “continue” when the limit resets, unless you've typed in that pane since. Claude Code does this itself."><Toggle k="resumeAfterLimit" label="Continue after usage limit" /></Row>
        <Row label="Shift+Enter inserts a new line" desc="In Claude Code, Codex and other agents that read a line feed that way"><Toggle k="shiftEnterNewline" label="Shift+Enter newline" /></Row>
      </Group>
    </>
  );
}

export function Models() {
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
      <Header title="Models" desc="Claude Code, Codex and OpenCode can run on their own login, on any OpenRouter model, or on a model on this PC. Other agents use their own login." />
      <Group title="Default">
        <Row label="Start agents on" desc="Change it for one session in New session">
          <Segmented<Provider>
            value={provider}
            onChange={(v) => {
              if (v === "openrouter" && !st?.configured) return toast("Connect OpenRouter first — Add your API key below.", "error");
              if (v === "ollama" && !ollamaModel) return toast("Pick a local model first — Use for agents, under Local models.", "error");
              A.updateSettings({ defaultProvider: v });
            }}
            options={[{ value: "account", label: "Own login" }, { value: "openrouter", label: "OpenRouter" }, { value: "ollama", label: "Local model" }]}
          />
        </Row>
      </Group>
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
    </>
  );
}
