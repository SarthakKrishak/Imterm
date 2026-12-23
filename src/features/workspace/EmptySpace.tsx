import { Download, GitBranch, Plus } from "lucide-react";
import { useStore, activeSpace, get, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { agentInfo, POPULAR_AGENTS } from "@/lib/agents";
import { shortPath } from "@/lib/util";
import { AgentGlyph, ShellGlyph } from "@/ui/icons";
import { Kbd } from "@/ui/primitives";
import type { ReactNode } from "react";

function Tile({ icon, name, sub, quiet, onClick }: { icon: ReactNode; name: string; sub?: string; quiet?: boolean; onClick: () => void }) {
  return (
    <button className={`start-tile ${quiet ? "quiet" : ""}`} onClick={onClick}>
      {icon}
      <span className="st-text">
        <span className="st-name">{name}</span>
        {sub && <span className="st-sub">{sub}</span>}
      </span>
    </button>
  );
}

const settings = (section: string) => setUi({ settings: true, settingsSection: section });

/** Start screen for a space with no open tabs: an agent, a shell or another machine. */
export function EmptySpace() {
  const space = useStore((s) => activeSpace(s));
  const all = useStore((s) => s.profiles.shells);
  const agents = useStore((s) => s.profiles.agents);
  const git = useStore((s) => s.git[s.activeSpaceId]);
  if (!space) return null;
  const installed = agents.filter((a) => a.installed);
  // Nothing installed yet: the best known ones, ready to install.
  const shown = installed.length ? installed : agents.filter((a) => POPULAR_AGENTS.includes(a.id));
  const shells = all.filter((x) => x.kind !== "ssh");
  const hosts = all.filter((x) => x.kind === "ssh");
  const open = (profileId: string) => A.openPane({ spaceId: space.id, profileId });

  return (
    <div className="empty">
      <div className="empty-inner">
        <h1>{space.name}</h1>
        <div className="empty-meta">
          <span className="mono">{shortPath(space.path, get().home)}</span>
          {git?.branch && <span className="em-branch"><GitBranch size={12} />{git.branch}</span>}
        </div>

        <section className="empty-set">
          <div className="empty-set-head"><span>{installed.length ? "Start an agent" : "Install an agent"}</span><Kbd keys="Ctrl+Shift+Space" /></div>
          <div className="empty-grid">
            {shown.map((a) => (
              <Tile key={a.id} icon={<AgentGlyph id={a.id} size={20} />} name={a.name} sub={agentInfo(a.id)?.by ?? a.command} onClick={() => A.launchAgent(a.id, { spaceId: space.id })} />
            ))}
            <Tile quiet icon={<Download size={17} />} name="More agents" onClick={() => settings("agents")} />
          </div>
        </section>

        <section className="empty-set">
          <div className="empty-set-head"><span>Open a terminal</span><Kbd keys="Ctrl+Shift+T" /></div>
          <div className="empty-grid">
            {shells.map((sh) => <Tile key={sh.id} icon={<ShellGlyph kind={sh.kind} name={sh.name} size={20} />} name={sh.name} onClick={() => open(sh.id)} />)}
          </div>
        </section>

        <section className="empty-set">
          <div className="empty-set-head"><span>Connect with SSH</span></div>
          <div className="empty-grid">
            {hosts.map((h) => <Tile key={h.id} icon={<ShellGlyph kind="ssh" size={20} />} name={h.name} sub={h.program !== h.name ? h.program : undefined} onClick={() => open(h.id)} />)}
            <Tile quiet icon={<Plus size={17} />} name="Add a host" onClick={() => settings("remote")} />
          </div>
        </section>

        <div className="empty-hints">
          <span><Kbd keys="Ctrl+Shift+P" /> Commands</span>
          <span><Kbd keys="Ctrl+Shift+O" /> Open another folder</span>
          <span><Kbd keys="Ctrl+Shift+J" /> Next agent that needs you</span>
        </div>
      </div>
    </div>
  );
}
