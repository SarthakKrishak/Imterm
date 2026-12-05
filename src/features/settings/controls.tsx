import { useEffect, useState, type ReactNode } from "react";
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

export function Group({ title, children, footer }: { title?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="set-group">
      {title && <div className="set-group-title">{title}</div>}
      <div className="set-card">{children}</div>
      {footer && <div className="set-footer">{footer}</div>}
    </div>
  );
}

export function Row({ label, desc, children, lead }: { label: string; desc?: ReactNode; children?: ReactNode; lead?: ReactNode }) {
  return (
    <div className="set-row">
      {lead}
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

/** A numeric setting, clamped and committed on blur or Enter. */
export function NumberField({ k, min, max, step }: { k: keyof Settings; min: number; max: number; step: number }) {
  const v = useStore((s) => s.settings[k]) as number;
  const [text, setText] = useState(String(v));
  useEffect(() => setText(String(v)), [v]);
  const commit = () => {
    const n = Number(text);
    if (Number.isFinite(n)) A.updateSettings({ [k]: Math.min(max, Math.max(min, n)) } as Partial<Settings>);
    else setText(String(v));
  };
  return (
    <input className="input w-num" type="number" min={min} max={max} step={step} value={text}
      onChange={(e) => setText(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && commit()} />
  );
}
