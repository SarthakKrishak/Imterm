import { useCallback, useEffect, useRef, useState } from "react";
import { AtSign, Check, Copy, ExternalLink, GitBranch, History, RefreshCw, RotateCcw, Save, ShieldAlert, Trash2, X } from "lucide-react";
import { useStore, setUi, get, activeSpace, toast } from "@/state/store";
import { api } from "@/lib/api";
import * as reg from "@/terminal/registry";
import { elapsed } from "@/lib/util";
import type { ChangedFile, Checkpoint } from "@/types";
import { Button, EmptyState, IconButton, Segmented } from "@/ui/primitives";
import { useShallow } from "zustand/react/shallow";
import { DiffView, NotesBar } from "@/features/review/DiffView";
import { CompareTab } from "@/features/compare/CompareTab";
import { pathFrom, scopeOf } from "@/lib/review";
import { CommitBox, GitHubStrip } from "./GitHubStrip";

const STATUS_LABEL: Record<string, string> = { M: "Modified", A: "Added", D: "Deleted", R: "Renamed", "??": "Untracked", U: "Conflict", C: "Copied" };

export function ChangesPanel() {
  const open = useStore((s) => s.ui.changes);
  if (!open) return null;
  return <ChangesInner />;
}

function ChangesInner() {
  const space = useStore((s) => activeSpace(s));
  const branch = useStore((s) => s.git[s.activeSpaceId]?.branch);
  // git reports paths relative to the repo root, which may be above the space's folder.
  const root = useStore((s) => s.git[s.activeSpaceId]?.root);
  const [files, setFiles] = useState<ChangedFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  // Secret guard: rescanned only when the set of changes moves, not on every poll.
  const [secrets, setSecrets] = useState<{ file: string; line: number; preview: string }[]>([]);
  const [diff, setDiff] = useState("");
  const shown = useRef<string | null>(null);
  const [spinning, setSpinning] = useState(false);
  const tab = useStore((s) => s.ui.changesTab);
  const setTab = (changesTab: typeof tab) => setUi({ changesTab });
  const isRepo = useStore((s) => !!s.git[s.activeSpaceId]?.isRepo);
  const agentPanes = useStore(useShallow((s) => Object.values(s.panes).filter((p) => p.agentId && p.spaceId === s.activeSpaceId)));

  const last = useRef("");
  const inFlight = useRef<string | null>(null); // the folder being read
  const load = useCallback(async () => {
    if (!space || inFlight.current === space.path) return;
    const path = inFlight.current = space.path;
    const stale = () => inFlight.current !== path; // another space was opened meanwhile
    try {
      const f = await api.gitChanges(path);
      if (stale()) return;
      // Only a real change re-renders the list (and re-runs the open diff).
      const sig = JSON.stringify(f);
      if (sig !== last.current) {
        last.current = sig;
        setFiles(f);
      }
      setError(null);
    } catch (e) {
      if (stale()) return;
      last.current = "";
      setError(String(e));
      setFiles([]);
    } finally {
      if (!stale()) inFlight.current = null;
    }
  }, [space?.path]);

  useEffect(() => {
    setSel(null);
    setFiles(null);
    last.current = "";
    load();
    // Polls only while Termium is in front; coming back refreshes on the next tick.
    const t = setInterval(() => { if (get().windowFocused && get().ui.changesTab === "changes") load(); }, 3000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (!space || !files?.length) return setSecrets([]);
    let alive = true;
    api.secretScan(space.path).then((f) => alive && setSecrets(f)).catch(() => alive && setSecrets([]));
    return () => { alive = false; };
  }, [files, space?.path]);

  useEffect(() => {
    if (!sel || !space) return setDiff("");
    const f = files?.find((x) => x.path === sel);
    if (!f) return;
    let alive = true;
    // Not the previous file's diff under this file's name while this one is read.
    if (shown.current !== sel) { shown.current = sel; setDiff(""); }
    api.gitDiff(space.path, sel, f.status === "??").then((d) => alive && setDiff(d)).catch((e) => alive && setDiff(String(e)));
    return () => { alive = false; };
  }, [sel, files, space?.path]);

  const refresh = async () => {
    setSpinning(true);
    await load();
    setTimeout(() => setSpinning(false), 400);
  };

  if (!space) return null;
  const totals = (files ?? []).reduce((acc, f) => ({ a: acc.a + (f.added ?? 0), r: acc.r + (f.removed ?? 0) }), { a: 0, r: 0 });
  const notRepo = !!error?.includes("not a git repository");
  const openFile = () => api.openInEditor(get().settings.editor || get().profiles.editor || undefined, `${(root || space.path).replace(/\\+$/, "")}\\${sel!.replace(/\//g, "\\")}`)
    .catch((e) => toast(`Couldn't open the editor — ${e}`, "error"));

  return (
    <aside className="panel wide anim-panel" aria-label="Changes">
      <div className="panel-head">
        <div className="ph-titles">
          <div className="panel-title">{tab === "changes" ? "Changes" : tab === "checkpoints" ? "Checkpoints" : "Compare agents"}</div>
          <div className="panel-sub">
            {space.name}
            {branch && <span className="branch"><GitBranch size={11} />{branch}</span>}
          </div>
        </div>
        {tab === "changes" && <IconButton size="sm" tip="Refresh" onClick={refresh}><RefreshCw size={14} className={spinning ? "spin" : ""} /></IconButton>}
        <IconButton size="sm" tip="Close|Esc" onClick={() => setUi({ changes: false })}><X size={15} /></IconButton>
      </div>
      <div className="panel-toolbar">
        <Segmented<"changes" | "checkpoints" | "compare">
          value={tab}
          onChange={setTab}
          options={[{ value: "changes", label: "Changes", count: files?.length }, { value: "checkpoints", label: "Checkpoints" }, { value: "compare", label: "Compare" }]}
        />
      </div>

      {tab === "compare" ? (
        <CompareTab spaceId={space.id} isRepo={isRepo} />
      ) : tab === "checkpoints" ? (
        notRepo
          ? <EmptyState icon={<GitBranch size={18} />} title="Not a git repository">Checkpoints need a git repo. Open one as a space to use them.</EmptyState>
          : <Checkpoints path={space.path} />
      ) : (
        <>
          {!notRepo && <GitHubStrip path={space.path} spaceId={space.id} branch={branch ?? undefined} />}
          {secrets.length > 0 && (
            <div className="secret-warn" role="alert">
              <ShieldAlert size={16} />
              <div>
                <b>{secrets.length === 1 ? "Possible secret" : `${secrets.length} possible secrets`} in these changes</b>
                <span>Move it to an environment variable or a git-ignored .env file before committing.</span>
                <ul>
                  {secrets.slice(0, 5).map((s) => (
                    <li key={`${s.file}:${s.line}`}><button className="link" onClick={() => setSel(s.file)}>{s.file}:{s.line}</button> <code>{s.preview}</code></li>
                  ))}
                </ul>
              </div>
            </div>
          )}
          {files && files.length > 0 && (
            <div className="changes-summary">
              <span>{files.length} file{files.length > 1 ? "s" : ""} changed</span>
              {(totals.a > 0 || totals.r > 0) && <><span className="add">+{totals.a}</span><span className="del">−{totals.r}</span></>}
            </div>
          )}
          {files && files.length > 0 && !sel && <CommitBox path={space.path} spaceId={space.id} onDone={() => void load()} />}
          <div className={`changes-list ${sel ? "compact" : ""}`}>
            {files === null && <div className="skeleton-rows">{[0, 1, 2, 3].map((i) => <div key={i} className="skeleton" />)}</div>}
            {error && (
              <EmptyState icon={<GitBranch size={18} />} title={notRepo ? "Not a git repository" : "Couldn't read changes"}>
                {notRepo ? "Open a folder that's a git repo as a space to review what agents changed." : error}
              </EmptyState>
            )}
            {files && !error && files.length === 0 && (
              <EmptyState icon={<Check size={18} />} title="Working tree clean">There are no uncommitted changes in this space.</EmptyState>
            )}
            {files?.map((f) => {
              const code = f.status === "??" ? "N" : f.status[0];
              return (
                <button key={f.path} className={`change-row ${sel === f.path ? "active" : ""}`} onClick={() => setSel(sel === f.path ? null : f.path)} data-tip={`${STATUS_LABEL[f.status] ?? STATUS_LABEL[f.status[0]] ?? f.status} · ${f.path}`}>
                  <span className={`change-code c-${code}`}>{code}</span>
                  <span className="change-path">
                    <span className="cp-name">{f.path.split("/").pop()}</span>
                    <span className="cp-dir">{f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : ""}</span>
                  </span>
                  {f.added != null || f.removed != null ? (
                    <span className="change-num"><span className="add">+{f.added ?? 0}</span><span className="del">−{f.removed ?? 0}</span></span>
                  ) : (
                    <span className="change-kind">{STATUS_LABEL[f.status] ?? ""}</span>
                  )}
                </button>
              );
            })}
          </div>
          {sel && (
            <div className="diff">
              <div className="diff-head">
                <span className="diff-file">{sel}</span>
                <IconButton size="xs" tip="Open in editor" onClick={openFile}><ExternalLink size={14} /></IconButton>
                <IconButton size="xs" tip="Insert path into the focused pane" onClick={() => { const id = get().focusedPaneId; if (id) { reg.pasteText(id, `${pathFrom(get().panes[id]?.cwd, root ?? undefined, sel)} `); reg.focus(id); } }}><AtSign size={14} /></IconButton>
                <IconButton size="xs" tip="Copy diff" onClick={() => diff && api.clipboardWrite(diff).then(() => toast("Diff copied — Paste it into an agent to discuss the change", "success"))}><Copy size={14} /></IconButton>
                <IconButton size="xs" tip="Close diff" onClick={() => setSel(null)}><X size={14} /></IconButton>
              </div>
              <DiffView diff={shown.current === sel ? diff : ""} file={sel} scope={scopeOf(space.path)} />
            </div>
          )}
          <NotesBar scope={scopeOf(space.path)} root={root ?? undefined} targets={agentPanes} />
        </>
      )}
    </aside>
  );
}

function Checkpoints({ path }: { path: string }) {
  const [list, setList] = useState<Checkpoint[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [stats, setStats] = useState<Record<string, { files: number; added: number; removed: number }>>({});
  const [now, setNow] = useState(Date.now());

  const batch = useRef(0);
  const load = useCallback(() => {
    const token = ++batch.current;
    void api.checkpointList(path).then(async (l) => {
      if (token !== batch.current) return;
      setList(l);
      setStats({});
      const queue = l.slice(0, 20);
      await Promise.all(Array.from({ length: 2 }, async () => {
        while (token === batch.current) {
          const c = queue.shift();
          if (!c) return;
          const st = await api.checkpointStat(path, c.sha).catch(() => null);
          if (st && token === batch.current) setStats((s) => ({ ...s, [c.id]: st }));
        }
      }));
    }).catch(() => { if (token === batch.current) setList([]); });
  }, [path]);
  useEffect(() => {
    load();
    const t = setInterval(() => setNow(Date.now()), 20000);
    return () => { batch.current++; clearInterval(t); };
  }, [load]);

  const create = () =>
    setUi({
      prompt: {
        title: "Create checkpoint",
        message: "Saves the current state of every file, including untracked ones, so you can roll back later. Your branch, commits and staging area aren't touched.",
        placeholder: "Label, e.g. Before refactor",
        confirmLabel: "Create checkpoint",
        onSubmit: async (label) => {
          setBusy(true);
          try {
            const cp = await api.checkpointCreate(path, label || "Manual checkpoint", true);
            if (cp) toast("Checkpoint saved", "success");
            load();
          } catch (e) {
            toast(`Couldn't create checkpoint — ${e}`, "error");
          } finally {
            setBusy(false);
          }
        },
      },
    });

  const restore = (c: Checkpoint) =>
    setUi({
      prompt: {
        title: `Restore “${c.label}”?`,
        message: "Changed and deleted files go back to how they were at this checkpoint. Your current files are checkpointed first, so you can undo this. New untracked files are kept. Git attributes and filters apply. Your commits and staging area stay as they are.",
        confirmOnly: true,
        danger: true,
        confirmLabel: "Restore files",
        onSubmit: async () => {
          setBusy(true);
          try {
            const r = await api.checkpointRestore(path, c.sha);
            const kept = r.keptNewFiles.length ? `${r.keptNewFiles.length} newer file${r.keptNewFiles.length > 1 ? "s were" : " was"} kept. ` : "";
            // The undo point: made just now, or the newest checkpoint when the files already matched it.
            const undo = r.safety ? `To undo, restore “${r.safety.label}”${r.safetyNew ? ", now at the top of the list" : ""}.` : "";
            toast(`Restored “${c.label}” — ${kept}${undo}`, "success");
            load();
          } catch (e) {
            toast(`Couldn't restore — ${e}`, "error");
          } finally {
            setBusy(false);
          }
        },
      },
    });

  return (
    <div className="panel-body">
      <div className="ckpt-intro">
        <History size={16} />
        <div>
          <div className="ci-title">Roll back anything an agent did</div>
          <div className="ci-desc">A checkpoint is taken before each agent starts in this repo. Make one yourself before a risky change.</div>
        </div>
      </div>
      <Button variant="secondary" size="sm" className="ckpt-create" disabled={busy} onClick={create} icon={<Save size={14} />}>Create checkpoint</Button>
      {list === null && <div className="skeleton-rows">{[0, 1, 2].map((i) => <div key={i} className="skeleton" />)}</div>}
      {list && list.length === 0 && <EmptyState title="No checkpoints yet">They appear here when an agent starts in this repo.</EmptyState>}
      <div className="ckpt-list">
        {list?.map((c) => {
          const st = stats[c.id];
          return (
            <div key={c.id} className="ckpt-row">
              <span className="ckpt-dot" />
              <div className="ckpt-main">
                <div className="ckpt-label">{c.label}</div>
                <div className="ckpt-meta">
                  {elapsed(c.at, now)} ago · <span className="mono">{c.sha.slice(0, 7)}</span>
                  {st && (st.files ? <> · {st.files} file{st.files > 1 ? "s" : ""} differ <span className="add">+{st.added}</span> <span className="del">−{st.removed}</span></> : " · matches now")}
                </div>
              </div>
              <IconButton size="xs" tip="Restore this checkpoint" onClick={() => restore(c)} disabled={busy}><RotateCcw size={14} /></IconButton>
              <IconButton size="xs" tip="Delete checkpoint" onClick={() => api.checkpointDelete(path, c.id).then(load).catch((e) => toast(`Couldn't delete the checkpoint — ${e}`, "error"))} disabled={busy}><Trash2 size={14} /></IconButton>
            </div>
          );
        })}
      </div>
    </div>
  );
}
