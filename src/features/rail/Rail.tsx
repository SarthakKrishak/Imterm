import type { ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { Bell, ClipboardList, FileCode2, GitCompareArrows, Keyboard, Layers, LayoutGrid, MessageSquareText, Settings as SettingsIcon, Smartphone, Sparkles } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import { useSkills } from "@/lib/skills";

// The icon rail at the window's left edge: the spaces list (the sidebar) and Termium's tools,
// with settings at the bottom. Hovering it opens it over the sidebar with each tool's name and
// shortcut; it floats above the layout, so nothing beside it moves.

function RailButton({ label, keys, active, onClick, children, badge, tone }: {
  label: string; keys?: string; active?: boolean; onClick: () => void; children: ReactNode; badge?: number; tone?: "attention";
}) {
  const count = badge ? (badge > 99 ? "99+" : String(badge)) : "";
  return (
    <button className={`rail-btn ${active ? "active" : ""}`} aria-pressed={active} aria-label={label} aria-keyshortcuts={keys} onClick={onClick}>
      <span className="rail-ico">
        {children}
        {count && <span className={`rail-badge ${tone ?? ""}`}>{count}</span>}
      </span>
      <span className="rail-label">{label}</span>
      {count ? <span className={`rail-count ${tone ?? ""}`}>{count}</span> : keys && <span className="rail-keys">{keys}</span>}
    </button>
  );
}

export function Rail() {
  const ui = useStore(useShallow((s) => ({
    sidebar: s.ui.sidebar, overview: s.ui.overview, inbox: s.ui.inbox, changes: s.ui.changes, code: s.ui.code, clipboard: s.ui.clipboard, composer: s.ui.composer, skills: s.ui.skills,
  })));
  const needs = useStore((s) => { let n = 0; for (const id in s.panes) if (s.panes[id].state === "needs_you") n++; return n; });
  const changed = useStore((s) => s.git[s.activeSpaceId]?.changed ?? 0);
  const newSkills = useSkills((s) => s.fresh.length);
  const remoteOn = useStore((s) => !!s.remote?.running);
  const phones = useStore((s) => s.remote?.phones.length ?? 0);
  // The side panels share one slot: opening one closes the others.
  const panel = (k: "changes" | "inbox" | "clipboard" | "code") => setUi({ changes: false, inbox: false, clipboard: false, code: false, [k]: !ui[k] });

  return (
    <nav className="rail" aria-label="Tools">
      <div className="rail-panel">
        <RailButton label="Spaces" keys="Ctrl+Shift+B" active={ui.sidebar} onClick={() => setUi({ sidebar: !ui.sidebar })}>
          <Layers size={17} />
        </RailButton>
        <RailButton label="Overview" keys="Ctrl+Shift+M" active={ui.overview} onClick={() => setUi({ overview: !ui.overview, skills: false })}>
          <LayoutGrid size={17} />
        </RailButton>
        <RailButton label="Inbox" keys="Ctrl+Shift+A" active={ui.inbox} onClick={() => panel("inbox")} badge={needs} tone="attention">
          <Bell size={17} />
        </RailButton>
        <RailButton label="Changes" keys="Ctrl+Shift+G" active={ui.changes} onClick={() => panel("changes")} badge={changed}>
          <GitCompareArrows size={17} />
        </RailButton>
        <RailButton label="Code" keys="Ctrl+Shift+I" active={ui.code} onClick={() => panel("code")}>
          <FileCode2 size={17} />
        </RailButton>
        <RailButton label="Clipboard" keys="Ctrl+Shift+Y" active={ui.clipboard} onClick={() => panel("clipboard")}>
          <ClipboardList size={17} />
        </RailButton>
        <RailButton label="Composer" keys="Ctrl+Shift+Enter" active={ui.composer} onClick={() => setUi({ composer: !ui.composer })}>
          <MessageSquareText size={17} />
        </RailButton>
        <RailButton label={newSkills ? `Skills · ${newSkills} new` : "Skills"} keys="Ctrl+Shift+L" active={ui.skills} onClick={() => setUi({ skills: !ui.skills, overview: false })} badge={newSkills}>
          <Sparkles size={17} />
        </RailButton>
        <span className="rail-fill" />
        {/* While phones may connect, this stays visible, with a count of connected phones. */}
        {remoteOn && (
          <RailButton label={phones ? `Remote · ${phones} phone${phones > 1 ? "s" : ""}` : "Remote · on"} active onClick={() => setUi({ settings: true, settingsSection: "remote" })} badge={phones}>
            <Smartphone size={17} />
          </RailButton>
        )}
        <RailButton label="Keyboard shortcuts" onClick={() => setUi({ settings: true, settingsSection: "shortcuts" })}>
          <Keyboard size={17} />
        </RailButton>
        <RailButton label="Settings" keys="Ctrl+," onClick={() => setUi({ settings: true })}>
          <SettingsIcon size={17} />
        </RailButton>
      </div>
    </nav>
  );
}
