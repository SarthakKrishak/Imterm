import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, FolderPlus, GitBranch, GitCompareArrows, Plus } from "lucide-react";
import { useStore, setUi, activeSpace } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { agentInfo, POPULAR_AGENTS } from "@/lib/agents";
import { LocalModelChip } from "@/features/models/LocalModels";
import type { Provider } from "@/types";
import { AgentGlyph, ShellGlyph } from "@/ui/icons";
import { Kbd, Segmented, Switch } from "@/ui/primitives";

/** New session menu: agents, shells, a folder; where it runs and on which model. Fully keyboard-driven. */
export function Launcher() {
  const pos = useStore((s) => s.ui.launcher);
  if (!pos) return null;
  return <LauncherInner x={pos.x} y={pos.y} />;
}

interface Item { key: string; section: string; run: () => void; render: () => ReactNode }

function LauncherInner({ x, y }: { x: number; y: number }) {
  const shells = useStore((s) => s.profiles.shells);
  const agents = useStore((s) => s.profiles.agents);
  const isRepo = useStore((s) => !!s.git[s.activeSpaceId]?.isRepo);
  const spaceName = useStore((s) => activeSpace(s)?.name);
  const defaultProvider = useStore((s) => s.settings.defaultProvider);
  const orModel = useStore((s) => s.settings.openrouterModel);
  const localModel = useStore((s) => s.settings.ollamaModel);
  const [worktree, setWorktree] = useState(false);
  const [sel, setSel] = useState(0);
  const [provider, setProvider] = useState<Provider>(defaultProvider);
  const [orReady, setOrReady] = useState<boolean | null>(null);
  useEffect(() => { api.openrouterStatus().then((st) => setOrReady(st.configured)).catch(() => setOrReady(false)); }, []);
  const onOR = provider === "openrouter";
  const onLocal = provider === "ollama";
  const model = onLocal ? localModel : orModel;
  const blocked = (id: string) => (onOR && !A.OPENROUTER_AGENTS.includes(id)) || (onLocal && !A.LOCAL_AGENTS.includes(id));

  const items = useMemo<Item[]>(() => {
    const installed = agents.filter((a) => a.installed);
    const missing = agents.filter((a) => !a.installed);
    // Nothing installed yet: the best known ones, ready to install. The rest are in Settings.
    const shown = installed.length ? installed : missing.filter((a) => POPULAR_AGENTS.includes(a.id));
    const list: Item[] = shown.map((a) => ({
      key: `a:${a.id}`,
      section: "Agents",
      run: () => {
        if (blocked(a.id)) return;
        const opts = { provider, model: provider === "account" ? undefined : model };
        if (worktree && isRepo) A.newWorktreeAgent(a.id, undefined, opts);
        else A.launchAgent(a.id, opts);
      },
      render: () => (
        <>
          <AgentGlyph id={a.id} size={18} />
          <span className="mi-main">
            <span className="mi-title">{a.name}</span>
            <span className="mi-sub">{!a.installed ? "Click to install" : blocked(a.id) ? (onLocal ? "Can't run on local models" : "Not available on OpenRouter") : provider !== "account" ? `on ${model || (onLocal ? "a local model" : "OpenRouter")}` : agentInfo(a.id)?.by ?? a.command}</span>
          </span>
        </>
      ),
    }));
    if (missing.length > shown.filter((a) => !a.installed).length) {
      list.push({
        key: "more", section: "Agents", run: () => setUi({ launcher: null, settings: true, settingsSection: "agents" }),
        render: () => (<><Download size={16} /><span className="mi-main"><span className="mi-title muted">Install another agent…</span></span></>),
      });
    }
    shells.filter((sh) => sh.kind !== "ssh").forEach((sh, i) => list.push({
      key: `s:${sh.id}`, section: "Shells", run: () => A.openPane({ profileId: sh.id, where: "tab" }),
      render: () => (<><ShellGlyph kind={sh.kind} name={sh.name} size={18} /><span className="mi-main"><span className="mi-title">{sh.name}</span></span>{i === 0 && <span className="mi-trail"><Kbd keys="Ctrl+Shift+T" /></span>}</>),
    }));
    const hosts = shells.filter((sh) => sh.kind === "ssh");
    hosts.forEach((h) => list.push({
      key: `s:${h.id}`, section: "SSH", run: () => A.openPane({ profileId: h.id, where: "tab" }),
      render: () => (<><ShellGlyph kind="ssh" size={18} /><span className="mi-main"><span className="mi-title">{h.name}</span>{h.program !== h.name && <span className="mi-sub">{h.program}</span>}</span></>),
    }));
    list.push({
      key: "ssh-add", section: "SSH", run: () => setUi({ launcher: null, settings: true, settingsSection: "remote" }),
      render: () => (<><Plus size={17} /><span className="mi-main"><span className="mi-title muted">Add an SSH host…</span></span></>),
    });
    if (isRepo && installed.length >= 2) {
      list.push({
        key: "compare", section: "", run: () => setUi({ launcher: null, compareStart: useStore.getState().activeSpaceId }),
        render: () => (<><GitCompareArrows size={17} /><span className="mi-main"><span className="mi-title">Compare agents on one prompt…</span><span className="mi-sub">Each in its own worktree; keep the best result</span></span></>),
      });
    }
    list.push({
      key: "folder", section: "", run: () => { setUi({ launcher: null }); A.addSpaceFromDialog(); },
      render: () => (<><FolderPlus size={17} /><span className="mi-main"><span className="mi-title">Open folder as space…</span></span><span className="mi-trail"><Kbd keys="Ctrl+Shift+O" /></span></>),
    });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agents, shells, worktree, isRepo, provider, model]);

  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  const W = 360;
  const left = x ? Math.max(8, Math.min(x, window.innerWidth - W - 8)) : window.innerWidth / 2 - W / 2;
  const top = y || 52;
  let lastSection: string | null = null;

  return (
    <>
      <div className="scrim" onMouseDown={() => setUi({ launcher: null })} />
      <div
        ref={ref}
        tabIndex={-1}
        className="menu launcher anim-menu"
        style={{ left, top, width: W }}
        role="menu"
        aria-label="New session"
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => (v + 1) % items.length); }
          if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => (v - 1 + items.length) % items.length); }
          if (e.key === "Enter") items[sel]?.run();
          if (e.key === "Escape") setUi({ launcher: null });
        }}
      >
        {items.map((it, i) => {
          const head = it.section !== lastSection;
          lastSection = it.section;
          const a = agents.find((x) => `a:${x.id}` === it.key);
          const dim = !!a && (!a.installed || blocked(a.id));
          return (
            <Fragment key={it.key}>
              {head && i > 0 && <div className="menu-sep" />}
              {head && it.section && <div className="menu-label">{it.section}</div>}
              <button className={`menu-item ${sel === i ? "sel" : ""} ${dim ? "dim" : ""}`} onMouseEnter={() => setSel(i)} onClick={it.run} role="menuitem">
                {it.render()}
              </button>
            </Fragment>
          );
        })}
        <div className="launcher-run">
          <span className="lr-label">Run on</span>
          <Segmented<Provider>
            value={provider}
            onChange={(v) => {
              if (v === "openrouter" && orReady === false) {
                setUi({ launcher: null, settings: true, settingsSection: "models" });
                return;
              }
              setProvider(v);
            }}
            options={[{ value: "account", label: "Account" }, { value: "openrouter", label: "OpenRouter" }, { value: "ollama", label: "Local" }]}
          />
          {onOR && (
            <button className="model-chip" onClick={() => setUi({ modelPicker: true })}>
              <span>{model || "Choose model"}</span> <ChevronDown size={12} />
            </button>
          )}
          {onLocal && <LocalModelChip />}
        </div>
        <div className="launcher-foot">
          <span className="lf-where">Starts in <b>{spaceName}</b></span>
          <label className={isRepo ? "" : "disabled"} data-tip={isRepo ? undefined : "This space isn't a git repository"}>
            <GitBranch size={14} />
            <span>Worktree</span>
            <Switch on={worktree && isRepo} disabled={!isRepo} onChange={setWorktree} label="Start in a new git worktree" />
          </label>
        </div>
      </div>
    </>
  );
}
