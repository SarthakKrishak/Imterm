import { useEffect, useState } from "react";
import { Kbd } from "./primitives";

// One global listener: any element with data-tip="Label|Ctrl+K" gets a tooltip. The first
// one waits a moment; once a tooltip has been shown, moving to the next control shows its
// tooltip at once (like macOS), until the pointer rests on nothing for a while.

const FIRST_DELAY = 500;
const WARM_FOR = 700;

export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);
  useEffect(() => {
    let timer: number | null = null;
    let current: HTMLElement | null = null;
    let warmUntil = 0;
    const clear = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const hide = (cool = false) => {
      clear();
      if (current && !cool) warmUntil = performance.now() + WARM_FOR;
      if (cool) warmUntil = 0;
      current = null;
      setTip(null);
    };
    const show = () => {
      if (!current || !current.isConnected) return;
      const r = current.getBoundingClientRect();
      const below = r.top < 64;
      setTip({ text: current.dataset.tip!, x: r.left + r.width / 2, y: below ? r.bottom + 8 : r.top - 8, below });
    };
    const over = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.("[data-tip]") as HTMLElement | null;
      if (el === current) return;
      const warm = performance.now() < warmUntil || !!current;
      hide();
      if (!el || !el.dataset.tip) return;
      current = el;
      if (warm) show();
      else timer = window.setTimeout(show, FIRST_DELAY);
    };
    const down = () => hide(true);
    const blur = () => hide(true);
    window.addEventListener("mouseover", over, { passive: true });
    window.addEventListener("mousedown", down, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("blur", blur);
    return () => {
      clear();
      window.removeEventListener("mouseover", over);
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("blur", blur);
    };
  }, []);
  if (!tip) return null;
  const [label, keys] = tip.text.split("|");
  const left = Math.max(80, Math.min(tip.x, window.innerWidth - 80));
  return (
    <div className={`tooltip ${tip.below ? "below" : ""}`} style={{ left, top: tip.y }} role="tooltip">
      <span>{label}</span>
      {keys && <Kbd keys={keys} />}
    </div>
  );
}
