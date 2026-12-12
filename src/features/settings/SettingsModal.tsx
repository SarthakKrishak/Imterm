import { Fragment, useState, type ReactNode } from "react";
import { Bell, Bot, ClipboardList, Cpu, Info, Keyboard, Monitor, Palette, Plug, Smartphone, SquareTerminal, X } from "lucide-react";
import { RemoteSettings } from "./sections/Remote";
import { useStore, setUi } from "@/state/store";
import { IconButton } from "@/ui/primitives";
import { Appearance, General, Notifications, TerminalSettings } from "./sections/Basics";
import { AgentsSettings, Models } from "./sections/Agents";
import { About, ClipboardSettings, Integrations, Shortcuts } from "./sections/System";

type Section = "general" | "appearance" | "terminal" | "agents" | "models" | "notifications" | "clipboard" | "integrations" | "remote" | "shortcuts" | "about";

const NAV: { group: string; items: { id: Section; label: string; icon: ReactNode; page: () => ReactNode }[] }[] = [
  { group: "App", items: [
    { id: "general", label: "General", icon: <Monitor size={16} />, page: General },
    { id: "appearance", label: "Appearance", icon: <Palette size={16} />, page: Appearance },
    { id: "terminal", label: "Terminal", icon: <SquareTerminal size={16} />, page: TerminalSettings },
  ] },
  { group: "Agents", items: [
    { id: "agents", label: "Agents", icon: <Bot size={16} />, page: AgentsSettings },
    { id: "models", label: "Models", icon: <Cpu size={16} />, page: Models },
    { id: "notifications", label: "Notifications", icon: <Bell size={16} />, page: Notifications },
  ] },
  { group: "Tools", items: [
    { id: "clipboard", label: "Clipboard", icon: <ClipboardList size={16} />, page: ClipboardSettings },
    { id: "integrations", label: "Integrations", icon: <Plug size={16} />, page: Integrations },
    { id: "remote", label: "Remote", icon: <Smartphone size={16} />, page: RemoteSettings },
  ] },
  { group: "Help", items: [
    { id: "shortcuts", label: "Keyboard shortcuts", icon: <Keyboard size={16} />, page: Shortcuts },
    { id: "about", label: "About", icon: <Info size={16} />, page: About },
  ] },
];

export function SettingsModal() {
  const open = useStore((s) => s.ui.settings);
  const initial = useStore((s) => s.ui.settingsSection);
  if (!open) return null;
  return <SettingsInner initial={(initial as Section) ?? "general"} />;
}

function SettingsInner({ initial }: { initial: Section }) {
  const [sec, setSec] = useState<Section>(initial);
  const close = () => setUi({ settings: false, settingsSection: undefined });
  const Page = NAV.flatMap((g) => g.items).find((x) => x.id === sec)?.page ?? General;
  return (
    <>
      <div className="scrim dim" onMouseDown={close} />
      <div className="settings" role="dialog" aria-label="Settings" onKeyDown={(e) => e.key === "Escape" && close()}>
        <nav className="settings-nav">
          <div className="settings-nav-title">Settings</div>
          {NAV.map((g) => (
            <Fragment key={g.group}>
              <div className="settings-nav-group">{g.group}</div>
              {g.items.map((x) => (
                <button key={x.id} className={`nav-row ${sec === x.id ? "active" : ""}`} onClick={() => setSec(x.id)}>
                  {x.icon}
                  <span className="nav-label">{x.label}</span>
                </button>
              ))}
            </Fragment>
          ))}
        </nav>
        <div className="settings-main">
          <IconButton className="settings-close" tip="Close|Esc" onClick={close}><X size={17} /></IconButton>
          <div className="settings-content" key={sec}><Page /></div>
        </div>
      </div>
    </>
  );
}
