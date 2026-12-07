// Dark (graphite, like the app) by default; the toggle in the nav switches to light and remembers it.
// The inline script in each page's <head> applies the saved choice before first paint.

import { scrollPageTo, smoothScrolling } from "./smooth";

const KEY = "termium-theme";

/** Links to "#top" (the brand, "Back to top") always bring the page to the very top. */
export function initTopLinks() {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href="#top"]')) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      // Without smooth wheel scrolling, jump to one screen from the top first so the native
      // glide is short; Lenis eases the whole way on its own.
      if (!smoothScrolling() && scrollY > innerHeight * 1.5) scrollTo({ top: innerHeight, behavior: "instant" });
      scrollPageTo(0);
      history.replaceState(null, "", location.pathname + location.search);
    });
  }
}

/** 1234 → "1,234", 12345 → "12.3k", 123456 → "123k", 1234567 → "1.2M". */
export function compact(n: number): string {
  if (n < 10_000) return n.toLocaleString("en-US");
  if (n < 100_000) return `${(Math.floor(n / 100) / 10).toString()}k`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}k`;
  return `${(Math.floor(n / 100_000) / 10).toString()}M`;
}

/**
 * The download count next to the nav's Download button, from /api/downloads (cached for a
 * minute at the edge). Hidden until there is a number to show, and if the counter isn't set up.
 */
export function initDownloadCount() {
  const spots = [...document.querySelectorAll<HTMLElement>("[data-dl-count]")];
  if (!spots.length || import.meta.env.MODE === "development") return;
  fetch("/api/downloads/")
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { count: number | null } | null) => {
      const n = d?.count;
      if (typeof n !== "number" || n < 1) return;
      // Each spot reads "… <b data-dl-n></b> downloads so far": only the number is filled in.
      for (const s of spots) {
        const num = s.querySelector<HTMLElement>("[data-dl-n]");
        if (!num) continue;
        num.textContent = compact(n);
        s.title = `Termium has been downloaded ${n.toLocaleString("en-US")} times`;
        s.hidden = false;
      }
    })
    .catch(() => {});
}

export function initTheme() {
  const root = document.documentElement;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]")];

  const sync = () => {
    const dark = root.dataset.theme === "dark";
    meta?.setAttribute("content", dark ? "#0d0d0d" : "#fbfbfa");
    const label = dark ? "Switch to light theme" : "Switch to dark theme";
    for (const b of buttons) { b.setAttribute("aria-label", label); b.title = label; }
  };

  for (const b of buttons) {
    b.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      // Colours cross-fade for one switch only, so normal hovers keep their own timing.
      root.classList.add("theming");
      root.dataset.theme = next;
      try { localStorage.setItem(KEY, next); } catch { /* private mode: the choice lasts for this page */ }
      sync();
      setTimeout(() => root.classList.remove("theming"), 400);
    });
  }
  sync();
}
