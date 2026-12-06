// General, Appearance, Terminal and Notifications: plain preference pages.
import { useStore } from "@/state/store";
import * as A from "@/state/actions";
import { THEMES } from "@/lib/themes";
import { Volume2 } from "lucide-react";
import { playChime } from "@/lib/sound";
import { Button, Segmented } from "@/ui/primitives";
import { Group, Header, NumberField, Row, Toggle } from "../controls";
import { ThemeCard } from "../ThemePreview";

export function General() {
  const defaultProfile = useStore((s) => s.settings.defaultProfile);
  const shells = useStore((s) => s.profiles.shells);
  return (
    <>
      <Header title="General" desc="Startup and window behaviour." />
      <Group>
        <Row label="Default shell" desc="Used for new tabs and splits">
          <select className="select" value={defaultProfile} onChange={(e) => A.updateSettings({ defaultProfile: e.target.value })}>
            <option value="">Automatic</option>
            {shells.map((sh) => <option key={sh.id} value={sh.id}>{sh.name}</option>)}
          </select>
        </Row>
        <Row label="Reopen tabs on launch" desc="Restores spaces, tabs, splits and folders"><Toggle k="restoreSession" label="Reopen tabs" /></Row>
        <Row label="Confirm before quitting" desc="When agents are still working"><Toggle k="confirmCloseWorking" label="Confirm quit" /></Row>
      </Group>
    </>
  );
}

export function Appearance() {
  const s = useStore((st) => st.settings);
  const u = A.updateSettings;
  return (
    <>
      <Header title="Appearance" desc="Theme, typography and layout. The whole app takes on each dark theme's tint." />
      {(["Dark", "Light"] as const).map((group) => (
        <Group key={group} title={`${group} themes`} footer={group === "Light" ? "Community themes are credited to their authors." : undefined}>
          <div className="theme-grid">
            {THEMES.filter((t) => !!t.light === (group === "Light")).map((t) => (
              <ThemeCard key={t.id} theme={t} active={s.theme === t.id} onPick={() => u({ theme: t.id })} showBy />
            ))}
          </div>
        </Group>
      ))}
      <Group title="Terminal text">
        <Row label="Font family" desc="JetBrains Mono ships with Termium. Any installed monospace font works.">
          <input className="input w-lg" value={s.fontFamily} spellCheck={false} onChange={(e) => u({ fontFamily: e.target.value })} />
        </Row>
        <Row label="Font size" desc="Ctrl+= and Ctrl+- change it from anywhere; Ctrl+0 resets"><NumberField k="fontSize" min={8} max={32} step={0.5} /></Row>
        <Row label="Line height"><NumberField k="lineHeight" min={1} max={2} step={0.05} /></Row>
        <Row label="Cursor style">
          <Segmented value={s.cursorStyle} onChange={(v) => u({ cursorStyle: v })} options={[{ value: "bar", label: "Bar" }, { value: "block", label: "Block" }, { value: "underline", label: "Underline" }]} />
        </Row>
        <Row label="Blinking cursor"><Toggle k="cursorBlink" label="Blinking cursor" /></Row>
      </Group>
      <Group title="Layout">
        <Row label="Dim inactive panes" desc="Makes the focused split stand out"><Toggle k="dimInactive" label="Dim inactive panes" /></Row>
        <Row label="Status bar"><Toggle k="showStatusBar" label="Status bar" /></Row>
        <Row label="Sidebar width" desc="In pixels"><NumberField k="sidebarWidth" min={200} max={400} step={4} /></Row>
      </Group>
    </>
  );
}

export function TerminalSettings() {
  const editor = useStore((s) => s.settings.editor);
  const detected = useStore((s) => s.profiles.editor);
  return (
    <>
      <Header title="Terminal" desc="Rendering, clipboard and links." />
      <Group>
        <Row label="Scrollback" desc="Lines kept per pane"><NumberField k="scrollback" min={1000} max={200000} step={1000} /></Row>
        <Row label="GPU acceleration" desc="WebGL rendering. Turn off only if you see glitches."><Toggle k="webgl" label="GPU acceleration" /></Row>
      </Group>
      <Group title="Clipboard">
        <Row label="Copy on select"><Toggle k="copyOnSelect" label="Copy on select" /></Row>
        <Row label="Right-click pastes" desc="Otherwise right-click opens the context menu"><Toggle k="rightClickPaste" label="Right-click pastes" /></Row>
      </Group>
      <Group title="Links">
        <Row label="Editor" desc={<>Ctrl+Click on <span className="mono">file:line</span> opens it here. Detected: <span className="mono">{detected?.split("\\").pop() ?? "none"}</span></>}>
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
      <Header title="Notifications" desc="Get told when an agent needs you or finishes, and only then." />
      <Group footer="Nothing fires for the agent you're already looking at.">
        <Row label="Desktop notifications" desc="A Windows notification when an agent needs input or finishes"><Toggle k="notifications" label="Desktop notifications" /></Row>
      </Group>
      <Group title="Sound" footer="Plays even while Termium is minimized or behind other windows, so you can step away and still hear when work is done.">
        <Row label="Play a sound" desc="A rising two-note chime when an agent needs you, a soft chord when it finishes"><Toggle k="notifySound" label="Play a sound" /></Row>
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
        <Row label="Preview">
          <Button size="sm" icon={<Volume2 size={13} />} disabled={!sound} onClick={() => playChime("needs", volume, true)}>Needs you</Button>
          <Button size="sm" icon={<Volume2 size={13} />} disabled={!sound} onClick={() => playChime("done", volume, true)}>Finished</Button>
        </Row>
      </Group>
    </>
  );
}
