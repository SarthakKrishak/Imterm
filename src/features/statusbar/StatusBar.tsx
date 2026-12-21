import { useShallow } from "zustand/react/shallow";
import { Gauge, GitBranch } from "lucide-react";
import { useStore, setUi, activeSpace } from "@/state/store";
import * as A from "@/state/actions";
import { ShellGlyph } from "@/ui/icons";
import { Status } from "@/ui/primitives";
import { UpdatePill } from "@/features/updates/UpdatePill";
import { PlanMeter } from "./PlanMeter";
import { PreviewButton } from "./PreviewButton";

export function StatusBar() {
  const show = useStore((s) => s.settings.showStatusBar);
  const space = useStore((s) => activeSpace(s));
  const git = useStore((s) => s.git[s.activeSpaceId]);
  const shell = useStore((s) => {
    const p = s.focusedPaneId ? s.panes[s.focusedPaneId] : undefined;
    return p ? s.profiles.shells.find((x) => x.id === p.profileId) : undefined;
  });
  const counts = useStore(useShallow((s) => {
    let agents = 0, working = 0, needs = 0;
    for (const id in s.panes) {
      const p = s.panes[id];
      if (!p.agentId) continue;
      agents++;
      if (p.state === "working") working++;
      if (p.state === "needs_you") needs++;
    }
    return { agents, working, needs };
  }));
  const fontSize = useStore((s) => s.settings.fontSize);
  const usageOpen = useStore((s) => s.ui.usage);
  if (!show) return null;
  return (
    <footer className="statusbar">
      {space && <span className="sbi">{space.name}</span>}
      {git?.branch && (
        <button className="sbi" onClick={() => setUi({ changes: true, inbox: false, clipboard: false })}>
          <GitBranch size={12} /> {git.branch}{git.changed ? <span className="sbi-dim">· {git.changed} changed</span> : null}
        </button>
      )}
      <PlanMeter />
      <span className="sb-fill" />
      {counts.needs > 0 && (
        <button className="sbi attention" onClick={() => A.jumpToNeedsYou()}>
          <Status state="needs_you" size={6} /> {counts.needs} need{counts.needs === 1 ? "s" : ""} input
        </button>
      )}
      {counts.working > 0 && <span className="sbi"><Status state="working" size={6} /> {counts.working} working</span>}
      {counts.agents > 0 && counts.working === 0 && counts.needs === 0 && <span className="sbi sbi-dim">{counts.agents} agent{counts.agents > 1 ? "s" : ""} idle</span>}
      {shell && <span className="sbi sbi-dim"><ShellGlyph kind={shell.kind} name={shell.name} size={12} />{shell.name}</span>}
      <span className="sbi sbi-dim num">{fontSize}px</span>
      <span className="sbi sbi-dim">UTF-8</span>
      <PreviewButton />
      <UpdatePill />
      <button className={`sbi sbi-usage ${usageOpen ? "on" : ""}`} onClick={() => setUi({ usage: !usageOpen })}>
        <Gauge size={13} /> Usage
      </button>
    </footer>
  );
}
