import { useEffect, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useStore, setUi, get, dismissToast } from "@/state/store";
import * as reg from "@/terminal/registry";
import { Button, IconButton, Kbd } from "@/ui/primitives";
import { SPACE_COLOR_NAMES, SPACE_COLORS } from "@/lib/util";

// ── Prompt / confirm dialog ────────────────────────────────────────────────

export function PromptDialog() {
  const req = useStore((s) => s.ui.prompt);
  const [v, setV] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!req) return;
    setV(req.initial ?? "");
    requestAnimationFrame(() => (req.confirmOnly ? btnRef.current?.focus() : ref.current?.select()));
  }, [req]);
  if (!req) return null;
  const close = () => {
    setUi({ prompt: null });
    const id = get().focusedPaneId;
    if (id) setTimeout(() => reg.focus(id), 0);
  };
  const submit = () => {
    if (!req.confirmOnly && !v.trim() && !req.initial) return;
    setUi({ prompt: null });
    req.onSubmit(v);
  };
  return (
    <>
      <div className="scrim dim stacked" onMouseDown={close} />
      <div className="dialog anim-pop" role="dialog" aria-modal aria-label={req.title} onKeyDown={(e) => e.key === "Escape" && close()}>
        <div className="dialog-title">{req.title}</div>
        {req.message && <div className="dialog-desc">{req.message}</div>}
        {!req.confirmOnly && (
          <input ref={ref} className="input" value={v} placeholder={req.placeholder} spellCheck={false} onChange={(e) => setV(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") submit(); if (e.key === "Escape") close(); }} />
        )}
        <div className="dialog-actions">
          <Button variant="ghost" onClick={close}>Cancel</Button>
          <Button ref={btnRef} variant={req.danger ? "danger" : "primary"} onClick={submit}>{req.confirmLabel ?? "Confirm"}</Button>
        </div>
      </div>
    </>
  );
}

// ── Context menu ───────────────────────────────────────────────────────────

export function ContextMenu() {
  const menu = useStore((s) => s.ui.menu);
  if (!menu) return null;
  const W = 240;
  const h = menu.items.reduce((n, it) => n + (it.separator ? 11 : it.swatches ? 36 : 30), 10);
  const style = { left: Math.min(menu.x, window.innerWidth - W - 8), top: Math.max(8, Math.min(menu.y, window.innerHeight - h - 8)), width: W };
  return (
    <>
      <div className="scrim ctx" onMouseDown={() => setUi({ menu: null })} onContextMenu={(e) => { e.preventDefault(); setUi({ menu: null }); }} />
      <div className="menu ctx anim-menu" style={style} role="menu">
        {menu.items.map((it, i) =>
          it.separator ? <div key={i} className="menu-sep" /> : it.swatches ? (
            <div key={i} className="menu-swatches" role="group" aria-label={it.label}>
              <span className="ms-label">{it.label}</span>
              {it.swatches.allowNone && (
                <button role="menuitemradio" aria-checked={it.swatches.value < 0} aria-label="No colour" data-tip="No colour"
                  className={`swatch none ${it.swatches.value < 0 ? "on" : ""}`}
                  onClick={() => { setUi({ menu: null }); it.swatches!.onPick(-1); }} />
              )}
              {SPACE_COLORS.map((c, n) => (
                <button key={c} role="menuitemradio" aria-checked={it.swatches!.value === n} aria-label={SPACE_COLOR_NAMES[n]} data-tip={SPACE_COLOR_NAMES[n]}
                  className={`swatch ${it.swatches!.value === n ? "on" : ""}`} style={{ ["--sw" as string]: c }}
                  onClick={() => { setUi({ menu: null }); it.swatches!.onPick(n); }} />
              ))}
            </div>
          ) : (
            <button key={i} role="menuitem" className={`menu-item ${it.danger ? "danger" : ""}`} disabled={it.disabled}
              onClick={() => { setUi({ menu: null }); it.action?.(); }}>
              <span className="mi-main"><span className="mi-title">{it.label}</span></span>
              {it.hint && <span className="mi-trail">{/^[A-Z][a-z]*\+/.test(it.hint) ? <Kbd keys={it.hint} /> : it.hint}</span>}
            </button>
          ),
        )}
      </div>
    </>
  );
}

// ── Toasts ─────────────────────────────────────────────────────────────────

export function Toasts() {
  const toasts = useStore((s) => s.ui.toasts);
  if (!toasts.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          {t.kind === "error" ? <AlertCircle size={16} /> : t.kind === "success" ? <CheckCircle2 size={16} /> : <Info size={16} />}
          <div className="toast-body">
            <div className="toast-title">{t.title}</div>
            {t.description && <div className="toast-desc">{t.description}</div>}
          </div>
          <IconButton size="xs" tip="Dismiss" onClick={() => dismissToast(t.id)}><X size={13} /></IconButton>
        </div>
      ))}
    </div>
  );
}
