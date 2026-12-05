import { useEffect, useMemo, useRef, useState } from "react";
import { ClipboardList, Copy, CornerDownLeft, Monitor, Pin, PinOff, Search, ShieldCheck, Trash2, X } from "lucide-react";
import { useStore, setUi, get, toast } from "@/state/store";
import * as reg from "@/terminal/registry";
import { clearClips, clipMeta, clipTitle, copyClip, removeClip, togglePin } from "@/lib/clip";
import { elapsed, fuzzyScore } from "@/lib/util";
import type { ClipItem } from "@/types";
import { Logo } from "@/ui/icons";
import { EmptyState, IconButton, Kbd } from "@/ui/primitives";

function pasteInto(text: string) {
  const id = get().focusedPaneId;
  if (!id) return toast("No terminal focused — Click a pane, then paste again.", "error");
  reg.pasteText(id, text);
  setTimeout(() => reg.focus(id), 0);
}

function filterClips(items: ClipItem[], q: string) {
  if (!q) return items;
  return items
    .map((c) => ({ c, s: fuzzyScore(q, c.text.slice(0, 2000)) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s)
    .map((x) => x.c);
}

const SourceIcon = ({ s }: { s: ClipItem["source"] }) =>
  s === "imterm"
    ? <span className="clip-src" data-tip="Copied in Imterm"><Logo size={12} /></span>
    : <span className="clip-src" data-tip="Copied in another app"><Monitor size={13} /></span>;

const confirmClear = () =>
  setUi({ prompt: { title: "Clear clipboard history?", message: "Pinned items are kept. This can't be undone.", confirmOnly: true, danger: true, confirmLabel: "Clear history", onSubmit: () => clearClips(true) } });

/** Docked panel: browse, search, pin and reuse everything you've copied. */
export function ClipboardPanel() {
  const open = useStore((s) => s.ui.clipboard);
  if (!open) return null;
  return <PanelInner />;
}

function PanelInner() {
  const clips = useStore((s) => s.clips);
  const enabled = useStore((s) => s.settings.clipboardHistory);
  const [q, setQ] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 15000);
    return () => clearInterval(t);
  }, []);
  const list = useMemo(() => filterClips(clips, q), [clips, q]);
  return (
    <aside className="panel anim-panel" aria-label="Clipboard history">
      <div className="panel-head">
        <div className="ph-titles">
          <div className="panel-title">Clipboard</div>
          <div className="panel-sub">{clips.length} item{clips.length === 1 ? "" : "s"} · stored on this PC only</div>
        </div>
        <IconButton size="sm" tip="Clear history (keeps pinned)" onClick={confirmClear} disabled={!clips.length}><Trash2 size={14} /></IconButton>
        <IconButton size="sm" tip="Close|Ctrl+Shift+Y" onClick={() => setUi({ clipboard: false })}><X size={15} /></IconButton>
      </div>
      <div className="panel-toolbar">
        <div className="field-search">
          <Search size={14} />
          <input placeholder="Search history" value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} />
        </div>
      </div>
      <div className="panel-body">
        {!enabled && <div className="panel-note">Clipboard history is off. Turn it on in Settings → Clipboard.</div>}
        {!list.length && (
          <EmptyState icon={<ClipboardList size={18} />} title={clips.length ? "No matches" : "Nothing copied yet"}>
            {clips.length ? "Try a different search." : "Text you copy in Imterm or any other app shows up here. Press Ctrl+Shift+H in a terminal to paste any of it."}
          </EmptyState>
        )}
        {list.map((c) => (
          <div key={c.id} className={`clip-item ${c.pinned ? "pinned" : ""}`} onDoubleClick={() => pasteInto(c.text)}>
            <div className="clip-top">
              <SourceIcon s={c.source} />
              <span className="clip-meta">{clipMeta(c.text)} · {elapsed(c.at, now)} ago</span>
              {c.pinned && <Pin size={12} className="clip-pin" />}
              <span className="clip-actions">
                <IconButton size="xs" tip="Paste into terminal" onClick={() => pasteInto(c.text)}><CornerDownLeft size={13} /></IconButton>
                <IconButton size="xs" tip="Copy" onClick={() => copyClip(c.text).then(() => toast("Copied", "success"))}><Copy size={13} /></IconButton>
                <IconButton size="xs" tip={c.pinned ? "Unpin" : "Pin"} onClick={() => togglePin(c.id)}>{c.pinned ? <PinOff size={13} /> : <Pin size={13} />}</IconButton>
                <IconButton size="xs" tip="Delete" onClick={() => removeClip(c.id)}><X size={13} /></IconButton>
              </span>
            </div>
            <pre className="clip-text">{c.text.length > 600 ? c.text.slice(0, 600) + "…" : c.text}</pre>
          </div>
        ))}
      </div>
      <div className="panel-foot"><ShieldCheck size={13} /> Passwords, tokens and keys are never recorded.</div>
    </aside>
  );
}

/** Quick picker (Ctrl+Shift+H): type to filter, Enter pastes into the focused terminal. */
export function ClipPicker() {
  const open = useStore((s) => s.ui.clipPicker);
  if (!open) return null;
  return <PickerInner />;
}

function PickerInner() {
  const clips = useStore((s) => s.clips);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const list = useMemo(() => filterClips(clips, q).slice(0, 60), [clips, q]);
  const current = list[sel];
  useEffect(() => {
    listRef.current?.querySelector(".cmd-item.sel")?.scrollIntoView({ block: "nearest" });
  }, [sel]);
  const close = () => setUi({ clipPicker: false });
  return (
    <>
      <div className="scrim dim" onMouseDown={close} />
      <div className="palette wide anim-pop" role="dialog" aria-label="Clipboard history">
        <div className="palette-input">
          <ClipboardList size={18} />
          <input
            ref={inputRef}
            placeholder="Search clipboard history"
            value={q}
            spellCheck={false}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setSel((v) => Math.min(list.length - 1, v + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setSel((v) => Math.max(0, v - 1)); }
              if (e.key === "Enter" && current) {
                close();
                if (e.ctrlKey) copyClip(current.text).then(() => toast("Copied", "success"));
                else pasteInto(current.text);
              }
              if (e.key === "Escape") close();
            }}
          />
          <Kbd keys="Esc" />
        </div>
        <div className="clip-split">
          <div className="palette-list" ref={listRef}>
            {list.map((c, i) => (
              <div key={c.id} className={`cmd-item ${i === sel ? "sel" : ""}`} onMouseMove={() => sel !== i && setSel(i)} onMouseDown={(e) => { e.preventDefault(); close(); pasteInto(c.text); }}>
                <span className="ci-icon"><SourceIcon s={c.source} /></span>
                <span className="ci-label">{clipTitle(c.text) || "(whitespace)"}</span>
                {c.pinned && <Pin size={12} className="clip-pin" />}
                <span className="ci-detail right num">{elapsed(c.at)}</span>
              </div>
            ))}
            {!list.length && <div className="palette-empty">{clips.length ? `No matches for “${q}”` : "Nothing copied yet."}</div>}
          </div>
          <pre className="clip-preview">{current ? current.text.slice(0, 4000) : ""}</pre>
        </div>
        <div className="palette-foot">
          <span><Kbd keys="Enter" /> Paste into terminal</span>
          <span><Kbd keys="Ctrl+Enter" /> Copy</span>
          <span className="pf-fill" />
          <span>{current ? clipMeta(current.text) : ""}</span>
        </div>
      </div>
    </>
  );
}
