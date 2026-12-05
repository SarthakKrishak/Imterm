import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { setUi } from "@/state/store";
import * as reg from "@/terminal/registry";
import { IconButton } from "@/ui/primitives";

export function FindBar({ paneId }: { paneId: string }) {
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ index: number; count: number } | null>(null);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    ref.current?.focus();
    return reg.onSearchResults(paneId, (index, count) => setRes({ index, count }));
  }, [paneId]);
  const close = () => {
    reg.clearSearch(paneId);
    setUi({ search: null });
    reg.focus(paneId);
  };
  const miss = !!q && res?.count === 0;
  return (
    <div className={`findbar ${miss ? "miss" : ""}`} onMouseDown={(e) => e.stopPropagation()}>
      <Search size={14} />
      <input
        ref={ref}
        value={q}
        placeholder="Find in terminal"
        spellCheck={false}
        onChange={(e) => {
          setQ(e.target.value);
          if (e.target.value) reg.findNext(paneId, e.target.value);
          else { reg.clearSearch(paneId); setRes(null); }
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          if (e.key === "Enter") reg.findNext(paneId, q, e.shiftKey);
        }}
      />
      <span className="fb-count">{q ? (res ? (res.count ? `${res.index + 1} of ${res.count}` : "No results") : "") : ""}</span>
      <IconButton size="xs" tip="Previous|Shift+Enter" onClick={() => reg.findNext(paneId, q, true)} disabled={!q}><ArrowUp size={14} /></IconButton>
      <IconButton size="xs" tip="Next|Enter" onClick={() => reg.findNext(paneId, q)} disabled={!q}><ArrowDown size={14} /></IconButton>
      <IconButton size="xs" tip="Close|Esc" onClick={close}><X size={14} /></IconButton>
    </div>
  );
}
