import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Kbd } from "./primitives";

// One global listener: any element with data-tip="Label|Ctrl+K" gets a tooltip. The first
// one waits a moment; once a tooltip has been shown, moving to the next control shows its
// tooltip at once (like macOS), until the pointer rests on nothing for a while.

const FIRST_DELAY = 500;
const WARM_FOR = 700;
/** Space kept between a tooltip and the window's edges, and between it and its control. */
const EDGE = 8;
const GAP = 7;
/** Up to this many characters a tooltip is always one line; longer ones are sentences and wrap. */
const ONE_LINE = 56;

interface Tip { text: string; anchor: DOMRect }

export function TooltipLayer() {
  const [tip, setTip] = useState<Tip | null>(null);
  const ref = useRef<HTMLDivElement>(null);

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
      if (!current || !current.isConnected || !current.dataset.tip) return;
      setTip({ text: current.dataset.tip, anchor: current.getBoundingClientRect() });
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
    window.addEventListener("wheel", down, { capture: true, passive: true });
    window.addEventListener("blur", blur);
    return () => {
      clear();
      window.removeEventListener("mouseover", over);
      window.removeEventListener("mousedown", down, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("wheel", down, true);
      window.removeEventListener("blur", blur);
    };
  }, []);

  // Placed from its measured size, before it's painted. (Centring it with a transform instead
  // let the browser size the box to the room right of its left edge, so a tip near the window's
  // right side was squeezed onto several lines.)
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !tip) return;
    const { offsetWidth: w, offsetHeight: h } = el;
    const a = tip.anchor;
    const left = Math.max(EDGE, Math.min(a.left + a.width / 2 - w / 2, window.innerWidth - w - EDGE));
    const above = a.top - GAP - h;
    const below = a.bottom + GAP;
    // Above its control, unless there's no room there (the title bar) and there is below.
    const top = above >= EDGE || below + h > window.innerHeight - EDGE ? Math.max(EDGE, above) : below;
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
  }, [tip]);

  if (!tip) return null;
  const [label, keys] = tip.text.split("|");
  const long = label.length > ONE_LINE || label.includes("\n");
  return (
    <div ref={ref} className={`tooltip ${long ? "long" : ""}`} role="tooltip">
      <span className="tt-label">{label}</span>
      {keys && <Kbd keys={keys} />}
    </div>
  );
}
