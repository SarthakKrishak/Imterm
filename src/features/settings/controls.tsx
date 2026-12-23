import { useEffect, useState, type ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import { useStore } from "@/state/store";
import * as A from "@/state/actions";
import type { Settings } from "@/types";
import { Switch } from "@/ui/primitives";

export function Header({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="set-header">
      <h2>{title}</h2>
      <p>{desc}</p>
    </div>
  );
}

/** Settings that belong together, in one card. `bare` leaves the card out (a grid, for example). */
export function Group({ title, desc, children, footer, action, bare }: { title?: string; desc?: ReactNode; children: ReactNode; footer?: ReactNode; action?: ReactNode; bare?: boolean }) {
  return (
    <section className="set-group">
      {(title || action) && (
        <div className="set-group-head">
          <div className="set-group-titles">
            {title && <h3 className="set-group-title">{title}</h3>}
            {desc && <p className="set-group-desc">{desc}</p>}
          </div>
          {action}
        </div>
      )}
      {bare ? children : <div className="set-card">{children}</div>}
      {footer && <div className="set-footer">{footer}</div>}
    </section>
  );
}

export function Row({ label, desc, children, lead }: { label: ReactNode; desc?: ReactNode; children?: ReactNode; lead?: ReactNode }) {
  return (
    <div className="set-row">
      {lead && <span className="set-lead">{lead}</span>}
      <div className="set-text">
        <div className="set-label">{label}</div>
        {desc && <div className="set-desc">{desc}</div>}
      </div>
      {children && <div className="set-control">{children}</div>}
    </div>
  );
}

/** A boolean setting as a switch. */
export function Toggle({ k, label }: { k: keyof Settings; label: string }) {
  const v = useStore((s) => s.settings[k]) as boolean;
  return <Switch label={label} on={v} onChange={(nv) => A.updateSettings({ [k]: nv } as Partial<Settings>)} />;
}

/** A numeric setting with − and + buttons, clamped; typing commits on blur or Enter. */
export function NumberField({ k, min, max, step, unit }: { k: keyof Settings; min: number; max: number; step: number; unit?: string }) {
  const v = useStore((s) => s.settings[k]) as number;
  const [text, setText] = useState(String(v));
  useEffect(() => setText(String(v)), [v]);
  const set = (n: number) => A.updateSettings({ [k]: Math.min(max, Math.max(min, Number(n.toFixed(4)))) } as Partial<Settings>);
  const commit = () => {
    const n = Number(text);
    if (text.trim() && Number.isFinite(n)) set(n);
    else setText(String(v));
  };
  return (
    <div className="stepper">
      <button aria-label="Less" disabled={v <= min} onClick={() => set(v - step)}><Minus size={13} /></button>
      <input
        inputMode="decimal" value={text} size={Math.max(3, text.length)} spellCheck={false}
        onChange={(e) => setText(e.target.value)} onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "ArrowUp") { e.preventDefault(); set(v + step); }
          if (e.key === "ArrowDown") { e.preventDefault(); set(v - step); }
        }}
      />
      {unit && <span className="stepper-unit">{unit}</span>}
      <button aria-label="More" disabled={v >= max} onClick={() => set(v + step)}><Plus size={13} /></button>
    </div>
  );
}
