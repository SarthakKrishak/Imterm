// Subtle smooth scrolling for the mouse wheel (Lenis). Trackpads and touch keep their native
// feel, and it's off entirely for people who ask their system for reduced motion. Panels that
// scroll on their own carry data-lenis-prevent.
import Lenis from "lenis";
import "lenis/dist/lenis.css";

let lenis: Lenis | null = null;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);

/** Where the page must scroll to put `el` just below the sticky nav (as the CSS would). */
function targetTop(el: Element): number {
  const css = getComputedStyle(document.documentElement);
  const pad = parseFloat(css.getPropertyValue("--nav-h")) || 64;
  const margin = parseFloat(getComputedStyle(el).scrollMarginTop) || 0;
  return Math.max(0, el.getBoundingClientRect().top + scrollY - pad - margin);
}

export function initSmoothScroll() {
  if (reduced()) return;
  lenis = new Lenis({
    lerp: 0.12, // light: catches up quickly, so it never feels floaty
    smoothWheel: true,
    syncTouch: false,
    autoRaf: true,
  });
  // Same-page links glide through Lenis too ("#top" is handled in theme.ts).
  document.addEventListener("click", (e) => {
    const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const url = new URL(a.href, location.href);
    if (url.pathname !== location.pathname || !url.hash || url.hash === "#top") return;
    const el = document.getElementById(decodeURIComponent(url.hash.slice(1)));
    if (!el) return;
    e.preventDefault();
    lenis!.scrollTo(targetTop(el), { duration: 1.1, easing: easeOut });
    history.pushState(null, "", url.hash);
  });
}

/** Scroll the page smoothly (or instantly with reduced motion), through Lenis when it's on. */
export function scrollPageTo(top: number) {
  if (lenis) lenis.scrollTo(top, { duration: 1.1, easing: easeOut });
  else scrollTo({ top, behavior: reduced() ? "auto" : "smooth" });
}

export const smoothScrolling = () => lenis !== null;
