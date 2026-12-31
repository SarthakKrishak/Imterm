import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronRight, GitCompareArrows, Merge, RefreshCw, SquareArrowOutUpRight, Trash2, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useStore, get, set, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { applyResult, forgetRun, removeEntries } from "@/lib/compare";
import { scopeOf } from "@/lib/review";
import { elapsed } from "@/lib/util";
import { AgentGlyph } from "@/ui/icons";
import { Button, EmptyState, IconButton, Status } from "@/ui/primitives";
import { DiffView, NotesBar } from "@/features/review/DiffView";
import type { CompareEntry, CompareResult, CompareRun, PaneInfo } from "@/types";

const paneFor = (panes: Record<string, PaneInfo>, e: CompareEntry) =>
  Object.values(panes).find((p) => p.spaceId === e.spaceId && p.agentId === e.agentId);

/** Runs that concern this space: started from it, or one of its agents is in it. */
function useRuns(spaceId: string) {
  return useStore(useShallow((s) => {
    const root = s.git[spaceId]?.root?.toLowerCase();
    return s.compares.filter((r) => r.sourceSpaceId === spaceId || r.entries.some((e) => e.spaceId === spaceId) || (!!root && r.repoRoot.toLowerCase() === root));
  }));
}

export function CompareTab({ spaceId, isRepo }: { spaceId: string; isRepo: boolean }) {
  const runs = useRuns(spaceId);
  if (!runs.length) {
    return (
      <div className="panel-body">
        <EmptyState icon={<GitCompareArrows size={18} />} title="Compare agents on one task">
          Give the same prompt to several agents. Each works in its own git worktree, so you can compare what they did and keep the best.
        </EmptyState>
        <Button variant="primary" size="sm" className="cmp-start" disabled={!isRepo} onClick={() => setUi({ compareStart: spaceId })} icon={<GitCompareArrows size={14} />}>
          {isRepo ? "Compare agents…" : "Needs a git repository"}
        </Button>
      </div>
    );
  }
  return (
    <div className="panel-body cmp-body">
      {runs.map((r) => <RunCard key={r.id} run={r} />)}
      <Button variant="ghost" size="sm" className="cmp-start" disabled={!isRepo} onClick={() => setUi({ compareStart: spaceId })} icon={<GitCompareArrows size={14} />}>New comparison…</Button>
    </div>
  );
}

function RunCard({ run }: { run: CompareRun }) {
  const [results, setResults] = useState<Record<string, CompareResult | string>>({});
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now());
  // Re-read results when an agent finishes a turn (its state changes), not on a timer.
  const stateSig = useStore((s) => run.entries.map((e) => paneFor(s.panes, e)?.state ?? "gone").join(","));
  const token = useRef(0);

  const load = useCallback(async () => {
    const t = ++token.current;
    setBusy(true);
    for (const e of run.entries) {
      const r = await api.compareResult(e.dir, run.baseSha).catch((err) => String(err));
      if (t !== token.current) return;
      setResults((prev) => ({ ...prev, [e.dir]: r }));
    }
    setBusy(false);
    setNow(Date.now());
  }, [run.entries, run.baseSha]);

  useEffect(() => {
    const id = setTimeout(() => void load(), 400);
    return () => clearTimeout(id);
  }, [load, stateSig]);
  useEffect(() => () => { token.current++; }, []);

  const applied = run.entries.find((e) => e.appliedAt);
  const others = applied ? run.entries.filter((e) => e !== applied).map((e) => e.dir) : [];

  return (
    <section className="cmp-run">
      <div className="cmp-run-head">
        <div className="cmp-prompt" data-tip={run.prompt.length > 160 ? run.prompt.slice(0, 600) : undefined}>{run.prompt}</div>
        <IconButton size="xs" tip="Check again" onClick={() => void load()} disabled={busy}><RefreshCw size={13} className={busy ? "spin" : ""} /></IconButton>
        <IconButton size="xs" tip="Forget this comparison (keeps the worktrees)" onClick={() => forgetRun(run.id)}><X size={14} /></IconButton>
      </div>
      <div className="cmp-meta">
        From <b>{run.baseBranch ?? "HEAD"}</b> <span className="mono">{run.baseSha.slice(0, 7)}</span> · {elapsed(run.createdAt, now)} ago
      </div>
      <div className="cmp-entries">
        {run.entries.map((e) => (
          <EntryRow key={e.dir} run={run} entry={e} result={results[e.dir]} open={open === e.dir} onToggle={() => setOpen(open === e.dir ? null : e.dir)} />
        ))}
      </div>
      {applied && others.length > 0 && (
        <div className="cmp-cleanup">
          <Check size={14} /> Applied {get().profiles.agents.find((a) => a.id === applied.agentId)?.name ?? applied.agentId}'s result.
          <Button size="sm" variant="ghost" onClick={() => removeEntries(run.id, others)} icon={<Trash2 size={13} />}>Remove the other {others.length}</Button>
        </div>
      )}
    </section>
  );
}

function EntryRow({ run, entry, result, open, onToggle }: { run: CompareRun; entry: CompareEntry; result?: CompareResult | string; open: boolean; onToggle: () => void }) {
  const pane = useStore((s) => paneFor(s.panes, entry));
  const name = useStore((s) => s.profiles.agents.find((a) => a.id === entry.agentId)?.name ?? entry.agentId);
  const r = typeof result === "object" ? result : undefined;
  const err = typeof result === "string" ? result : undefined;
  const changed = r ? r.files.length : 0;
  const goTo = () => {
    if (pane) return A.focusPane(pane.id);
    if (get().spaces.some((s) => s.id === entry.spaceId)) return A.selectSpace(entry.spaceId);
    // Its space was closed: open the worktree again (as a new space) with the agent.
    const sp = A.addSpace(entry.dir, `${name} · ${entry.branch.split("/")[1] ?? ""}`);
    set((s) => ({ compares: s.compares.map((r) => (r.id !== run.id ? r : { ...r, entries: r.entries.map((x) => (x.dir === entry.dir ? { ...x, spaceId: sp.id } : x)) })) }));
    A.launchAgent(entry.agentId, { spaceId: sp.id, cwd: entry.dir, tabName: name });
  };

  return (
    <div className={`cmp-entry ${open ? "open" : ""} ${entry.appliedAt ? "applied" : ""}`}>
      <div className="cmp-entry-row">
        <button className="cmp-entry-main" onClick={onToggle} aria-expanded={open}>
          <ChevronRight size={13} className="cmp-chev" />
          <AgentGlyph id={entry.agentId} size={16} />
          <span className="cmp-name">{name}</span>
          {pane ? <Status state={pane.state === "none" ? "idle" : pane.state} size={6} /> : <span className="cmp-gone">closed</span>}
          <span className="sb-fill" />
          {r ? (
            changed ? <span className="change-num"><span className="dim">{changed} file{changed > 1 ? "s" : ""}</span><span className="add">+{r.added}</span><span className="del">−{r.removed}</span></span>
              : <span className="cmp-none">No changes yet</span>
          ) : err ? <span className="cmp-err" data-tip={err}>Couldn't read</span> : <span className="cmp-none">…</span>}
        </button>
        <IconButton size="xs" tip="Go to this agent" onClick={goTo}><SquareArrowOutUpRight size={13} /></IconButton>
        <IconButton size="xs" tip={entry.appliedAt ? "Applied — apply again" : `Apply to ${run.baseBranch ?? "main folder"}`} disabled={!changed} onClick={() => applyResult(run.id, entry, changed)}>
          {entry.appliedAt ? <Check size={14} /> : <Merge size={14} />}
        </IconButton>
        <IconButton size="xs" tip="Remove this worktree" onClick={() => removeEntries(run.id, [entry.dir])}><Trash2 size={13} /></IconButton>
      </div>
      {open && <EntryFiles run={run} entry={entry} result={r} pane={pane} />}
    </div>
  );
}

function EntryFiles({ run, entry, result, pane }: { run: CompareRun; entry: CompareEntry; result?: CompareResult; pane?: PaneInfo }) {
  const [sel, setSel] = useState<string | null>(null);
  const [diff, setDiff] = useState({ file: "", text: "" });
  const scope = useMemo(() => scopeOf(entry.dir), [entry.dir]);
  useEffect(() => {
    if (!sel) return;
    let alive = true;
    const show = (text: string) => { if (alive) setDiff({ file: sel, text }); };
    api.compareFileDiff(entry.dir, run.baseSha, sel).then(show).catch((e) => show(String(e)));
    return () => { alive = false; };
  }, [sel, entry.dir, run.baseSha, result]);

  if (!result) return null;
  return (
    <div className="cmp-files">
      {result.commits > 0 && <div className="cmp-commits">{result.commits} commit{result.commits > 1 ? "s" : ""} on <span className="mono">{entry.branch}</span>, plus any uncommitted work</div>}
      {result.files.map((f) => (
        <button key={f.path} className={`change-row ${sel === f.path ? "active" : ""}`} onClick={() => setSel(sel === f.path ? null : f.path)}>
          <span className={`change-code c-${f.status === "A" ? "N" : f.status}`}>{f.status === "A" ? "N" : f.status}</span>
          <span className="change-path">
            <span className="cp-name">{f.path.split("/").pop()}</span>
            <span className="cp-dir">{f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""}</span>
          </span>
          <span className="change-num"><span className="add">+{f.added ?? 0}</span><span className="del">−{f.removed ?? 0}</span></span>
        </button>
      ))}
      {sel && <div className="cmp-diff"><DiffView diff={diff.file === sel ? diff.text : ""} file={sel} scope={scope} /></div>}
      <NotesBar scope={scope} root={entry.dir} targets={pane ? [pane] : []} prefer={pane?.id} />
    </div>
  );
}
