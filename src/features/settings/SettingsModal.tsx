import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Bell, Bot, ClipboardList, Cpu, Info, Keyboard, Palette, Plug, Search, Server, SlidersHorizontal, SquareTerminal, X } from "lucide-react";
import { RemoteSettings } from "./sections/Remote";
import { useStore, setUi } from "@/state/store";
import { Appearance, General, Notifications, TerminalSettings } from "./sections/Basics";
import { AgentsSettings, Models } from "./sections/Agents";
import { About, ClipboardSettings, Integrations, Shortcuts } from "./sections/System";

type Section = "general" | "appearance" | "terminal" | "agents" | "models" | "notifications" | "clipboard" | "integrations" | "remote" | "shortcuts" | "about";

const NAV: { group: string; items: { id: Section; label: string; icon: ReactNode; page: () => ReactNode }[] }[] = [
  { group: "Workspace", items: [
    { id: "general", label: "General", icon: <SlidersHorizontal size={15} />, page: General },
    { id: "appearance", label: "Appearance", icon: <Palette size={15} />, page: Appearance },
    { id: "terminal", label: "Terminal", icon: <SquareTerminal size={15} />, page: TerminalSettings },
    { id: "clipboard", label: "Clipboard", icon: <ClipboardList size={15} />, page: ClipboardSettings },
  ] },
  { group: "Agents", items: [
    { id: "agents", label: "Agents", icon: <Bot size={15} />, page: AgentsSettings },
    { id: "models", label: "Models", icon: <Cpu size={15} />, page: Models },
    { id: "notifications", label: "Notifications", icon: <Bell size={15} />, page: Notifications },
  ] },
  { group: "Connections", items: [
    { id: "remote", label: "SSH and remote", icon: <Server size={15} />, page: RemoteSettings },
    { id: "integrations", label: "Windows", icon: <Plug size={15} />, page: Integrations },
  ] },
  { group: "Help", items: [
    { id: "shortcuts", label: "Keyboard shortcuts", icon: <Keyboard size={15} />, page: Shortcuts },
    { id: "about", label: "About", icon: <Info size={15} />, page: About },
  ] },
];
const PAGES = NAV.flatMap((g) => g.items);

/** Every setting by name, with other words people look for, so search can find it. */
const INDEX: [Section, string, string?][] = [
  ["general", "Default shell", "powershell git bash wsl cmd new tab"],
  ["general", "Reopen tabs on launch", "restore session startup"],
  ["general", "Confirm before quitting", "close exit working"],
  ["general", "Updates", "version upgrade what's new release notes"],
  ["general", "Count this PC", "privacy telemetry analytics statistics usage users"],
  ["appearance", "Theme", "colour color dark light"],
  ["appearance", "Font family", "typeface jetbrains mono"],
  ["appearance", "Font size", "zoom text bigger smaller"],
  ["appearance", "Line height", "spacing"],
  ["appearance", "Cursor style", "bar block underline blink"],
  ["appearance", "Dim inactive panes", "focus split"],
  ["appearance", "Status bar", "bottom hide"],
  ["appearance", "Sidebar width", "layout"],
  ["terminal", "Scrollback", "history lines buffer"],
  ["terminal", "GPU acceleration", "webgl performance rendering"],
  ["terminal", "Copy on select", "clipboard selection"],
  ["terminal", "Right-click pastes", "mouse paste"],
  ["terminal", "Editor", "vs code open file link"],
  ["clipboard", "Clipboard history", "copy paste"],
  ["clipboard", "Items to keep", "limit"],
  ["clipboard", "Clear clipboard history", "delete privacy"],
  ["agents", "Install an agent", "claude codex gemini muse grok deepseek goose add cli"],
  ["agents", "Continue Codex after a usage limit", "rate limit resume"],
  ["agents", "Shift+Enter inserts a new line", "newline prompt"],
  ["agents", "Resume conversations on relaunch", "continue session"],
  ["agents", "Checkpoint before an agent starts", "git snapshot undo"],
  ["agents", "Add a custom agent", "own command script"],
  ["models", "OpenRouter key", "api provider"],
  ["models", "Default model", "openrouter"],
  ["models", "Local models", "ollama offline"],
  ["notifications", "Desktop notifications", "alert toast windows"],
  ["notifications", "Sound and volume", "chime mute"],
  ["remote", "SSH hosts", "server connect machine remote key port forward"],
  ["remote", "Phone access", "mobile remote control"],
  ["integrations", "Open in Termium in Explorer", "right-click context menu folder"],
  ["integrations", "Command line", "termium.exe --open script"],
  ["integrations", "Agent status protocol", "osc escape"],
  ["shortcuts", "Keyboard shortcuts", "keys hotkeys bindings"],
  ["about", "Run diagnostics", "check setup troubleshoot"],
  ["about", "Send feedback", "bug report idea"],
  ["about", "Restore default settings", "reset"],
];

export function SettingsModal() {
  const open = useStore((s) => s.ui.settings);
  const initial = useStore((s) => s.ui.settingsSection);
  if (!open) return null;
  // Opened again for another page (a link elsewhere in the app): start there.
  return <SettingsInner key={initial ?? ""} initial={(initial as Section) ?? "general"} />;
}

function SettingsInner({ initial }: { initial: Section }) {
  const [sec, setSec] = useState<Section>(initial);
  const [q, setQ] = useState("");
  const main = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.focus(); }, []);
  useEffect(() => { main.current?.scrollTo(0, 0); }, [sec]);
  const close = () => setUi({ settings: false, settingsSection: undefined });
  const Page = PAGES.find((x) => x.id === sec)?.page ?? General;
  const found = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return null;
    return INDEX.filter(([id, name, also]) => {
      const text = `${name} ${also ?? ""} ${PAGES.find((p) => p.id === id)!.label}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [q]);
  const go = (id: Section) => { setSec(id); setQ(""); };

  return (
    <div className="settings" ref={root} tabIndex={-1} role="dialog" aria-label="Settings">
      <nav className="settings-nav" aria-label="Settings pages">
        <button className="settings-back" onClick={close} data-tip="Back to your terminals|Esc"><ArrowLeft size={15} /> Settings</button>
        <div className="field-search settings-search">
          <Search size={14} />
          <input
            value={q} placeholder="Search settings" spellCheck={false} aria-label="Search settings"
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && found?.[0]) go(found[0][0]);
              if (e.key === "Escape" && q) { e.stopPropagation(); setQ(""); }
            }}
          />
          {q && <button className="ibtn ibtn-xs" aria-label="Clear" onClick={() => setQ("")}><X size={13} /></button>}
        </div>
        {NAV.map((g) => (
          <div className="settings-nav-set" key={g.group}>
            <div className="settings-nav-group">{g.group}</div>
            {g.items.map((x) => (
              <button key={x.id} className={`nav-row ${sec === x.id && !found ? "active" : ""}`} aria-current={sec === x.id ? "page" : undefined} onClick={() => go(x.id)}>
                {x.icon}
                <span className="nav-label">{x.label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="settings-main" ref={main}>
        <div className="settings-content" key={found ? "search" : sec}>
          {found ? (
            <>
              <div className="set-header"><h2>Search</h2><p>{found.length ? `${found.length} setting${found.length === 1 ? "" : "s"} for “${q.trim()}”` : `Nothing matches “${q.trim()}”. Try another word.`}</p></div>
              {found.length > 0 && (
                <div className="set-card">
                  {found.map(([id, name]) => (
                    <button key={id + name} className="set-row set-hit" onClick={() => go(id)}>
                      <span className="set-text"><span className="set-label">{name}</span></span>
                      <span className="set-hit-page">{PAGES.find((p) => p.id === id)!.label}</span>
                    </button>
                  ))}
                </div>
              )}
            </>
          ) : <Page />}
        </div>
      </div>
    </div>
  );
}
