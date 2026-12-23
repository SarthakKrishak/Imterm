import { memo, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, CircleAlert, Terminal, Wrench } from "lucide-react";
import { api } from "@/lib/api";
import { useTeams, viewAgent } from "@/lib/team";
import { Status } from "@/ui/primitives";
import type { Team, TeamAgent, TeamLogEntry } from "@/types";

// A tab per agent of a Claude Code session (its subagents and teammates), under the pane's
// header. "Lead" is the terminal itself; any other tab shows that agent's work, read-only,
// over the terminal, which keeps running underneath.

const stateOf = (a: TeamAgent) => (a.active ? "working" : a.finished ? "done" : "idle") as "working" | "done" | "idle";
const STATE_TEXT = { working: "Working", done: "Finished", idle: "Stopped" } as const;

export const TeamBar = memo(function TeamBar({ paneId, team }: { paneId: string; team: Team }) {
  const viewing = useTeams((s) => s.viewing[paneId]);
  const working = team.agents.filter((a) => a.active).length;
  const tab = (a: TeamAgent) => {
    const st = stateOf(a);
    return (
      <button
        key={a.id}
        className={`team-tab ${viewing === a.id ? "on" : ""}`}
        data-tip={`${a.description}\n${a.kind}, ${STATE_TEXT[st].toLowerCase()}`}
        onClick={() => viewAgent(paneId, viewing === a.id ? undefined : a.id)}
      >
        <Status state={st} size={6} />
        <span className="team-tab-name">{a.description}</span>
      </button>
    );
  };
  return (
    <div className="team-bar" role="tablist" aria-label="Agents in this session">
      <button className={`team-tab lead ${viewing ? "" : "on"}`} onClick={() => viewAgent(paneId, undefined)} data-tip="The main session: this terminal">
        <Terminal size={12} />
        <span className="team-tab-name">Lead</span>
      </button>
      <span className="team-sep" />
      <div className="team-tabs">{team.agents.map(tab)}</div>
      <span className="team-count">{working ? `${working} working` : `${team.agents.length} agent${team.agents.length === 1 ? "" : "s"}`}</span>
    </div>
  );
});

const MAX_ENTRIES = 1500;

export function AgentLog({ paneId, cwd, team, agentId }: { paneId: string; cwd: string; team: Team; agentId: string }) {
  const agent = team.agents.find((a) => a.id === agentId);
  const [entries, setEntries] = useState<TeamLogEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const live = useRef(true);
  live.current = !agent?.finished;

  useEffect(() => {
    let alive = true;
    let timer = 0;
    let from = 0;
    setEntries([]);
    setError(null);
    stick.current = true;
    const pull = async () => {
      if (!alive) return;
      let caughtUp = false;
      if (document.visibilityState === "visible") {
        try {
          for (let i = 0; i < 8 && alive; i++) {
            const c = await api.agentTeamLog(cwd, team.session, agentId, from);
            if (!alive) return;
            const before = from;
            from = c.next;
            if (c.reset || c.entries.length) setEntries((prev) => (c.reset ? c.entries : prev.concat(c.entries)).slice(-MAX_ENTRIES));
            if (c.next >= c.size || c.next === before) { caughtUp = true; break; }
          }
          setError(null);
        } catch (e) {
          setError(String(e));
        }
      }
      // A finished agent's log doesn't grow: stop once it's all read.
      if (!live.current && caughtUp) return;
      timer = window.setTimeout(pull, 1000);
    };
    void pull();
    return () => { alive = false; clearTimeout(timer); };
  }, [cwd, team.session, agentId]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [entries]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") viewAgent(paneId, undefined); };
    const el = scroller.current;
    el?.addEventListener("keydown", onKey);
    return () => el?.removeEventListener("keydown", onKey);
  }, [paneId]);

  const st = agent ? stateOf(agent) : "idle";
  return (
    <div className="agent-log anim-fade">
      <div className="al-head">
        <button className="al-back" onClick={() => viewAgent(paneId, undefined)} data-tip="Back to the terminal|Esc"><ArrowLeft size={13} /> Lead</button>
        <span className="al-title">{agent?.description ?? "Agent"}</span>
        <span className="al-meta">{agent?.kind}{agent?.model ? ` · ${agent.model.replace(/^claude-/, "")}` : ""}</span>
        <span className={`al-state st-text-${st}`}><Status state={st} size={6} />{STATE_TEXT[st]}</span>
      </div>
      <div
        className="al-body"
        ref={scroller}
        tabIndex={0}
        onScroll={(e) => { const el = e.currentTarget; stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40; }}
      >
        {entries.map((e, i) => <Entry key={i} e={e} first={i === 0} />)}
        {!entries.length && !error && <div className="al-empty">Reading its log…</div>}
        {error && <div className="al-empty err">{error}</div>}
        {st === "working" && entries.length > 0 && <div className="al-working"><Status state="working" size={6} /> Working…</div>}
      </div>
      <div className="al-foot">Read-only: talk to it through the lead, in the terminal.</div>
    </div>
  );
}

// Memoised: a new line in the log renders that line, not the whole log again.
const Entry = memo(function Entry({ e, first }: { e: TeamLogEntry; first: boolean }) {
  switch (e.kind) {
    case "prompt":
      return <div className="al-prompt"><span className="al-label">{first ? "Task" : "Message"}</span><div className="al-text">{e.text}</div></div>;
    case "text":
      return <div className="al-text al-say">{e.text}</div>;
    case "tool":
      return <div className="al-tool"><Wrench size={12} /><span className="al-tool-name">{e.text}</span>{e.detail && <span className="al-tool-detail">{e.detail}</span>}</div>;
    case "result":
      return (
        <div className={`al-result ${e.error ? "err" : ""}`}>
          {e.error && <CircleAlert size={12} />}
          <pre>{e.text}</pre>
          {e.detail && <span className="al-more">{e.detail}</span>}
        </div>
      );
  }
});
