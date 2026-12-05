// Light by default; the toggle in the nav switches to dark and remembers it.
// The inline script in each page's <head> applies the saved choice before first paint.

const KEY = "imterm-theme";

/** Links to "#top" (the brand, "Back to top") always bring the page to the very top. */
export function initTopLinks() {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('a[href="#top"]')) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      // From far down, jump to one screen from the top first, so the glide is short and quick.
      if (smooth && scrollY > innerHeight * 1.5) scrollTo({ top: innerHeight, behavior: "instant" });
      scrollTo({ top: 0, behavior: smooth ? "smooth" : "auto" });
      history.replaceState(null, "", location.pathname + location.search);
    });
  }
}

export function initTheme() {
  const root = document.documentElement;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]")];

  const sync = () => {
    const dark = root.dataset.theme === "dark";
    meta?.setAttribute("content", dark ? "#07080a" : "#fbfbfa");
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
