import { useState } from "react";
import { ArrowRight, ChevronDown, FolderOpen, GitBranch } from "lucide-react";
import { useStore, activeSpace, get } from "@/state/store";
import * as A from "@/state/actions";
import { shortPath } from "@/lib/util";
import { AgentGlyph, ShellGlyph, SpaceDot } from "@/ui/icons";
import { Kbd } from "@/ui/primitives";
import { Underline } from "@/ui/sketch";
import { DotField } from "@/ui/DotField";

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** Start screen for a space with no open tabs: pick an agent or a shell. */
export function EmptySpace() {
  const space = useStore((s) => activeSpace(s));
  const shells = useStore((s) => s.profiles.shells);
  const agents = useStore((s) => s.profiles.agents);
  const git = useStore((s) => s.git[s.activeSpaceId]);
  const [showAll, setShowAll] = useState(false);
  if (!space) return null;
  const installed = agents.filter((a) => a.installed);
  const missing = agents.filter((a) => !a.installed);
  const list = showAll || !installed.length ? [...installed, ...missing] : installed;

  return (
    <div className="empty">
      {/* Dots gather at the edges; the middle, where the lists are, stays clear. */}
      <DotField seed={hash(space.id)} clear={[0.5, 0.4, 0.42, 0.5]} />
      <div className="empty-scroll">
      <div className="empty-inner">
        <div className="empty-eyebrow"><SpaceDot color={space.color} /> Space</div>
        <h1><Underline seed={11}>{space.name}</Underline></h1>
        <div className="empty-meta">
          <span className="mono">{shortPath(space.path, get().home)}</span>
          {git?.branch && <span className="em-branch"><GitBranch size={12} />{git.branch}</span>}
        </div>

        <div className="empty-cols">
          <div>
            <div className="empty-col-title"><span>Agents</span><Kbd keys="Ctrl+Shift+Space" /></div>
            {list.map((a) => (
              <button key={a.id} className={`launch-row ${a.installed ? "" : "muted-row"}`} onClick={() => A.launchAgent(a.id, { spaceId: space.id })}>
                <AgentGlyph id={a.id} size={18} />
                <span className="lr-main">
                  <span className="lr-title">{a.name}</span>
                  <span className="lr-sub">{a.installed ? a.command : "Not installed"}</span>
                </span>
                <span className="lr-go">{a.installed ? "Start" : "Set up"} <ArrowRight size={13} /></span>
              </button>
            ))}
            {!showAll && installed.length > 0 && missing.length > 0 && (
              <button className="launch-row muted-row" onClick={() => setShowAll(true)}>
                <ChevronDown size={18} className="muted" />
                <span className="lr-main"><span className="lr-title">{missing.length} more you can install</span></span>
              </button>
            )}
          </div>
          <div>
            <div className="empty-col-title"><span>Shells</span><Kbd keys="Ctrl+Shift+T" /></div>
            {shells.map((sh) => (
              <button key={sh.id} className="launch-row" onClick={() => A.openPane({ spaceId: space.id, profileId: sh.id })}>
                <ShellGlyph kind={sh.kind} name={sh.name} size={18} />
                <span className="lr-main">
                  <span className="lr-title">{sh.name}</span>
                  <span className="lr-sub">{sh.program.split("\\").pop()}</span>
                </span>
                <span className="lr-go">Open <ArrowRight size={13} /></span>
              </button>
            ))}
            <button className="launch-row" onClick={() => A.addSpaceFromDialog()}>
              <FolderOpen size={18} className="muted" />
              <span className="lr-main">
                <span className="lr-title">Open another folder</span>
                <span className="lr-sub">Adds it as a space</span>
              </span>
              <span className="lr-go">Browse <ArrowRight size={13} /></span>
            </button>
          </div>
        </div>

        <div className="empty-hints">
          <span><Kbd keys="Ctrl+Shift+P" /> Command palette</span>
          <span><Kbd keys="Ctrl+Shift+J" /> Next agent that needs you</span>
          <span><Kbd keys="Ctrl+Shift+M" /> Overview</span>
        </div>
      </div>
      </div>
    </div>
  );
}
