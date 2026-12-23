import { useEffect, useRef, useState } from "react";
import { Globe, X } from "lucide-react";
import { useStore } from "@/state/store";
import { api } from "@/lib/api";
import { detectUrls, lastPreviewUrl, openPreview, startPreviewListener } from "@/lib/preview";
import { Button, IconButton } from "@/ui/primitives";

/** Status bar: open your running app in the preview window, where you can pick elements for the agent. */
export function PreviewButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => startPreviewListener(), []);
  return (
    <>
      <button className={`sbi sbi-usage ${open ? "on" : ""}`} onClick={() => setOpen(!open)} data-tip="Preview your app and pick elements for the agent">
        <Globe size={13} /> Preview
      </button>
      {open && <PreviewCard onClose={() => setOpen(false)} />}
    </>
  );
}

function PreviewCard({ onClose }: { onClose: () => void }) {
  const spaceId = useStore((s) => s.activeSpaceId);
  const [found] = useState(() => detectUrls(spaceId));
  const [up, setUp] = useState<boolean[] | null>(null);
  const [url, setUrl] = useState(() => found[0] ?? lastPreviewUrl());
  const [busy, setBusy] = useState(false);
  const typed = useRef(false);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.select(); }, []);
  // Terminals keep the addresses of servers that have stopped: say which are running, and offer
  // a running one first.
  useEffect(() => {
    if (!found.length) return;
    let alive = true;
    api.previewProbe(found).then((r) => {
      if (!alive) return;
      setUp(r);
      const first = found[r.indexOf(true)];
      if (first && !typed.current) { setUrl(first); requestAnimationFrame(() => ref.current?.select()); }
    }).catch(() => {});
    return () => { alive = false; };
  }, [found]);
  const go = async (u = url) => {
    if (busy) return;
    setBusy(true);
    try { if (await openPreview(u, spaceId)) onClose(); } finally { setBusy(false); }
  };
  return (
    <>
      <div className="scrim" onMouseDown={onClose} />
      <div className="update-card preview-card anim-up" role="dialog" aria-label="Preview" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="uc-head">
          <div>
            <div className="uc-title">Preview your app</div>
            <div className="uc-sub">Opens in its own window. Pick an element there and it goes into your agent's prompt.</div>
          </div>
          <IconButton size="sm" tip="Close|Esc" onClick={onClose}><X size={14} /></IconButton>
        </div>
        <input
          ref={ref} className="input sm preview-url" value={url} spellCheck={false} placeholder="http://localhost:3000"
          aria-label="Address" onChange={(e) => { typed.current = true; setUrl(e.target.value); }} onKeyDown={(e) => { if (e.key === "Enter") void go(); }}
        />
        {found.length > 0 && (
          <div className="preview-found">
            <div className="pf-label">Found in this space's terminals</div>
            {found.map((u, i) => (
              <button key={u} className="pf-url" onClick={() => void go(u)}>
                <span className="mono">{u}</span>
                {up && <span className={`pf-state ${up[i] ? "up" : ""}`}>{up[i] ? "Running" : "Stopped"}</span>}
              </button>
            ))}
          </div>
        )}
        <div className="uc-actions">
          <Button variant="primary" size="sm" disabled={!url.trim() || busy} onClick={() => void go()}>{busy ? "Opening…" : "Open preview"}</Button>
        </div>
      </div>
    </>
  );
}
