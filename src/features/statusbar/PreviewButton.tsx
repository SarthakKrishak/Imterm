import { useEffect, useRef, useState } from "react";
import { Globe, MousePointerClick, X } from "lucide-react";
import { useStore } from "@/state/store";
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
  const [url, setUrl] = useState(() => found[0] ?? lastPreviewUrl());
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.select(); }, []);
  const go = async (u = url) => {
    if (await openPreview(u, spaceId)) onClose();
  };
  return (
    <>
      <div className="scrim" onMouseDown={onClose} />
      <div className="update-card preview-card anim-up" role="dialog" aria-label="Preview" onKeyDown={(e) => { if (e.key === "Escape") onClose(); }}>
        <div className="uc-head">
          <div>
            <div className="uc-title">Preview your app</div>
            <div className="uc-sub">Opens in its own window. Use <MousePointerClick size={11} /> Pick element there to put an element in your agent's prompt.</div>
          </div>
          <IconButton size="sm" tip="Close" onClick={onClose}><X size={14} /></IconButton>
        </div>
        <input
          ref={ref} className="input sm preview-url" value={url} spellCheck={false} placeholder="http://localhost:3000"
          onChange={(e) => setUrl(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void go(); }}
        />
        {found.length > 0 && (
          <div className="preview-found">
            <div className="pf-label">Seen in this space's terminals</div>
            {found.map((u) => <button key={u} className="pf-url mono" onClick={() => void go(u)}>{u}</button>)}
          </div>
        )}
        <div className="uc-actions">
          <Button variant="primary" size="sm" disabled={!url.trim()} onClick={() => void go()}>Open preview</Button>
        </div>
      </div>
    </>
  );
}
