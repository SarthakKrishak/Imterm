// Clipboard, Integrations, Keyboard shortcuts and About.
import { useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { useStore, setUi, DEFAULT_SETTINGS, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { clearClips } from "@/lib/clip";
import { openMaker, sendFeedback } from "@/lib/feedback";
import { BINDINGS } from "@/app/keys";
import type { MenuStatus } from "@/types";
import { Button, Kbd, Switch } from "@/ui/primitives";
import { Logo } from "@/ui/icons";
import { Group, Header, NumberField, Row, Toggle } from "../controls";

export function ClipboardSettings() {
  const count = useStore((st) => st.clips.length);
  return (
    <>
      <Header title="Clipboard" desc="A searchable history of what you copy. Paste any earlier item with Ctrl+Shift+H." />
      <Group footer="Text that looks like a password, token or API key is never recorded, and neither is anything a password manager marks as private.">
        <Row label="Keep clipboard history" desc="Records text copied in Termium and in other apps"><Toggle k="clipboardHistory" label="Clipboard history" /></Row>
        <Row label="Items to keep" desc="Pinned items are always kept"><NumberField k="clipboardMax" min={20} max={1000} step={10} /></Row>
      </Group>
      <Group title="Stored history">
        <Row label={`${count} item${count === 1 ? "" : "s"}`} desc="Saved on this PC in your Termium settings folder">
          <Button size="sm" onClick={() => setUi({ settings: false, clipboard: true, inbox: false, changes: false })}>Open</Button>
          <Button size="sm" variant="danger" disabled={!count} onClick={() => setUi({ prompt: { title: "Clear clipboard history?", message: "Pinned items are kept. This can't be undone.", confirmOnly: true, danger: true, confirmLabel: "Clear history", onSubmit: () => clearClips(true) } })}>Clear…</Button>
        </Row>
      </Group>
    </>
  );
}

export function Integrations() {
  const agents = useStore((s) => s.profiles.agents);
  const [st, setSt] = useState<MenuStatus | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { api.explorerStatus().then(setSt).catch(() => {}); }, []);
  const installed = agents.filter((a) => a.installed);
  const apply = async (on: boolean) => {
    setBusy(true);
    try {
      A.updateSettings({ explorerMenu: on });
      await A.syncExplorerMenu(true);
      setSt(await api.explorerStatus());
      toast(on ? "Added to Explorer — Right-click a folder → Open in Termium" : "Removed from the Explorer menu", "success");
    } catch (e) {
      toast(`Couldn't update the Explorer menu — ${e}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Header title="Windows" desc="Start Termium from Explorer, scripts and other tools." />
      <Group
        title="Explorer"
        footer={<>Right-click a folder to start a terminal{installed.length ? <> or {installed.slice(0, 3).map((a) => a.name).join(", ")}{installed.length > 3 ? " and your other agents" : ""}</> : null} there. On Windows 11 it's under Show more options. Added for your user only, with no admin rights.</>}
      >
        <Row label="Open in Termium" desc={st?.installed && !st.exeMatches ? "Points to a different Termium build. Turn it off and on to use this one." : "In the right-click menu of folders"}>
          <Switch label="Explorer context menu" on={!!st?.installed} disabled={busy || !st} onChange={apply} />
        </Row>
        {st?.installed && (
          <Row label="Refresh menu entries" desc="After installing or removing an agent CLI">
            <Button size="sm" disabled={busy} onClick={() => apply(true)}>Refresh</Button>
          </Row>
        )}
      </Group>
      <Group title="Command line">
        <div className="set-row column">
          <div className="set-desc">Opens a folder, with an agent if you like, from any script or shortcut.</div>
          <code className="code-block">termium.exe --open "C:\code\my-app" --agent claude</code>
        </div>
      </Group>
      <Group title="Agent status protocol">
        <div className="set-row column">
          <div className="set-desc">Any tool can show its status in the sidebar and in notifications by printing OSC 7501.</div>
          <code className="code-block">printf '\e]7501;state=blocked:app=my-agent\e\\'</code>
        </div>
      </Group>
    </>
  );
}

export function Shortcuts() {
  const [q, setQ] = useState("");
  const rows = useMemo(() => {
    const extra = [
      { keys: "Ctrl+C", label: "Copy selection (otherwise interrupt)" },
      { keys: "Ctrl+V", label: "Paste text or screenshot" },
      { keys: "Shift+Enter", label: "New line in agent prompt" },
      { keys: "Ctrl+Click", label: "Open link or file:line" },
    ];
    const all = [...BINDINGS.map((b) => ({ keys: b.keys, label: b.label })), ...extra];
    const seen = new Set<string>();
    return all.filter((r) => {
      const k = r.label + r.keys;
      if (seen.has(k)) return false;
      seen.add(k);
      return !q || r.label.toLowerCase().includes(q.toLowerCase()) || r.keys.toLowerCase().includes(q.toLowerCase());
    });
  }, [q]);
  return (
    <>
      <Header title="Keyboard shortcuts" desc="They follow Windows Terminal. Keys that agents use, such as Ctrl+T, Ctrl+B and Ctrl+R, are left alone." />
      <div className="field-search" style={{ marginBottom: 16 }}>
        <Search size={14} />
        <input placeholder="Filter shortcuts" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} autoFocus />
      </div>
      <div className="set-card">
        {rows.map((r) => (
          <div key={r.label + r.keys} className="set-row compact">
            <div className="set-label grow">{r.label}</div>
            <Kbd keys={r.keys} />
          </div>
        ))}
        {!rows.length && <div className="set-row"><div className="set-desc">No shortcuts match “{q}”.</div></div>}
      </div>
    </>
  );
}

export function About() {
  const [info, setInfo] = useState<{ version: string; configDir: string; profile?: string | null } | null>(null);
  useEffect(() => { api.appInfo().then(setInfo).catch(() => {}); }, []);
  return (
    <>
      <div className="about-brand">
        <Logo size={44} />
        <div className="about-brand-text">
          <h2>Termium</h2>
          <p>Version {info?.version ?? "…"}</p>
        </div>
        <Button size="sm" onClick={() => setUi({ whatsNew: true })}>What's new</Button>
        <Button size="sm" onClick={() => void import("@/lib/updates").then((u) => u.checkForUpdatesNow())}>Check for updates</Button>
      </div>
      <Group title="This PC">
        <Row label="Settings folder" desc={<span className="mono">{info?.configDir}</span>}>
          <Button size="sm" onClick={() => info && api.openFolder(info.configDir).catch(() => {})}>Open</Button>
        </Row>
        {info?.profile && <Row label="Profile"><span className="mono">{info.profile}</span></Row>}
        <Row label="Diagnostics" desc="Checks agents, shells, git and the Windows parts Termium needs, with a fix for anything that's off">
          <Button size="sm" onClick={() => setUi({ diagnostics: true, settings: false })}>Run</Button>
        </Row>
      </Group>
      <Group title="Feedback" footer="Opens a GitHub issue in your browser with your Termium version filled in, and nothing else from this PC.">
        <Row label="Something broken or missing?" desc="Reports and ideas go straight to the maker">
          <Button size="sm" onClick={() => void sendFeedback("bug")}>Report a bug</Button>
          <Button size="sm" onClick={() => void sendFeedback("idea")}>Suggest a feature</Button>
        </Row>
        <Row label="Talk to the maker" desc="Questions or a quick note on X">
          <Button size="sm" onClick={openMaker}>Open X</Button>
        </Row>
      </Group>
      <Group title="Reset">
        <Row label="Restore default settings" desc="Spaces and tabs are kept">
          <Button size="sm" variant="danger" onClick={() => setUi({ prompt: { title: "Reset all settings?", message: "Appearance, terminal and agent preferences go back to their defaults. Spaces and tabs are kept.", confirmOnly: true, danger: true, confirmLabel: "Reset", onSubmit: () => { A.updateSettings({ ...DEFAULT_SETTINGS }); toast("Settings reset", "success"); } } })}>Reset…</Button>
        </Row>
      </Group>
    </>
  );
}
