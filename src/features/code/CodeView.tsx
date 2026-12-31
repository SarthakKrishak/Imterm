// The Code view: the active space's files beside its terminals, updating live as agents edit.
//
// Loaded on demand (React.lazy in App), so CodeMirror costs nothing until it's opened. While
// open, the backend watches only this space with Windows change notifications (code.rs); closing
// the view stops the watcher. Files an agent changes reload in place with the changed lines
// highlighted; with Follow on, the view opens each file as it's edited.

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from "react";
import { listen } from "@tauri-apps/api/event";
import { ChevronRight, CircleDot, FileCode2, FilePlus2, Folder, FolderOpen, Maximize2, Minimize2, Search, X, Radio } from "lucide-react";
import { useStore, setUi, get, toast, activeSpace } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { fuzzyScore } from "@/lib/util";
import { IconButton, Kbd } from "@/ui/primitives";
import { createEditor, languageLabel, sameText, type Editor, type EditorState } from "./editor";
import { allAdded, lineChanges } from "./linediff";
import type { Text } from "@codemirror/state";
import { FileIcon } from "./fileIcon";

type Entry = { name: string; path: string; dir: boolean };
type Tab = {
  path: string;
  state: EditorState | null;
  /** On-disk write time when last read or saved: a save checks it. */
  mtime: number;
  dirty: boolean;
  /** Changed on disk while you had unsaved edits. */
  conflict: boolean;
  note?: string; // binary, too large, not UTF-8, or deleted
  /** The file's line ending. The editor always holds "\n"; a save writes this one back. */
  eol: "\n" | "\r\n";
  /** The text as last read from or saved to disk: unsaved means "differs from this". */
  saved?: Text;
  /** The file in the last commit, for the change marks ("none": not in git, no marks). */
  head?: { status: "tracked" | "new" | "none"; text: string | null };
};
// Keep dirty documents and their undo history across panel and space changes.
const drafts = new Map<string, Tab[]>();
let watchQueue = Promise.resolve();
type Edit = { path: string; kind: string; at: number; count: number };

const DELETED = "Deleted on disk";
/** CRLF files (most files on Windows) stay CRLF: saving one mustn't rewrite every line. */
const eolOf = (text: string): Tab["eol"] => (text.includes("\r\n") ? "\r\n" : "\n");
const toLf = (text: string) => text.replace(/\r\n?/g, "\n");
const noteFor = (f: { binary: boolean; notUtf8?: boolean; text: string | null; size: number }) =>
  f.binary ? "Binary file"
  : f.notUtf8 ? "Not UTF-8 text: open it in your editor, which keeps its encoding"
  : f.text == null ? `Too large to open (${(f.size / 1024 / 1024).toFixed(1)} MB)`
  : undefined;

const base = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");
const ago = (t: number, now: number) => {
  const s = Math.max(0, Math.round((now - t) / 1000));
  return s < 5 ? "now" : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : `${Math.floor(s / 3600)}h`;
};
const STATUS_CLASS: Record<string, string> = { M: "m", A: "a", "?": "a", D: "d", R: "r" };

export default function CodeView() {
  const space = useStore((s) => activeSpace(s));
  if (!space) return null;
  // A new space starts a fresh view (its own watcher, tree and tabs).
  return <CodeViewInner key={space.path} root={space.path} name={space.name} />;
}

function CodeViewInner({ root, name }: { root: string; name: string }) {
  const width = useStore((s) => s.settings.codeWidth);
  const follow = useStore((s) => s.settings.codeFollow);
  const [max, setMax] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>(() => drafts.get(root) ?? []);
  const [active, setActive] = useState<string | null>(() => tabs[0]?.path ?? null);
  const [edits, setEdits] = useState<Edit[]>([]);
  const [tree, setTree] = useState<Record<string, Entry[]>>({});
  const [open, setOpen] = useState<Set<string>>(() => new Set([""]));
  const openRef = useRef(open);
  openRef.current = open;
  const [git, setGit] = useState<Record<string, string>>({});
  const [quick, setQuick] = useState(false);
  // Written straight to the page: a render per keystroke would redo the whole view.
  const cursorRef = useRef<HTMLSpanElement>(null);
  // "Your edits are undone": shown for a moment when a file goes back to what's on disk.
  const [reverted, setReverted] = useState<string | null>(null);
  const revertTimer = useRef(0);
  const marksTimer = useRef(0);
  const [gitOk, setGitOk] = useState(false);
  const hostRef = useRef<HTMLDivElement>(null);
  const edRef = useRef<Editor | null>(null);
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const activeRef = useRef(active);
  activeRef.current = active;
  const saving = useRef(new Set<string>());
  /** The latest read of each file: an older one that finishes later is out of date. */
  const reads = useRef(new Map<string, number>());
  /** Files being opened, and how many edits each had meanwhile: it has no tab to show them yet. */
  const opening = useRef(new Map<string, number>());
  const patchTab = (path: string, p: Partial<Tab>) => {
    tabsRef.current = tabsRef.current.map((t) => t.path === path ? { ...t, ...p } : t);
    setTabs(tabsRef.current);
    A.markDraft(root, tabsRef.current.some((t) => t.dirty));
  };

  // ── Tree ──
  const loadDir = useCallback((rel: string) => {
    api.codeListDir(root, rel).then((list) => setTree((t) => ({ ...t, [rel]: list }))).catch(() => {});
  }, [root]);
  useEffect(() => { loadDir(""); }, [loadDir]);
  // git names files from the repo's root, the tree from the space's folder, which can be below it.
  const repoRoot = useStore((s) => s.git[s.activeSpaceId]?.root ?? null);
  const inSpace = useCallback((path: string) => {
    const p = path.replace(/\\/g, "/");
    const norm = (x: string) => x.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const from = repoRoot ? norm(repoRoot) + "/" : "";
    const below = norm(root) + "/";
    if (!from || below === from || !below.startsWith(from)) return p;
    const prefix = below.slice(from.length);
    return p.toLowerCase().startsWith(prefix) ? p.slice(prefix.length) : null;
  }, [root, repoRoot]);
  const refreshGit = useCallback(() => {
    api.gitChanges(root).then((c) => {
      const next: Record<string, string> = {};
      for (const f of c) { const p = inSpace(f.path); if (p) next[p] = f.status.trim()[0] ?? "M"; }
      setGitOk(true);
      setGit((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    }).catch(() => { setGitOk(false); setGit({}); });
  }, [root, inSpace]);
  const refreshGitRef = useRef(refreshGit);
  refreshGitRef.current = refreshGit;
  // Again whenever the space's git status moves (a commit, a checkout, a stash), so the marks
  // follow the new last commit. Termium already polls that status; this adds no polling.
  const gitSig = useStore((s) => { const g = s.git[s.activeSpaceId]; return g ? `${g.branch}|${g.changed}` : ""; });
  useEffect(() => {
    refreshGit();
    // Commits move the baseline: read each open file's last-commit version again. (An agent
    // writing files doesn't, so that alone never re-reads them.)
    for (const t of tabsRef.current) if (!t.note) void loadHead(t.path);
  }, [refreshGit, gitSig]);

  // ── Editor ──
  useLayoutEffect(() => {
    if (!hostRef.current) return;
    const ed = createEditor(hostRef.current, {
      onSave: () => void save(),
      onChange: () => onEdit(),
      onCursor: () => showCursor(),
    });
    edRef.current = ed;
    const restored = tabsRef.current.find((t) => t.path === activeRef.current);
    if (restored?.state) ed.view.setState(restored.state);
    drafts.delete(root);
    return () => {
      const dirty = tabsRef.current.filter((t) => t.dirty).map((t) =>
        t.path === activeRef.current ? { ...t, state: ed.view.state } : t);
      if (dirty.length) drafts.set(root, dirty);
      ed.destroy();
      edRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showCursor = () => {
    const st = edRef.current?.view.state;
    if (!st || !cursorRef.current) return;
    const line = st.doc.lineAt(st.selection.main.head);
    cursorRef.current.textContent = `Ln ${line.number}, Col ${st.selection.main.head - line.from + 1}`;
  };
  // Another tab, or the first one: its cursor is somewhere else.
  useEffect(showCursor, [active]);

  /** After a keystroke: unsaved only while the text differs from the file on disk. */
  const onEdit = () => {
    const p = activeRef.current;
    const ed = edRef.current;
    const t = tabsRef.current.find((x) => x.path === p);
    if (!p || !ed || !t) return;
    const dirty = t.saved ? !sameText(ed.view.state.doc, t.saved) : true;
    if (t.dirty && !dirty) {
      setReverted(p);
      clearTimeout(revertTimer.current);
      revertTimer.current = window.setTimeout(() => setReverted(null), 3500);
    } else if (dirty) setReverted(null);
    if (t.dirty !== dirty) patchTab(p, { dirty, conflict: dirty ? t.conflict : false });
    scheduleMarks();
  };

  /** Recompute the change marks for the file on screen, once typing pauses. */
  const scheduleMarks = (delay = 220) => {
    clearTimeout(marksTimer.current);
    marksTimer.current = window.setTimeout(() => {
      const ed = edRef.current;
      const t = tabsRef.current.find((x) => x.path === activeRef.current);
      if (!ed || !t || t.note || !t.head) { ed?.showChanges(null); return; }
      const text = ed.view.state.doc.toString();
      ed.showChanges(t.head.status === "tracked" ? lineChanges(toLf(t.head.text ?? ""), text) : t.head.status === "new" ? allAdded(text) : null);
    }, delay);
  };

  const loadHead = async (path: string) => {
    try {
      const h = await api.codeHead(root, path);
      if (!tabsRef.current.some((t) => t.path === path)) return;
      patchTab(path, { head: h });
      if (activeRef.current === path) scheduleMarks(0);
    } catch { /* outside the space, or gone */ }
  };

  /** Show a tab's state in the editor, keeping the outgoing tab's state (undo, cursor). */
  const show = (path: string | null) => {
    const ed = edRef.current;
    if (!ed) return;
    const cur = activeRef.current;
    if (cur && cur !== path) patchTab(cur, { state: ed.view.state });
    const t = tabsRef.current.find((x) => x.path === path);
    if (t?.state) ed.open(t.state);
    activeRef.current = path;
    setActive(path);
    setReverted(null);
    scheduleMarks(0);
  };

  const openFile = async (path: string, opts: { line?: number; quiet?: boolean } = {}) => {
    const ed = edRef.current;
    if (!ed) return;
    const existing = tabsRef.current.find((t) => t.path === path);
    if (existing) {
      if (activeRef.current !== path) show(path);
      if (opts.line) reveal(opts.line);
      return;
    }
    try {
      opening.current.set(path, opening.current.get(path) ?? 0);
      const load = async () => {
        const f = await api.codeRead(root, path);
        return { f, state: f.text != null ? await ed.createState(base(path), toLf(f.text)) : await ed.createState("", "") };
      };
      let edits = opening.current.get(path);
      let { f, state } = await load();
      // Edited while it was being read: read it again, but don't chase a file that never rests.
      for (let i = 0; i < 5 && edRef.current === ed && opening.current.get(path) !== edits; i++) {
        edits = opening.current.get(path);
        ({ f, state } = await load());
      }
      const note = noteFor(f);
      if (edRef.current !== ed || tabsRef.current.some((t) => t.path === path)) return;
      if (note && opts.quiet) return; // following an agent: a picture or a database isn't worth showing
      const cur = activeRef.current;
      if (cur) patchTab(cur, { state: ed.view.state });
      const tab: Tab = { path, state, mtime: f.mtime, dirty: false, conflict: false, note, eol: eolOf(f.text ?? ""), saved: state.doc };
      setTabs((ts) => [...ts, tab]);
      tabsRef.current = [...tabsRef.current, tab];
      ed.view.setState(state);
      activeRef.current = path;
      setActive(path);
      if (opts.line) reveal(opts.line);
      if (!note) void loadHead(path);
    } catch (e) {
      if (!opts.quiet) toast(String(e), "error");
    } finally {
      opening.current.delete(path);
    }
  };

  const reveal = (line: number) => {
    const v = edRef.current?.view;
    if (!v) return;
    const l = v.state.doc.line(Math.min(Math.max(1, line), v.state.doc.lines));
    v.dispatch({ selection: { anchor: l.from }, scrollIntoView: true });
  };

  const closeTab = (path: string, force = false) => {
    const t = tabsRef.current.find((x) => x.path === path);
    if (t?.dirty && !force) {
      setUi({ prompt: { title: `Close ${base(path)}?`, message: "Your unsaved changes to this file will be lost.", confirmOnly: true, danger: true, confirmLabel: "Close without saving", onSubmit: () => closeTab(path, true) } });
      return;
    }
    const rest = tabsRef.current.filter((x) => x.path !== path);
    setTabs(rest);
    tabsRef.current = rest;
    A.markDraft(root, rest.some((t) => t.dirty));
    if (activeRef.current === path) {
      const next = rest[rest.length - 1]?.path ?? null;
      setActive(null);
      activeRef.current = null;
      if (next) show(next);
      else edRef.current?.view.setState(edRef.current.view.state.update({ changes: { from: 0, to: edRef.current.view.state.doc.length, insert: "" } }).state);
    }
  };

  async function save(force = false, path = activeRef.current) {
    const ed = edRef.current;
    const t = tabsRef.current.find((x) => x.path === path);
    if (!ed || !path || !t || t.note || saving.current.has(path)) return;
    const state = activeRef.current === path ? ed.view.state : t.state;
    if (!state) return;
    saving.current.add(path);
    try {
      const text = state.doc.toString();
      const mtime = await api.codeWrite(root, path, t.eol === "\r\n" ? text.replace(/\n/g, "\r\n") : text, force ? null : t.mtime);
      if (edRef.current !== ed) return;
      const tab = tabsRef.current.find((x) => x.path === path);
      const live = activeRef.current === path ? ed.view.state : tab?.state;
      if (tab && live && tab.mtime === t.mtime) patchTab(path, { mtime, dirty: !sameText(live.doc, state.doc), conflict: false, state: live, saved: state.doc });
    } catch (e) {
      if (edRef.current !== ed) return;
      if (String(e).includes("changed-on-disk")) {
        patchTab(path, { conflict: true });
        setUi({
          prompt: {
            title: `${base(path)} changed on disk`,
            message: "An agent (or another program) saved this file after you opened it. Overwrite their version with yours?",
            confirmOnly: true, danger: true, confirmLabel: "Overwrite",
            onSubmit: () => void save(true, path),
          },
        });
      } else toast(String(e), "error");
    } finally { saving.current.delete(path); }
  }

  // ── Live changes ──
  useEffect(() => {
    watchQueue = watchQueue.then(() => api.codeWatch(root)).catch((e) => { toast(String(e), "error"); });
    let gitTimer = 0;
    const un = listen<{ root: string; changes: { path: string; kind: string }[] }>("code-changed", async ({ payload }) => {
      if (payload.root !== root) return;
      const at = Date.now();
      const changes = payload.changes;
      if (!changes.length) return;
      setEdits((list) => {
        const out = [...list];
        for (const c of changes) {
          const i = out.findIndex((e) => e.path === c.path);
          const prev = i >= 0 ? out.splice(i, 1)[0] : null;
          out.unshift({ path: c.path, kind: prev?.kind === "create" && c.kind === "write" ? "create" : c.kind, at, count: (prev?.count ?? 0) + 1 });
        }
        return out.slice(0, 60);
      });
      // New or removed files: refresh the folders that are showing them.
      const dirs = new Set(changes.filter((c) => c.kind !== "write").map((c) => dirOf(c.path)));
      for (const d of dirs) if (openRef.current.has(d)) loadDir(d);
      clearTimeout(gitTimer);
      gitTimer = window.setTimeout(() => refreshGitRef.current(), 800);

      const ed = edRef.current;
      for (const c of changes) {
        const t = tabsRef.current.find((x) => x.path === c.path);
        const soon = opening.current.get(c.path);
        if (soon != null && c.kind !== "remove") opening.current.set(c.path, soon + 1);
        if (!t || !ed) continue;
        if (t.dirty) {
          if (!saving.current.has(c.path)) patchTab(c.path, { conflict: true });
          continue;
        }
        if (c.kind === "remove") { patchTab(c.path, { note: DELETED }); continue; }
        const read = (reads.current.get(c.path) ?? 0) + 1;
        reads.current.set(c.path, read);
        try {
          const f = await api.codeRead(root, c.path);
          if (f.text == null || edRef.current !== ed || reads.current.get(c.path) !== read) continue;
          // Look the tab up again: meanwhile it may have been closed, or typed in.
          const now = tabsRef.current.find((x) => x.path === c.path);
          if (!now) continue;
          if (now.dirty) {
            if (!saving.current.has(c.path)) patchTab(c.path, { conflict: true });
            continue;
          }
          const st = activeRef.current === c.path ? ed.view.state : now.state;
          if (!st) continue;
          // The editor's text is "\n"-only: compare like with like, or the change lands at the wrong place.
          const r = ed.applyExternal(st, toLf(f.text));
          // Written again after being deleted (agents often delete and rewrite): editable again.
          const back = now.note === DELETED ? { note: undefined } : {};
          const next = r?.state ?? st;
          patchTab(c.path, { state: next, mtime: f.mtime, conflict: false, eol: eolOf(f.text), saved: next.doc, ...back });
          if (activeRef.current === c.path) scheduleMarks();
        } catch { /* gone again */ }
      }
      // Follow: open the most recent edited text file, at the change.
      if (get().settings.codeFollow) {
        const latest = changes.find((c) => c.kind !== "remove");
        if (latest) {
          const isOpen = tabsRef.current.some((t) => t.path === latest.path);
          if (!isOpen) await openFile(latest.path, { quiet: true });
          else if (activeRef.current !== latest.path) show(latest.path);
        }
      }
    });
    return () => {
      un.then((f) => f());
      clearTimeout(gitTimer);
      watchQueue = watchQueue.then(() => api.codeUnwatch()).catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);

  // ── Resize ──
  const startResize = (e: RPointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    document.body.classList.add("resizing-col");
    const move = (ev: PointerEvent) => A.updateSettings({ codeWidth: Math.round(Math.min(window.innerWidth - 420, Math.max(380, w0 + (x0 - ev.clientX)))) });
    const up = () => {
      document.body.classList.remove("resizing-col");
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); setQuick(true); }
    else if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "w" && activeRef.current) { e.preventDefault(); closeTab(activeRef.current); }
    else if (e.key === "Escape" && !(e.target as HTMLElement).closest(".cm-panels")) {
      if (quick) setQuick(false);
      else setUi({ code: false });
    }
  };

  const tab = tabs.find((t) => t.path === active);
  // Stable, so the tree and the edited list re-render only when what they show changes.
  const openRow = useRef(openFile);
  openRow.current = openFile;
  const onOpen = useCallback((p: string) => void openRow.current(p), []);
  const toggleDir = useCallback((p: string) => {
    if (!openRef.current.has(p)) loadDir(p);
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(p)) n.add(p);
      return n;
    });
  }, [loadDir]);
  /** Every folder with a changed file somewhere below it. */
  const changedDirs = useMemo(() => {
    const dirs = new Set<string>();
    for (const p in git) for (let d = dirOf(p); d && !dirs.has(d); d = dirOf(d)) dirs.add(d);
    return dirs;
  }, [git]);

  return (
    <aside className={`code-view anim-panel ${max ? "max" : ""}`} style={max ? undefined : { width }} onKeyDown={onKey} aria-label="Code">
      {!max && <div className="cv-resize" onPointerDown={startResize} />}
      <header className="cv-head">
        <FileCode2 size={15} className="cv-icon" />
        <span className="cv-title">Code</span>
        <span className="cv-space truncate">{name}</span>
        <span className="grow" />
        <button className={`cv-follow ${follow ? "on" : ""}`} onClick={() => A.updateSettings({ codeFollow: !follow })} aria-pressed={follow}>
          <Radio size={13} />
          Follow agents
        </button>
        <IconButton size="sm" tip="Go to file|Ctrl+P" onClick={() => setQuick(true)}><Search size={15} /></IconButton>
        <IconButton size="sm" tip={max ? "Restore" : "Maximise"} onClick={() => setMax(!max)}>{max ? <Minimize2 size={14} /> : <Maximize2 size={14} />}</IconButton>
        <IconButton size="sm" tip="Close|Ctrl+Shift+I" onClick={() => setUi({ code: false })}><X size={15} /></IconButton>
      </header>
      <div className="cv-body">
        <nav className="cv-side">
          <EditedList edits={edits} active={active} git={gitOk ? git : null} onOpen={onOpen} />
          <div className="cv-section grow-section">
            <div className="cv-section-head">Files</div>
            <div className="cv-tree">
              <TreeLevel rel="" depth={0} tree={tree} open={open} git={git} changedDirs={changedDirs} active={active} onToggle={toggleDir} onOpen={onOpen} />
            </div>
          </div>
        </nav>
        <main className="cv-main">
          {tabs.length > 0 && <div className="cv-tabs" role="tablist">
            {tabs.map((t) => (
              <div key={t.path} role="tab" aria-selected={t.path === active} className={`cv-tab ${t.path === active ? "active" : ""} ${t.conflict ? "conflict" : ""}`}
                onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); closeTab(t.path); } else if (e.button === 0) show(t.path); }}>
                <FileIcon name={base(t.path)} size={13} />
                <span className="truncate">{base(t.path)}</span>
                {t.dirty ? <span className="cv-dirty" /> : null}
                <button className="cv-tab-x" aria-label="Close" onMouseDown={(e) => e.stopPropagation()} onClick={() => closeTab(t.path)}><X size={11} /></button>
              </div>
            ))}
          </div>}
          <div className="cv-editor-wrap">
            <div className="cv-editor" ref={hostRef} style={{ visibility: tab && !tab.note ? "visible" : "hidden" }} />
            {!tab && (
              <div className="cv-placeholder">
                <FileCode2 size={28} />
                <div className="cv-ph-title">Watch agents work</div>
                <div className="cv-ph-desc">Open a file from the tree, or press <Kbd keys="Ctrl+P" />. With <b>Follow agents</b> on, each file opens here the moment an agent writes it, with the new lines highlighted.</div>
              </div>
            )}
            {tab?.note && <div className="cv-placeholder"><div className="cv-ph-title">{tab.note}</div></div>}
          </div>
          <footer className="cv-status">
            {tab ? (
              <>
                <span className="truncate mono">{tab.path}</span>
                {tab.conflict && <span className="cv-warn">Changed on disk</span>}
                <span className="grow" />
                <span ref={cursorRef} />
                <span>{languageLabel(base(tab.path))}</span>
                {reverted === tab.path && !tab.dirty
                  ? <span className="cv-reverted">Edits undone, nothing to save</span>
                  : <span>{tab.dirty ? "Unsaved, Ctrl+S saves" : "Saved"}</span>}
              </>
            ) : <span className="muted">{root}</span>}
          </footer>
        </main>
      </div>
      {quick && <QuickOpen root={root} onClose={() => setQuick(false)} onPick={(p) => { setQuick(false); void openFile(p); }} />}
    </aside>
  );
}

const EditedList = memo(function EditedList({ edits, active, git, onOpen }: { edits: Edit[]; active: string | null; git: Record<string, string> | null; onOpen: (p: string) => void }) {
  // Only this list shows how long ago, and only while it has something in it.
  const [now, setNow] = useState(Date.now());
  const any = edits.length > 0;
  useEffect(() => {
    setNow(Date.now());
    if (!any) return;
    const t = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 5000);
    return () => clearInterval(t);
  }, [any, edits]);
  return (
    <div className="cv-section">
      <div className="cv-section-head">Edited <span className="count">{edits.length || ""}</span></div>
      {!any && <div className="cv-empty">Files agents change show up here as they're written.</div>}
      {edits.slice(0, 12).map((e) => (
        <button key={e.path} className={`cv-edit ${e.path === active ? "active" : ""}`} onClick={() => onOpen(e.path)}>
          {e.kind === "create" ? <FilePlus2 size={13} className="k-a" /> : e.kind === "remove" ? <X size={13} className="k-d" /> : <CircleDot size={13} className="k-m" />}
          <span className="cv-edit-name truncate">{base(e.path)}</span>
          <span className="cv-edit-dir truncate">{dirOf(e.path)}</span>
          {git && e.kind !== "remove" && !git[e.path] ? <span className="cv-edit-same" data-tip="Same as the last commit">no changes</span> : null}
          <span className="cv-edit-time">{ago(e.at, now)}</span>
        </button>
      ))}
    </div>
  );
});

const TreeLevel = memo(function TreeLevel({ rel, depth, tree, open, git, changedDirs, active, onToggle, onOpen }: {
  rel: string; depth: number; tree: Record<string, Entry[]>; open: Set<string>; git: Record<string, string>; changedDirs: Set<string>; active: string | null;
  onToggle: (p: string) => void; onOpen: (p: string) => void;
}) {
  const list = tree[rel];
  if (!list) return <div className="cv-row muted" style={{ paddingLeft: 10 + depth * 12 }}>Loading…</div>;
  return (
    <>
      {list.map((e) => {
        const st = git[e.path];
        return (
          <div key={e.path}>
            <button className={`cv-row ${e.path === active ? "active" : ""}`} style={{ paddingLeft: 8 + depth * 12 }} onClick={() => (e.dir ? onToggle(e.path) : onOpen(e.path))}>
              {e.dir ? <ChevronRight size={12} className={`cv-chev ${open.has(e.path) ? "open" : ""}`} /> : <span className="cv-chev-pad" />}
              {e.dir ? (open.has(e.path) ? <FolderOpen size={14} className="cv-folder" /> : <Folder size={14} className="cv-folder" />) : <FileIcon name={e.name} />}
              <span className={`truncate ${st ? `g-${STATUS_CLASS[st] ?? "m"}` : e.dir && changedDirs.has(e.path) ? "g-m" : ""}`}>{e.name}</span>
              {st && <span className={`cv-git g-${STATUS_CLASS[st] ?? "m"}`}>{st === "?" ? "U" : st}</span>}
            </button>
            {e.dir && open.has(e.path) && <TreeLevel rel={e.path} depth={depth + 1} tree={tree} open={open} git={git} changedDirs={changedDirs} active={active} onToggle={onToggle} onOpen={onOpen} />}
          </div>
        );
      })}
    </>
  );
});

function QuickOpen({ root, onClose, onPick }: { root: string; onClose: () => void; onPick: (p: string) => void }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  useEffect(() => { api.codeListFiles(root).then(setFiles).catch(() => setFiles([])); }, [root]);
  const results = useMemo(() => {
    if (!files) return [];
    if (!q) return files.slice(0, 60);
    return files.map((f) => ({ f, s: fuzzyScore(q, f) })).filter((x) => x.s >= 0).sort((a, b) => b.s - a.s).slice(0, 60).map((x) => x.f);
  }, [files, q]);
  return (
    <div className="cv-quick anim-pop" role="dialog" aria-label="Go to file">
      <div className="palette-input">
        <Search size={16} />
        <input autoFocus placeholder="Go to file…" value={q} spellCheck={false}
          onChange={(e) => { setQ(e.target.value); setSel(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(results.length - 1, v + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
            if (e.key === "Enter" && results[sel]) onPick(results[sel]);
            if (e.key === "Escape") { e.stopPropagation(); onClose(); }
          }} />
      </div>
      <div className="palette-list">
        {!files && <div className="palette-empty">Listing files…</div>}
        {files && !results.length && <div className="palette-empty">No matching files</div>}
        {results.map((f, i) => (
          <div key={f} className={`cmd-item ${i === sel ? "sel" : ""}`} onMouseMove={() => sel !== i && setSel(i)} onMouseDown={(e) => { e.preventDefault(); onPick(f); }}>
            <FileIcon name={base(f)} />
            <span className="ci-label">{base(f)}</span>
            <span className="ci-detail mono">{dirOf(f)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
