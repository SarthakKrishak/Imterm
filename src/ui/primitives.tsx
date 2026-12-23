// Small, consistent UI primitives. Everything interactive goes through these so
// spacing, focus rings, disabled states and tooltips behave the same everywhere.

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { AgentState } from "@/types";

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
  icon?: ReactNode;
  tip?: string;
};

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button(
  { variant = "secondary", size = "md", icon, tip, className = "", children, ...rest },
  ref,
) {
  return (
    <button ref={ref} type="button" data-tip={tip} className={`btn btn-${variant} btn-${size} ${className}`} {...rest}>
      {icon}
      {children}
    </button>
  );
});

type IconBtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { tip?: string; active?: boolean; size?: "xs" | "sm" | "md" };
export const IconButton = forwardRef<HTMLButtonElement, IconBtnProps>(function IconButton(
  { tip, active, size = "md", className = "", children, ...rest },
  ref,
) {
  return (
    <button ref={ref} type="button" data-tip={tip} aria-label={tip?.split("|")[0]} className={`ibtn ibtn-${size} ${active ? "active" : ""} ${className}`} {...rest}>
      {children}
    </button>
  );
});

const KEY_LABEL: Record<string, string> = { ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Enter: "↵", PageUp: "PgUp", PageDown: "PgDn" };

export function Kbd({ keys }: { keys?: string }) {
  if (!keys) return null;
  return (
    <span className="kbd">
      {keys.split("+").map((k, i) => <kbd key={i}>{KEY_LABEL[k] ?? k}</kbd>)}
    </span>
  );
}

export function Switch({ on, onChange, disabled, label }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button className={`switch ${on ? "on" : ""}`} disabled={disabled} onClick={() => onChange(!on)} role="switch" aria-checked={on} aria-label={label}>
      <span />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string; count?: number }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="radiogroup">
      {options.map((o) => (
        <button key={o.value} role="radio" aria-checked={value === o.value} className={value === o.value ? "on" : ""} onClick={() => onChange(o.value)}>
          {o.label}
          {!!o.count && <span className="seg-n">{o.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Agent state mark: spinning ring (working), amber dot (needs you), green dot (done), hollow ring (idle). */
export function Status({ state, size = 8 }: { state: AgentState; size?: number }) {
  if (state === "none") return null;
  const s = state === "working" ? size + 3 : size;
  return <span className={`st st-${state}`} style={{ width: s, height: s }} role="img" aria-label={STATE_LABEL[state]} />;
}

export const STATE_LABEL: Record<AgentState, string> = {
  working: "Working",
  needs_you: "Needs input",
  done: "Done",
  idle: "Idle",
  none: "",
};

export function Badge({ n, tone }: { n: number; tone?: "attention" }) {
  if (!n) return null;
  return <span className={`badge ${tone ?? ""}`}>{n > 99 ? "99+" : n}</span>;
}

/** Nothing here yet: what will be, and (optionally) the button that starts it. `page` centres it on a full page. */
export function EmptyState({ icon, title, children, actions, page }: { icon?: ReactNode; title: string; children?: ReactNode; actions?: ReactNode; page?: boolean }) {
  return (
    <div className={`empty-state ${page ? "page" : ""}`}>
      {icon && <span className="es-icon" aria-hidden="true">{icon}</span>}
      <div className="es-title">{title}</div>
      {children && <div className="es-desc">{children}</div>}
      {actions && <div className="es-actions">{actions}</div>}
    </div>
  );
}
