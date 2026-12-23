// SSH hosts to open terminals on, and (later) phones that control Termium.
import { useState } from "react";
import { ChevronRight, Pencil, Plus, Smartphone, Trash2 } from "lucide-react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { newSshHost, sshAddress, sshTarget } from "@/lib/ssh";
import { uid } from "@/lib/util";
import type { SshHost } from "@/types";
import { ShellGlyph } from "@/ui/icons";
import { Button, IconButton } from "@/ui/primitives";
import { Group, Header, Row } from "../controls";

export function RemoteSettings() {
  const saved = useStore((s) => s.settings.sshHosts);
  const shells = useStore((s) => s.profiles.shells);
  const config = shells.filter((x) => x.id.startsWith("ssh:config:"));
  const [draft, setDraft] = useState<SshHost | null>(null);

  const connect = (profileId: string) => {
    setUi({ settings: false, settingsSection: undefined });
    A.openPane({ profileId, where: "tab" });
  };
  const save = (h: SshHost) => {
    const exists = saved.some((x) => x.id === h.id);
    A.updateSettings({ sshHosts: exists ? saved.map((x) => (x.id === h.id ? h : x)) : [...saved, h] });
    setDraft(null);
  };
  const remove = (h: SshHost) => setUi({
    prompt: {
      title: `Remove ${h.name || h.host}?`, message: "Terminals that are connected to it stay open. Your keys and known hosts aren't touched.",
      confirmOnly: true, danger: true, confirmLabel: "Remove",
      onSubmit: () => A.updateSettings({ sshHosts: useStore.getState().settings.sshHosts.filter((x) => x.id !== h.id) }),
    },
  });

  return (
    <>
      <Header title="SSH and remote" desc="Open terminals on other machines, next to the ones on this PC. Hosts show up in New session, the command palette and every empty space." />
      <Group
        title="SSH hosts"
        action={!draft && <Button size="sm" icon={<Plus size={13} />} onClick={() => setDraft(newSshHost(uid()))}>Add host</Button>}
        footer="Connects with Windows' own SSH client. It asks for passwords and new host keys in the terminal, and Termium never stores them."
      >
        {saved.map((h) => draft?.id === h.id
          ? <HostForm key={h.id} host={draft} onCancel={() => setDraft(null)} onSave={save} />
          : (
            <Row key={h.id} lead={<ShellGlyph kind="ssh" size={18} />} label={h.name || h.host} desc={<>{sshAddress(h)}{h.command && <>, runs <span className="mono">{h.command}</span></>}{h.forwards && <>, forwards {h.forwards}</>}</>}>
              <IconButton size="sm" tip="Remove" onClick={() => remove(h)}><Trash2 size={14} /></IconButton>
              <IconButton size="sm" tip="Edit" onClick={() => setDraft(h)}><Pencil size={14} /></IconButton>
              <Button size="sm" onClick={() => connect(`ssh:${h.id}`)}>Connect</Button>
            </Row>
          ))}
        {draft && !saved.some((h) => h.id === draft.id) && <HostForm key={draft.id} host={draft} onCancel={() => setDraft(null)} onSave={save} />}
        {!saved.length && !draft && <Row label="No saved hosts" desc="Add a server, a VPS or another PC to open a terminal on it with one click." />}
      </Group>
      {config.length > 0 && (
        <Group title="From your SSH config" desc="Names in ~/.ssh/config. Their settings are read from that file.">
          {config.map((c) => (
            <Row key={c.id} lead={<ShellGlyph kind="ssh" size={18} />} label={c.name} desc={c.program !== c.name ? c.program : undefined}>
              <Button size="sm" onClick={() => connect(c.id)}>Connect</Button>
            </Row>
          ))}
        </Group>
      )}
      <Group title="Phone access">
        <Row label="Control Termium from your phone" desc="Answer an agent while you're away from the PC" lead={<Smartphone size={18} />}><span className="set-soon">Coming soon</span></Row>
      </Group>
    </>
  );
}

function HostForm({ host, onSave, onCancel }: { host: SshHost; onSave: (h: SshHost) => void; onCancel: () => void }) {
  const [h, setH] = useState(host);
  const [port, setPort] = useState(host.port ? String(host.port) : "");
  const [more, setMore] = useState(!!(host.keyFile || host.folder || host.command || host.forwards || host.options));
  const [err, setErr] = useState("");
  const isNew = !host.host;
  const put = (k: keyof SshHost, v: string) => { setErr(""); setH((x) => ({ ...x, [k]: v })); };
  const submit = async () => {
    const n = port.trim() ? Number(port) : null;
    if (n !== null && (!Number.isInteger(n) || n < 1 || n > 65535)) return setErr("The port must be between 1 and 65535.");
    const clean: SshHost = { ...h, name: h.name.trim(), host: h.host.trim(), user: h.user.trim(), port: n, folder: h.folder.trim(), command: h.command.trim() };
    try {
      // The same checks connecting makes, so a mistake shows here and not in a terminal later.
      await api.sshCheck(sshTarget(`ssh:${clean.id}`, [clean])!);
    } catch (e) {
      return setErr(String(e));
    }
    onSave(clean);
  };
  const browse = async () => {
    const f = await openDialog({ multiple: false, title: "Choose a private key" });
    if (typeof f === "string") put("keyFile", f);
  };
  const field = (k: "name" | "host" | "user" | "folder" | "command" | "forwards" | "options" | "keyFile", placeholder: string, mono = false) => (
    <input
      className={`input ${mono ? "mono" : ""}`} value={h[k]} placeholder={placeholder} spellCheck={false} autoFocus={k === "host" && isNew}
      onChange={(e) => put(k, e.target.value)}
    />
  );
  return (
    <form className="ssh-form" onSubmit={(e) => { e.preventDefault(); void submit(); }} onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); onCancel(); } }}>
      <label className="ssh-field four"><span>Host</span>{field("host", "server.example.com or 10.0.0.5")}</label>
      <label className="ssh-field two"><span>Port</span><input className="input" inputMode="numeric" value={port} placeholder="22" onChange={(e) => { setErr(""); setPort(e.target.value); }} /></label>
      <label className="ssh-field"><span>User</span>{field("user", "Your Windows user name if empty")}</label>
      <label className="ssh-field"><span>Name</span>{field("name", h.host || "How it's listed in Termium")}</label>
      <button type="button" className={`ssh-more ${more ? "open" : ""}`} aria-expanded={more} onClick={() => setMore(!more)}><ChevronRight size={14} /> More options</button>
      {more && (
        <>
          <div className="ssh-field wide">
            <span>Key file</span>
            <div style={{ display: "flex", gap: 8 }}>{field("keyFile", "Your default keys if empty")}<Button onClick={() => void browse()}>Browse</Button></div>
          </div>
          <label className="ssh-field"><span>Start folder</span>{field("folder", "~/projects/app", true)}<small>On that machine, for Linux and macOS</small></label>
          <label className="ssh-field"><span>Run after connecting</span>{field("command", "claude", true)}<small>With tmux new -A -s main, work survives a lost connection</small></label>
          <label className="ssh-field"><span>Forward ports</span>{field("forwards", "3000, 8080:3000", true)}<small>Opens its port 3000 at localhost:3000 here, so Preview works</small></label>
          <label className="ssh-field"><span>Extra ssh options</span>{field("options", "-J bastion -A", true)}<small>As you would type them after ssh</small></label>
        </>
      )}
      <div className="ssh-form-foot">
        <span className="ssh-err" role="alert">{err}</span>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button variant="primary" type="submit" disabled={!h.host.trim()}>{isNew ? "Add host" : "Save"}</Button>
      </div>
    </form>
  );
}
