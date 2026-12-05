import { ArrowDownToLine, Loader2, X } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import { requestInstall } from "@/lib/updates";
import { Button, IconButton } from "@/ui/primitives";

/** Status bar: "Update to x.y" when an update is waiting; a small card explains and installs it. */
export function UpdatePill() {
  const update = useStore((s) => s.ui.update);
  const open = useStore((s) => s.ui.updateOpen);
  if (!update) return null;
  const busy = update.state === "downloading" || update.state === "installing";
  const label = update.state === "downloading" ? `Downloading ${Math.round((update.progress ?? 0) * 100)}%`
    : update.state === "installing" ? "Installing…"
    : `Update to ${update.version}`;
  return (
    <>
      <button className="sbi sbi-update" onClick={() => setUi({ updateOpen: !open })} data-tip={`Imterm ${update.version} is available`}>
        {busy ? <Loader2 size={12} className="spin" /> : <ArrowDownToLine size={12} />} {label}
      </button>
      {open && (
        <>
          <div className="scrim" onMouseDown={() => setUi({ updateOpen: false })} />
          <div className="update-card anim-up" role="dialog" aria-label="Update">
            <div className="uc-head">
              <div>
                <div className="uc-title">Imterm {update.version} is ready</div>
                <div className="uc-sub">Imterm restarts to install it. Your tabs and agents come back.</div>
              </div>
              <IconButton size="sm" tip="Close" onClick={() => setUi({ updateOpen: false })}><X size={14} /></IconButton>
            </div>
            {update.notes && <pre className="uc-notes">{update.notes}</pre>}
            {update.state === "error" && <div className="uc-err">{update.error}</div>}
            {busy && <div className="uc-bar"><span style={{ width: `${Math.round((update.progress ?? 0) * 100)}%` }} /></div>}
            <div className="uc-actions">
              <Button variant="ghost" size="sm" onClick={() => setUi({ updateOpen: false })} disabled={busy}>Later</Button>
              <Button variant="primary" size="sm" onClick={() => { setUi({ updateOpen: false }); requestInstall(); }} disabled={busy}>
                {update.state === "error" ? "Try again" : "Update and restart"}
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
