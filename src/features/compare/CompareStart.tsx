import { useEffect, useRef, useState } from "react";
import { GitCompareArrows } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useStore, setUi } from "@/state/store";
import { MAX_COMPARE, startCompare } from "@/lib/compare";
import { AgentGlyph } from "@/ui/icons";
import { Button } from "@/ui/primitives";

/** "Compare agents": one prompt, two to five agents, each in its own worktree. */
export function CompareStart() {
  const spaceId = useStore((s) => s.ui.compareStart);
  if (!spaceId) return null;
  return <CompareStartInner spaceId={spaceId} />;
}

function CompareStartInner({ spaceId }: { spaceId: string }) {
  const space = useStore((s) => s.spaces.find((x) => x.id === spaceId));
  const branch = useStore((s) => s.git[spaceId]?.branch);
  const agents = useStore(useShallow((s) => s.profiles.agents.filter((a) => a.installed)));
  const [prompt, setPrompt] = useState("");
  const [picked, setPicked] = useState<string[]>(() => agents.slice(0, 2).map((a) => a.id));
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => ref.current?.focus(), []);

  const close = () => setUi({ compareStart: null });
  const toggle = (id: string) =>
    setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX_COMPARE ? p : [...p, id]));
  const ok = !!space && picked.length >= 2 && !!prompt.trim() && !busy;
  const go = async () => {
    if (!ok) return;
    setBusy(true);
    const started = await startCompare(spaceId, picked, prompt);
    setBusy(false);
    if (started) close();
  };

  return (
    <>
      <div className="scrim dim stacked" onMouseDown={close} />
      <div className="dialog cmp-dialog anim-pop" role="dialog" aria-modal aria-label="Compare agents" onKeyDown={(e) => { if (e.key === "Escape") close(); }}>
        <div className="dialog-title"><GitCompareArrows size={16} /> Compare agents</div>
        <div className="dialog-desc">
          Each agent gets this prompt in its own git worktree, started from {branch ? <b>{branch}</b> : "your last commit"} in {space?.name}. Compare what they did, then apply the best one.
        </div>
        <textarea
          ref={ref} className="input cmp-prompt-input" rows={5} value={prompt} placeholder="What should they do? e.g. Add a dark mode toggle to the settings page"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); void go(); } }}
        />
        <div className="cmp-pick-label">Agents <span className="dim">{picked.length} of up to {MAX_COMPARE}</span></div>
        <div className="cmp-pick">
          {agents.map((a) => (
            <button key={a.id} className={`cmp-chip ${picked.includes(a.id) ? "on" : ""}`} onClick={() => toggle(a.id)} aria-pressed={picked.includes(a.id)}>
              <AgentGlyph id={a.id} size={14} /> {a.name}
            </button>
          ))}
          {agents.length < 2 && <span className="dim">Install at least two agents to compare them.</span>}
        </div>
        <div className="dialog-actions">
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button variant="primary" disabled={!ok} onClick={() => void go()} data-tip="Ctrl+Enter">
            {busy ? "Starting…" : `Start ${picked.length || ""} agents`}
          </Button>
        </div>
      </div>
    </>
  );
}
