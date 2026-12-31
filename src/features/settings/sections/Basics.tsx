// General, Appearance, Terminal and Notifications: plain preference pages.
import { useEffect, useState } from "react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { THEMES } from "@/lib/themes";
import { Volume2 } from "lucide-react";
import { playChime } from "@/lib/sound";
import { Button, Segmented } from "@/ui/primitives";
import { Group, Header, NumberField, Row, Toggle } from "../controls";
import { ThemeCard } from "../ThemePreview";

export function General() {
  const defaultProfile = useStore((s) => s.settings.defaultProfile);
  const shells = useStore((s) => s.profiles.shells);
  const local = shells.filter((sh) => sh.kind !== "ssh");
  const update = useStore((s) => s.ui.update);
  const [version, setVersion] = useState("");
  useEffect(() => { api.appInfo().then((i) => setVersion(i.version)).catch(() => {}); }, []);
  return (
    <>
      <Header title="General" desc="How Termium starts, closes and stays up to date." />
      <Group title="Startup">
        <Row label="Default shell" desc="Used for new tabs and splits">
          <select className="select" value={defaultProfile} onChange={(e) => A.updateSettings({ defaultProfile: e.target.value })}>
            <option value="">Automatic</option>
            {local.map((sh) => <option key={sh.id} value={sh.id}>{sh.name}</option>)}
          </select>
        </Row>
        <Row label="Reopen tabs on launch" desc="Brings back your spaces, tabs, splits and folders"><Toggle k="restoreSession" label="Reopen tabs" /></Row>
        <Row label="Confirm before quitting" desc="Only when agents are still working"><Toggle k="confirmCloseWorking" label="Confirm quit" /></Row>
      </Group>
      <Group title="Updates">
        <Row
          label={update ? `Version ${update.version} is available` : `Termium ${version}`}
          desc={update ? `You're on ${version}. Installing closes Termium and opens it again.` : "Checks for updates in the background and asks before installing"}
        >
          {update
            ? <Button size="sm" variant="primary" onClick={() => setUi({ settings: false, updateOpen: true })}>See update</Button>
            : <Button size="sm" onClick={() => void import("@/lib/updates").then((u) => u.checkForUpdatesNow())}>Check now</Button>}
        </Row>
        <Row label="What's new" desc="Everything that changed, version by version">
          <Button size="sm" onClick={() => setUi({ whatsNew: true })}>Open</Button>
        </Row>
      </Group>
      <Group title="Privacy" footer="Turning it off also takes this PC out of the count.">
        <Row label="Count this PC" desc="Once a day, sends a random number made on this PC, so we know how many people use Termium. Nothing about you, your files or your agents."><Toggle k="countMe" label="Count this PC" /></Row>
      </Group>
    </>
  );
}

export function Appearance() {
  const s = useStore((st) => st.settings);
  const u = A.updateSettings;
  const current = THEMES.find((t) => t.id === s.theme);
  const [group, setGroup] = useState<"dark" | "light">(current?.light ? "light" : "dark");
  return (
    <>
      <Header title="Appearance" desc="Theme, type and layout. The whole window takes on the tint of a dark theme." />
      <Group
        title="Theme" bare
        desc={current ? `${current.name}${current.by ? ` by ${current.by}` : ""}` : undefined}
        action={<Segmented value={group} onChange={setGroup} options={[{ value: "dark", label: "Dark" }, { value: "light", label: "Light" }]} />}
      >
        <div className="theme-grid">
          {THEMES.filter((t) => !!t.light === (group === "light")).map((t) => (
            <ThemeCard key={t.id} theme={t} active={s.theme === t.id} onPick={() => u({ theme: t.id })} />
          ))}
        </div>
      </Group>
      <Group title="Text">
        <Row label="Font family" desc="JetBrains Mono comes with Termium. Any installed monospace font works.">
          <input className="input w-md" value={s.fontFamily} spellCheck={false} onChange={(e) => u({ fontFamily: e.target.value })} />
        </Row>
        <Row label="Font size" desc="Ctrl+= and Ctrl+- change it from anywhere"><NumberField k="fontSize" min={8} max={32} step={0.5} unit="px" /></Row>
        <Row label="Line height"><NumberField k="lineHeight" min={1} max={2} step={0.05} /></Row>
      </Group>
      <Group title="Cursor">
        <Row label="Style">
          <Segmented value={s.cursorStyle} onChange={(v) => u({ cursorStyle: v })} options={[{ value: "bar", label: "Bar" }, { value: "block", label: "Block" }, { value: "underline", label: "Underline" }]} />
        </Row>
        <Row label="Blink" desc="Only while Termium is the active window"><Toggle k="cursorBlink" label="Blinking cursor" /></Row>
      </Group>
      <Group title="Layout">
        <Row label="Dim inactive panes" desc="Makes the focused split stand out"><Toggle k="dimInactive" label="Dim inactive panes" /></Row>
        <Row label="Status bar" desc="Branch, plan usage and agent counts along the bottom"><Toggle k="showStatusBar" label="Status bar" /></Row>
        <Row label="Sidebar width"><NumberField k="sidebarWidth" min={200} max={400} step={4} unit="px" /></Row>
      </Group>
    </>
  );
}

export function TerminalSettings() {
  const editor = useStore((s) => s.settings.editor);
  const detected = useStore((s) => s.profiles.editor);
  return (
    <>
      <Header title="Terminal" desc="Rendering, selection and links." />
      <Group title="Rendering">
        <Row label="Scrollback" desc="Lines kept for each pane. More lines use more memory."><NumberField k="scrollback" min={1000} max={200000} step={1000} /></Row>
        <Row label="GPU acceleration" desc="Turn off only if text looks wrong"><Toggle k="webgl" label="GPU acceleration" /></Row>
      </Group>
      <Group title="Mouse">
        <Row label="Copy on select" desc="Selecting text copies it"><Toggle k="copyOnSelect" label="Copy on select" /></Row>
        <Row label="Right-click pastes" desc="Otherwise right-click opens a menu"><Toggle k="rightClickPaste" label="Right-click pastes" /></Row>
      </Group>
      <Group title="Links">
        <Row label="Editor" desc={<>Opens when you Ctrl+Click a file name. Found: {detected?.split("\\").pop()?.replace(/\.(cmd|exe)$/i, "") ?? "none"}</>}>
          <input className="input w-md" placeholder="Automatic" spellCheck={false} value={editor} onChange={(e) => A.updateSettings({ editor: e.target.value })} />
        </Row>
      </Group>
    </>
  );
}

export function Notifications() {
  const sound = useStore((s) => s.settings.notifySound);
  const volume = useStore((s) => s.settings.notifyVolume);
  return (
    <>
      <Header title="Notifications" desc="Hear when an agent needs you or finishes. Never for the agent you're looking at." />
      <Group title="Windows">
        <Row label="Desktop notifications" desc="When an agent needs input or finishes"><Toggle k="notifications" label="Desktop notifications" /></Row>
      </Group>
      <Group title="Sound" footer="Plays even while Termium is minimised or behind other windows.">
        <Row label="Play a sound" desc="Two rising notes when an agent needs you, a soft chord when it finishes"><Toggle k="notifySound" label="Play a sound" /></Row>
        <Row label="Volume">
          <input
            className="range"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            disabled={!sound}
            aria-label="Sound volume"
            onChange={(e) => A.updateSettings({ notifyVolume: Number(e.target.value) })}
            onPointerUp={() => playChime("done", volume, true)}
          />
          <span className="num muted" style={{ width: 34, textAlign: "right" }}>{Math.round(volume * 100)}%</span>
        </Row>
        <Row label="Try them">
          <Button size="sm" icon={<Volume2 size={13} />} disabled={!sound} onClick={() => playChime("needs", volume, true)}>Needs you</Button>
          <Button size="sm" icon={<Volume2 size={13} />} disabled={!sound} onClick={() => playChime("done", volume, true)}>Finished</Button>
        </Row>
      </Group>
    </>
  );
}
