import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Check, ExternalLink, FolderOpen, Loader2, Plus, RefreshCw, Search, ShieldAlert, Sparkles, Trash2, X } from "lucide-react";
import { api } from "@/lib/api";
import { expectSkill, markSkillsSeen, reloadSkills, useSkills } from "@/lib/skills";
import { activeSpace, setUi, toast, useStore } from "@/state/store";
import { IconButton, Segmented } from "@/ui/primitives";
import type { FoundSkill, InstalledSkill, SkillPreview } from "@/types";
import { CATEGORIES, POPULAR } from "./popular";
import "@/styles/skills.css";

// Skills: what Claude Code has installed (yours, this project's, plugins', claude.ai's), the
// popular ones, and a live search of skills.sh. "Add" copies a skill's folder from GitHub into
// your skills folder (backend: src-tauri/src/skills.rs).

type Tab = "installed" | "discover";
type Card = { source: string; skillId: string; title: string; description?: string; installs: number };

const fmt = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));
const kb = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** The folder name the backend gives a skill (skills.rs `folder_name`). */
const onGitHub = (c: { source: string }) => /^[\w.-]+\/[\w.-]+$/.test(c.source);
const folderOf = (name: string) => name.trim().toLowerCase().replace(/[^a-z0-9_]/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");

// Kept for the session: going back to a search or a skill you looked at is instant, and
// costs no request (GitHub allows anonymous callers 60 an hour).
const searchCache = new Map<string, FoundSkill[]>();
const previewCache = new Map<string, SkillPreview>();
let lastTab: Tab | null = null;

export default function Skills() {
  const installed = useSkills((s) => s.list);
  const fresh = useSkills((s) => s.fresh);
  // What you have comes first; with nothing installed yet, start where you can add some.
  const [tab, setTabState] = useState<Tab>(() => lastTab ?? (installed && !installed.length ? "discover" : "installed"));
  const setTab = (t: Tab) => { lastTab = t; setTabState(t); };
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoundSkill[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("All");
  const [adding, setAdding] = useState<Record<string, boolean>>({});
  const [preview, setPreview] = useState<{ card: Card; data?: SkillPreview; error?: string } | null>(null);
  const space = useStore((s) => activeSpace(s));
  const project = space?.path;

  // Esc in the search box (fields don't go through the app's shortcuts): close the preview,
  // then the page.
  const previewOpen = !!preview;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || useStore.getState().ui.prompt) return;
      if (!(e.target as HTMLElement)?.closest?.(".skills input")) return;
      e.preventDefault();
      if (previewOpen) setPreview(null);
      else setUi({ skills: false });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewOpen]);

  const reload = useCallback(() => { void reloadSkills(); }, []);
  useEffect(() => {
    reload();
    return () => markSkillsSeen(); // "New" marks last until you leave the page
  }, [reload, project]);

  // Search as you type, a moment after you stop.
  const seq = useRef(0);
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) { setResults(null); setSearchError(null); setSearching(false); return; }
    const my = ++seq.current;
    const hit = searchCache.get(q.toLowerCase());
    if (hit) { setResults(hit); setSearchError(null); setSearching(false); return; }
    setSearching(true);
    const t = setTimeout(() => {
      api.skillsSearch(q)
        .then((r) => {
          if (searchCache.size > 60) searchCache.clear();
          searchCache.set(q.toLowerCase(), r);
          if (my === seq.current) { setResults(r); setSearchError(null); }
        })
        .catch((e) => { if (my === seq.current) { setResults([]); setSearchError(String(e)); } })
        .finally(() => { if (my === seq.current) setSearching(false); });
    }, 200);
    return () => clearTimeout(t);
  }, [query]);

  const mine = useMemo(() => new Set((installed ?? []).filter((s) => s.scope === "personal").flatMap((s) => [folderOf(s.name), folderOf(s.path.split(/[\\/]/).pop() ?? "")])), [installed]);
  const isAdded = (c: Card) => mine.has(folderOf(c.skillId));
  const key = (c: Card) => `${c.source}/${c.skillId}`;

  const add = async (c: Card, commit: string) => {
    setAdding((a) => ({ ...a, [key(c)]: true }));
    try {
      expectSkill(c.skillId);
      const s = await api.skillsInstall(c.source, c.skillId, commit);
      expectSkill(s.name);
      toast(`Added ${s.name} — Claude Code can use it in new sessions, in every project.`, "success");
      reload();
      setPreview((p) => (p && key(p.card) === key(c) && p.data ? { ...p, data: { ...p.data, installed: true } } : p));
    } catch (e) {
      previewCache.delete(key(c));
      toast(`Couldn't add ${c.title} — ${e}`, "error");
    } finally {
      setAdding((a) => ({ ...a, [key(c)]: false }));
    }
  };

  const open = (c: Card) => {
    const cached = previewCache.get(key(c));
    setPreview({ card: c, data: cached });
    if (cached) return;
    api.skillsPreview(c.source, c.skillId)
      .then((data) => {
        if (previewCache.size > 40) previewCache.clear();
        previewCache.set(key(c), data);
        setPreview((p) => (p && key(p.card) === key(c) ? { card: c, data } : p));
      })
      .catch((e) => setPreview((p) => (p && key(p.card) === key(c) ? { card: c, error: String(e) } : p)));
  };

  const remove = (s: InstalledSkill) => {
    setUi({
      prompt: {
        title: `Remove ${s.name}?`,
        message: "Its folder goes to the Recycle Bin, so you can restore it from there. Claude Code stops using it in new sessions.",
        confirmOnly: true, danger: true, confirmLabel: "Remove",
        onSubmit: () => {
          api.skillsRemove(s.path).then(() => { toast(`Removed ${s.name}`, "success"); reload(); }).catch((e) => toast(`Couldn't remove ${s.name} — ${e}`, "error"));
        },
      },
    });
  };

  const cards: Card[] = results
    ? results.map((r) => ({ source: r.source, skillId: r.skillId, title: r.name, installs: r.installs }))
    : POPULAR.filter((p) => category === "All" || p.category === category).sort((a, b) => b.installs - a.installs);
  const counts = { installed: installed?.length ?? 0 };

  return (
    <div className="skills anim-fade" role="dialog" aria-label="Skills">
      <div className="ov-head">
        <Sparkles size={16} className="sk-logo" />
        <div className="ov-title">Skills</div>
        <div className="ov-stats">Instructions and tools Claude Code loads when a task needs them</div>
        <span className="ov-fill" />
        <Segmented value={tab} onChange={setTab} options={[{ value: "installed", label: "Installed", count: counts.installed }, { value: "discover", label: "Discover" }]} />
        <IconButton tip="Close|Esc" onClick={() => setUi({ skills: false })}><X size={16} /></IconButton>
      </div>

      <div className="sk-main">
        {tab === "discover" ? (
          <div className="sk-col">
            <div className="sk-search">
              <Search size={15} />
              <input className="sk-search-input" autoFocus placeholder="Search thousands of skills on skills.sh…" value={query} onChange={(e) => setQuery(e.target.value)} spellCheck={false} />
              {searching && <Loader2 size={14} className="spin" />}
              {query && !searching && <IconButton size="xs" tip="Clear" onClick={() => setQuery("")}><X size={13} /></IconButton>}
            </div>
            {!results && (
              <div className="sk-cats">
                <span className="sk-section">Popular</span>
                {CATEGORIES.map((c) => <button key={c} className={`sk-cat ${category === c ? "on" : ""}`} onClick={() => setCategory(c)}>{c}</button>)}
              </div>
            )}
            {results && <div className="sk-cats"><span className="sk-section">{searchError ? "Search failed" : `${results.length} result${results.length === 1 ? "" : "s"} for “${query.trim()}”`}</span></div>}
            {searchError && <div className="sk-note err">{searchError}</div>}
            <div className="sk-grid">
              {cards.map((c) => {
                const added = isAdded(c);
                const busy = adding[key(c)];
                return (
                  <div key={key(c)} className={`sk-card ${preview && key(preview.card) === key(c) ? "on" : ""}`} onClick={() => open(c)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && open(c)}>
                    <div className="sk-card-top">
                      <span className="sk-name">{c.title}</span>
                      <span className="sk-installs" data-tip="Installs on skills.sh">{fmt(c.installs)}</span>
                    </div>
                    <div className="sk-source">{c.source}</div>
                    {c.description && <div className="sk-desc">{c.description}</div>}
                    <div className="sk-card-foot">
                      {added ? (
                        <span className="sk-added"><Check size={13} /> Added</span>
                      ) : !onGitHub(c) ? (
                        <button className="btn btn-ghost btn-sm" data-tip="Not on GitHub, so Termium can't add it. See how on skills.sh." onClick={(e) => { e.stopPropagation(); void openUrl(`https://skills.sh/${c.source}/${c.skillId}`); }}>
                          <ExternalLink size={13} />skills.sh
                        </button>
                      ) : (
                        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={(e) => { e.stopPropagation(); open(c); }}>
                          {busy ? <Loader2 size={13} className="spin" /> : <Plus size={13} />}{busy ? "Adding…" : "Review"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
              {results && !results.length && !searchError && !searching && <div className="sk-note">No skills match that. Try another word.</div>}
            </div>
            <div className="sk-foot">Skills are made by their publishers, not by Termium or Anthropic. Look at one before you add it: open it to read its instructions and see whether it brings scripts.</div>
          </div>
        ) : (
          <InstalledList list={installed} fresh={fresh} spaceName={space?.name} onRemove={remove} onReload={reload} onDiscover={() => setTab("discover")} />
        )}

        {preview && tab === "discover" && (
          <aside className="sk-preview anim-fade">
            <div className="sk-pv-head">
              <div className="sk-pv-title">{preview.data?.name ?? preview.card.title}</div>
              <IconButton size="sm" tip="Close" onClick={() => setPreview(null)}><X size={14} /></IconButton>
            </div>
            <div className="sk-pv-source">
              <button className="sk-link" onClick={() => void openUrl(preview.data?.url ?? `https://github.com/${preview.card.source}`)}>{preview.card.source}<ExternalLink size={11} /></button>
              {preview.data && <span>· {preview.data.files} file{preview.data.files === 1 ? "" : "s"} · {kb(preview.data.bytes)}</span>}
            </div>
            {!preview.data && !preview.error && <div className="sk-note"><Loader2 size={14} className="spin" /> Fetching from GitHub…</div>}
            {preview.error && <div className="sk-note err">{preview.error}</div>}
            {preview.data && (
              <>
                {preview.data.description && <p className="sk-pv-desc">{preview.data.description}</p>}
                <div className="sk-note">Available to Claude Code in every project. Review the source and instructions before adding.</div>
                {preview.data.hasScripts && (
                  <div className="sk-warn"><ShieldAlert size={14} /> Brings scripts that Claude Code may run. Add it only if you trust {preview.card.source.split("/")[0]}.</div>
                )}
                <div className="sk-pv-actions">
                  {preview.data.installed || isAdded(preview.card) ? (
                    <span className="sk-added"><Check size={13} /> Added to your skills</span>
                  ) : (
                    <button className="btn btn-primary btn-sm" disabled={adding[key(preview.card)]} onClick={() => preview.data && void add(preview.card, preview.data.commit)}>
                      {adding[key(preview.card)] ? <Loader2 size={13} className="spin" /> : <Plus size={13} />} Add skill
                    </button>
                  )}
                </div>
                <div className="sk-label">SKILL.md</div>
                <pre className="sk-md">{preview.data.content}</pre>
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

const SCOPES: { scope: InstalledSkill["scope"]; title: string; note: string }[] = [
  { scope: "personal", title: "Yours", note: "In every project" },
  { scope: "project", title: "This project", note: "" },
  { scope: "plugin", title: "From plugins", note: "Managed with /plugin in Claude Code" },
  { scope: "claude.ai", title: "From claude.ai", note: "Synced from your claude.ai account" },
];

function InstalledList({ list, fresh, spaceName, onRemove, onReload, onDiscover }: {
  list: InstalledSkill[] | null; fresh: string[]; spaceName?: string; onRemove: (s: InstalledSkill) => void; onReload: () => void; onDiscover: () => void;
}) {
  const [filter, setFilter] = useState("");
  if (!list) return <div className="sk-col"><div className="sk-note"><Loader2 size={14} className="spin" /> Reading your skills…</div></div>;
  const f = filter.trim().toLowerCase();
  const shown = f ? list.filter((s) => s.name.toLowerCase().includes(f) || s.description.toLowerCase().includes(f) || (s.plugin ?? "").toLowerCase().includes(f)) : list;
  const isNew = new Set(fresh);
  // New ones first, so a skill you (or Claude) just made is the first thing you see.
  const ordered = [...shown].sort((a, b) => Number(isNew.has(b.path)) - Number(isNew.has(a.path)));
  return (
    <div className="sk-col">
      {list.length > 6 && (
        <div className="sk-search">
          <Search size={15} />
          <input className="sk-search-input" placeholder={`Filter your ${list.length} skills…`} value={filter} onChange={(e) => setFilter(e.target.value)} spellCheck={false} />
          {filter && <IconButton size="xs" tip="Clear" onClick={() => setFilter("")}><X size={13} /></IconButton>}
        </div>
      )}
      <div className="sk-cats">
        <span className="sk-section">{list.length} skill{list.length === 1 ? "" : "s"} Claude Code can use</span>
        <span className="sk-live" data-tip="Skills you add by hand, or that Claude Code or a plugin adds, show up here by themselves">Updates live</span>
        <span className="ov-fill" />
        <IconButton size="sm" tip="Refresh" onClick={onReload}><RefreshCw size={13} /></IconButton>
      </div>
      {!list.length && (
        <div className="sk-empty">
          <div>No skills yet. A skill teaches Claude Code how to do one kind of task: test-first coding, a design style, working with PDFs.</div>
          <button className="btn btn-secondary btn-sm" onClick={onDiscover}><Sparkles size={13} /> Browse popular skills</button>
        </div>
      )}
      {list.length > 0 && !shown.length && <div className="sk-note">No skill matches “{filter.trim()}”.</div>}
      <div className="sk-installed">
        {SCOPES.map(({ scope, title, note }) => {
          const items = ordered.filter((s) => s.scope === scope);
          if (!items.length) return null;
          return (
            <section key={scope} className="sk-group">
              <div className="sk-group-head">
                <span>{scope === "project" && spaceName ? `${title} · ${spaceName}` : title}</span>
                <span className="sk-group-note">{scope === "project" ? ".claude/skills" : note}</span>
              </div>
              {items.map((s) => (
                <div key={s.path} className={`sk-row ${isNew.has(s.path) ? "new" : ""}`}>
                  <div className="sk-row-main" data-tip={s.description ? `${s.name}|${s.description}` : undefined}>
                    <div className="sk-row-name">
                      {s.name}
                      {isNew.has(s.path) && <span className="sk-new">New</span>}
                      {s.plugin && <span className="sk-chip">{s.plugin}</span>}
                      {s.origin && <span className="sk-chip">{s.origin}</span>}
                    </div>
                    {s.description && <div className="sk-row-desc">{s.description}</div>}
                  </div>
                  <IconButton size="sm" tip="Open its folder" onClick={() => void api.openFolder(s.path)}><FolderOpen size={14} /></IconButton>
                  {s.removable && <IconButton size="sm" tip="Remove (to the Recycle Bin)" onClick={() => onRemove(s)}><Trash2 size={14} /></IconButton>}
                </div>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
