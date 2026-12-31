import { useEffect, useMemo, useRef, useState } from "react";
import { BookmarkPlus, ChevronDown, Send, X } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { useStore, setUi, get, agentName, toast } from "@/state/store";
import * as reg from "@/terminal/registry";
import { addSnippet, removeSnippet } from "@/lib/snippets";
import { cleanTitle } from "@/lib/util";
import { sendUnlessAsking } from "@/lib/review";
import { AgentGlyph } from "@/ui/icons";
import { Button, IconButton, Kbd, Status } from "@/ui/primitives";

/**
 * Prompt composer: write once, send to one or many agents (compare Claude and Codex on
 * the same task, or brief a whole space). Text goes in as a bracketed paste, then Enter.
 */
export function Composer() {
  const open = useStore((s) => s.ui.composer);
  if (!open) return null;
  return <ComposerInner />;
}

function ComposerInner() {
  const agents = useStore(useShallow((s) => Object.values(s.panes).filter((p) => p.agentId && p.ptyId != null)));
  const focused = useStore((s) => s.focusedPaneId);
  const spaceId = useStore((s) => s.activeSpaceId);
  const snippets = useStore((s) => s.snippets);
  const [text, setText] = useState("");
  const [targets, setTargets] = useState<string[]>([]);
  const [snipOpen, setSnipOpen] = useState(false);
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    ref.current?.focus();
    const f = focused && agents.find((a) => a.id === focused);
    setTargets(f ? [f.id] : agents.filter((a) => a.spaceId === spaceId).map((a) => a.id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Grow with the text, up to the CSS max-height.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const valid = useMemo(() => targets.filter((t) => agents.some((a) => a.id === t)), [targets, agents]);
  const toggle = (id: string) => setTargets((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]));
  const close = () => {
    setUi({ composer: false });
    const id = get().focusedPaneId;
    if (id) setTimeout(() => reg.focus(id), 0);
  };

  const send = () => {
    const body = text.trim();
    if (!body || !valid.length) return;
    sendUnlessAsking(valid, () => {
      for (const id of valid) reg.submit(id, body);
      toast(valid.length === 1 ? "Prompt sent" : `Prompt sent to ${valid.length} agents`, "success");
      setText("");
      if (valid.length === 1) close();
    });
  };

  const s = get();
  return (
    <div className="composer anim-up" role="dialog" aria-label="Prompt composer">
      <div className="composer-head">
        <span className="ch-label">To</span>
        <div className="composer-targets">
          {agents.length === 0 && <span className="muted">No running agents. Start one from New session.</span>}
          {agents.map((a) => {
            const on = valid.includes(a.id);
            const name = agentName(s, a) ?? "";
            const task = cleanTitle(a.title);
            const space = s.spaces.find((x) => x.id === a.spaceId)?.name;
            return (
              <button key={a.id} className={`target-chip ${on ? "on" : ""}`} onClick={() => toggle(a.id)} data-tip={`${task ? task + " · " : ""}${space}`}>
                <AgentGlyph id={a.agentId} size={13} />
                <span>{task && task !== name ? task : name}</span>
                <Status state={a.state} size={6} />
              </button>
            );
          })}
          {agents.length > 1 && (
            <button className="target-chip ghost" onClick={() => setTargets(valid.length === agents.length ? [] : agents.map((a) => a.id))}>
              {valid.length === agents.length ? "Clear" : "All agents"}
            </button>
          )}
        </div>
        <div className="composer-tools">
          <div className="snip-wrap">
            <Button size="sm" variant="ghost" onClick={() => setSnipOpen(!snipOpen)}>Snippets <ChevronDown size={13} /></Button>
            {snipOpen && (
              <div className="menu snip-menu anim-menu">
                {snippets.map((sn) => (
                  <div key={sn.id} className="menu-item" onClick={() => { setText((t) => (t ? t + "\n" : "") + sn.text); setSnipOpen(false); ref.current?.focus(); }}>
                    <span className="mi-main"><span className="mi-title">{sn.name}</span><span className="mi-sub">{sn.text}</span></span>
                    <IconButton size="xs" tip="Delete snippet" onClick={(e) => { e.stopPropagation(); removeSnippet(sn.id); }}><X size={12} /></IconButton>
                  </div>
                ))}
                {!snippets.length && <div className="menu-label">No snippets yet</div>}
                <div className="menu-sep" />
                <button className="menu-item" disabled={!text.trim()} onClick={() => {
                  setSnipOpen(false);
                  setUi({ prompt: { title: "Save as snippet", placeholder: "Name, e.g. Review my changes", confirmLabel: "Save snippet", onSubmit: (n) => n.trim() && addSnippet(n, text.trim()) } });
                }}>
                  <BookmarkPlus size={15} /><span className="mi-main"><span className="mi-title">Save current prompt…</span></span>
                </button>
              </div>
            )}
          </div>
          <IconButton size="sm" tip="Close|Esc" onClick={close}><X size={15} /></IconButton>
        </div>
      </div>
      <div className="composer-body">
        <textarea
          ref={ref}
          value={text}
          rows={2}
          spellCheck={false}
          placeholder={valid.length > 1 ? `Write a prompt for ${valid.length} agents…` : "Write a prompt…"}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && e.ctrlKey) { e.preventDefault(); send(); }
            if (e.key === "Escape") { e.preventDefault(); close(); }
          }}
        />
        <div className="composer-send">
          <Kbd keys="Ctrl+Enter" />
          <Button variant="primary" size="sm" onClick={send} disabled={!text.trim() || !valid.length} icon={<Send size={13} />}>
            {valid.length > 1 ? `Send to ${valid.length}` : "Send"}
          </Button>
        </div>
      </div>
    </div>
  );
}
