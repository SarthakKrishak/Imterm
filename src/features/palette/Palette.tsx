import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { previewSpace } from "@/lib/preview";
import { CornerDownLeft, Download, GitBranch, GitCompareArrows, Globe, Lightbulb, MessageSquare, RefreshCw, Search, Sparkles, SquareTerminal, Stethoscope, TextCursorInput } from "lucide-react";
import { sendFeedback } from "@/lib/feedback";
import { useStore, setUi, get, agentName } from "@/state/store";
import * as A from "@/state/actions";
import { BINDINGS, keyFor } from "@/app/keys";
import * as reg from "@/terminal/registry";
import { cleanTitle, fuzzyScore } from "@/lib/util";
import { AgentGlyph, ShellGlyph, SpaceDot } from "@/ui/icons";
import { Kbd, STATE_LABEL } from "@/ui/primitives";
import { useProgressive } from "@/ui/useProgressive";

interface Cmd { id: string; label: string; detail?: string; keys?: string; searchOnly?: boolean; group: string; icon: ReactNode; run: () => void }

const GROUP_ORDER = ["Agents", "Start", "Spaces", "Commands"];

export function Palette() {
  const open = useStore((s) => s.ui.palette);
  if (!open) return null;
  return <PaletteInner />;
}

function buildCommands(): Cmd[] {
  const s = get();
  const list: Cmd[] = [];
  for (const p of Object.values(s.panes)) {
    if (!p.agentId) continue;
    const name = agentName(s, p) ?? "";
    const sp = s.spaces.find((x) => x.id === p.spaceId)?.name ?? "";
    list.push({ id: `go:${p.id}`, group: "Agents", label: cleanTitle(p.title) || name, detail: `${name} · ${sp} · ${STATE_LABEL[p.state] || "Idle"}`, icon: <AgentGlyph id={p.agentId} />, run: () => A.focusPane(p.id) });
  }
  for (const a of [...s.profiles.agents].sort((x, y) => Number(y.installed) - Number(x.installed))) {
    list.push({ id: `agent:${a.id}`, group: "Start", searchOnly: !a.installed, label: a.installed ? `New ${a.name} session` : `Install ${a.name}`, icon: <AgentGlyph id={a.id} />, run: () => A.launchAgent(a.id) });
  }
  for (const a of s.profiles.agents.filter((x) => x.installed && A.OPENROUTER_AGENTS.includes(x.id))) {
    list.push({ id: `or:${a.id}`, group: "Start", label: `New ${a.name} on OpenRouter`, detail: s.settings.openrouterModel || "choose a model", icon: <AgentGlyph id={a.id} />, run: () => A.launchAgent(a.id, { provider: "openrouter" }) });
  }
  for (const sh of s.profiles.shells) {
    list.push({ id: `shell:${sh.id}`, group: "Start", label: sh.kind === "ssh" ? `Connect to ${sh.name}` : `New ${sh.name} tab`, detail: sh.kind === "ssh" ? `SSH, ${sh.program}` : undefined, icon: <ShellGlyph kind={sh.kind} name={sh.name} />, run: () => A.openPane({ profileId: sh.id, where: "tab" }) });
  }
  for (const a of s.profiles.agents.filter((x) => x.installed)) {
    list.push({ id: `wt:${a.id}`, group: "Start", label: `New ${a.name} in a git worktree…`, icon: <GitBranch size={16} />, run: () => A.newWorktreeAgent(a.id) });
  }
  list.push({
    id: "preview", group: "Start", label: "Preview your app", detail: "Pick elements for the agent", icon: <Globe size={16} />,
    run: () => void previewSpace(s.activeSpaceId),
  });
  if (s.git[s.activeSpaceId]?.isRepo) {
    list.push({ id: "compare", group: "Start", label: "Compare agents on one prompt…", detail: "Each in its own git worktree", icon: <GitCompareArrows size={16} />, run: () => setUi({ compareStart: s.activeSpaceId }) });
  }
  for (const sp of s.spaces) list.push({ id: `space:${sp.id}`, group: "Spaces", label: sp.name, detail: sp.path, icon: <SpaceDot color={sp.color} size={9} />, run: () => A.selectSpace(sp.id) });
  const seen = new Set<string>();
  for (const b of BINDINGS) {
    if (seen.has(b.label)) continue;
    seen.add(b.label);
    list.push({ id: `cmd:${b.label}`, group: "Commands", label: b.label, keys: keyFor(b.label), icon: <SquareTerminal size={16} />, run: () => b.run(get().focusedPaneId ?? undefined) });
  }
  const extra: [string, ReactNode, () => void][] = [
    ["Add an SSH host…", <ShellGlyph kind="ssh" />, () => setUi({ settings: true, settingsSection: "remote" })],
    ["Install another agent…", <Download size={16} />, () => setUi({ settings: true, settingsSection: "agents" })],
    ["What's new", <Sparkles size={16} />, () => setUi({ whatsNew: true })],
    ["Re-detect shells and agents", <RefreshCw size={16} />, () => A.reloadProfiles()],
    ["Run diagnostics", <Stethoscope size={16} />, () => setUi({ diagnostics: true, settings: false })],
    ["Send feedback (report a bug)", <MessageSquare size={16} />, () => void sendFeedback("bug")],
    ["Suggest a feature", <Lightbulb size={16} />, () => void sendFeedback("idea")],
    ["Rename current tab…", <TextCursorInput size={16} />, () => { const t = get().spaces.find((x) => x.id === get().activeSpaceId)?.activeTabId; if (t) A.renameTab(t); }],
    ["Rename current space…", <TextCursorInput size={16} />, () => A.renameSpace(get().activeSpaceId)],
    ["Restart current pane", <RefreshCw size={16} />, () => { const id = get().focusedPaneId; if (id) reg.restart(id); }],
  ];
  for (const [label, icon, run] of extra) list.push({ id: `x:${label}`, group: "Commands", label, icon, run });
  return list;
}

function PaletteInner() {
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const cmds = useMemo(buildCommands, []);

  const results = useMemo(() => {
    // Agents you don't have come up when searched for; the plain list has "Install another agent…".
    if (!q) return cmds.filter((c) => !c.searchOnly).sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
    return cmds
      .map((c) => ({ c, score: fuzzyScore(q, `${c.label} ${c.detail ?? ""}`) }))
      .filter((x) => x.score >= 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 50)
      .map((x) => x.c);
  }, [q, cmds]);

  const shown = useProgressive(results);
  useEffect(() => {
    if (sel > 0) listRef.current?.querySelector(".cmd-item.sel")?.scrollIntoView({ block: "nearest" });
  }, [sel]);

  const run = (c?: Cmd) => {
    if (!c) return;
    setUi({ palette: false });
    // Run after the palette is gone so focus lands where the command puts it.
    setTimeout(c.run, 0);
  };

  let lastGroup = "";
  return (
    <>
      <div className="scrim dim" onMouseDown={() => setUi({ palette: false })} />
      <div className="palette anim-pop" role="dialog" aria-label="Command palette">
        <div className="palette-input">
          <Search size={18} />
          <input
            ref={inputRef}
            placeholder="Search agents, spaces and commands"
            value={q}
            spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(results.length - 1, v + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
              if (e.key === "Enter") run(results[sel]);
              if (e.key === "Escape") setUi({ palette: false });
            }}
          />
          <Kbd keys="Esc" />
        </div>
        <div className="palette-list" ref={listRef} role="listbox">
          {shown.map((c, i) => {
            const header = !q && c.group !== lastGroup ? c.group : null;
            lastGroup = c.group;
            return (
              <Fragment key={c.id}>
                {header && <div className="palette-group">{header}</div>}
                <div role="option" aria-selected={i === sel} className={`cmd-item ${i === sel ? "sel" : ""}`} onMouseMove={() => sel !== i && setSel(i)} onMouseDown={(e) => { e.preventDefault(); run(c); }}>
                  <span className="ci-icon">{c.icon}</span>
                  <span className="ci-label">{c.label}</span>
                  <span className="ci-detail">{c.detail}</span>
                  {c.keys ? <Kbd keys={c.keys} /> : <CornerDownLeft size={14} className="ci-enter" />}
                </div>
              </Fragment>
            );
          })}
          {!results.length && <div className="palette-empty">No results for “{q}”</div>}
        </div>
        <div className="palette-foot">
          <span><Kbd keys="ArrowUp" /><Kbd keys="ArrowDown" /> Navigate</span>
          <span><Kbd keys="Enter" /> Run</span>
          <span className="pf-fill" />
          <span className="num">{results.length} result{results.length === 1 ? "" : "s"}</span>
        </div>
      </div>
    </>
  );
}
