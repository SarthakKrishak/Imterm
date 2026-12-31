// What every page needs: the header, the light/dark switch, the download help and the download count.
import installer from "./installer.json"; // written by scripts/release.ps1

const KEY = "termium-theme";
const root = document.documentElement;
export const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

/** Dark, like the app, unless the visitor switched to light before. Each page's <head> applies the choice before first paint. */
function initTheme() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("[data-theme-toggle]")];
  const sync = () => {
    const dark = root.dataset.theme === "dark";
    meta?.setAttribute("content", dark ? "#0d0d0d" : "#f0efed");
    for (const b of buttons) b.title = b.ariaLabel = dark ? "Switch to light theme" : "Switch to dark theme";
  };
  for (const b of buttons) {
    b.addEventListener("click", () => {
      const next = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      root.dispatchEvent(new CustomEvent("termium:theme")); // drops a theme tried from the picker
      try { localStorage.setItem(KEY, next); } catch { /* private mode: the choice lasts for this page */ }
      sync();
    });
  }
  sync();
}

function initNav() {
  const nav = document.querySelector<HTMLElement>("[data-nav]")!;
  const onScroll = () => nav.classList.toggle("scrolled", scrollY > 8);
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  const page = document.body.dataset.page;
  if (page) nav.querySelector(`[data-page="${page}"]`)?.classList.add("on");
  const menu = nav.querySelector<HTMLButtonElement>("[data-menu]")!;
  const set = (open: boolean) => { nav.classList.toggle("open", open); menu.setAttribute("aria-expanded", String(open)); };
  menu.addEventListener("click", () => set(!nav.classList.contains("open")));
  nav.querySelector(".nav-links")!.addEventListener("click", () => set(false));
  addEventListener("keydown", (e) => { if (e.key === "Escape") set(false); });
}

/** 1234 → "1,234", 12345 → "12.3k", 123456 → "123k", 1234567 → "1.2M". */
function compact(n: number): string {
  if (n < 10_000) return n.toLocaleString("en-US");
  if (n < 100_000) return `${Math.floor(n / 100) / 10}k`;
  if (n < 1_000_000) return `${Math.floor(n / 1000)}k`;
  return `${Math.floor(n / 100_000) / 10}M`;
}

/** Copies in use are counted from version 0.5.2 on: until this many have reported, show downloads. */
const ENOUGH_PCS = 20;

/**
 * Shows how many PCs used Termium in the last 30 days, or the number of downloads until enough
 * copies report (from /api/downloads). Both stay hidden until there is a number.
 */
function initCount() {
  const inUse = [...document.querySelectorAll<HTMLElement>("[data-pc-count]")];
  const downloads = [...document.querySelectorAll<HTMLElement>("[data-dl-count]")];
  if (!inUse.length && !downloads.length || import.meta.env.MODE === "development") return;
  const show = (spots: HTMLElement[], n: number) => {
    for (const s of spots) {
      const num = s.querySelector<HTMLElement>("[data-n]");
      if (!num) continue;
      num.textContent = compact(n);
      s.hidden = false;
    }
  };
  fetch("/api/downloads/")
    .then((r) => (r.ok ? r.json() : null))
    .then((d: { count: number | null; pcs?: { active: number } | null } | null) => {
      const active = d?.pcs?.active ?? 0;
      if (active >= ENOUGH_PCS) show(inUse, active);
      else if (typeof d?.count === "number" && d.count > 0) show(downloads, d.count);
    })
    .catch(() => {});
}

/**
 * Download buttons go to /api/download, which counts the download and redirects to the current
 * installer (api/download.ts). The click itself is left alone; it also opens a card under the
 * button with the warnings to expect, because people who aren't told about them give up.
 */
function initDownloads() {
  const directInstaller = "/download/" + installer.file;
  const override = import.meta.env.VITE_DOWNLOAD_WINDOWS;
  // The dev server has no /api, so it links the file itself.
  const main = override || (import.meta.env.MODE === "development" ? directInstaller : "/api/download/");
  const buttons = [...document.querySelectorAll<HTMLAnchorElement>('[data-download="windows"]')];
  for (const a of buttons) a.href = main;
  const card = document.querySelector<HTMLElement>("[data-dl-help]");
  if (!card) return;
  card.querySelector<HTMLAnchorElement>("[data-dl-retry]")!.href = override || directInstaller;

  let anchor: HTMLElement | null = null;
  const place = () => {
    if (!anchor || card.hidden) return;
    const b = anchor.getBoundingClientRect();
    const left = Math.min(Math.max(16, b.left + b.width / 2 - card.offsetWidth / 2), root.clientWidth - card.offsetWidth - 16);
    card.style.left = `${left + scrollX}px`;
    card.style.top = `${b.bottom + scrollY + 12}px`;
  };
  const close = () => {
    if (card.hidden) return;
    card.classList.remove("open");
    anchor?.setAttribute("aria-expanded", "false");
    setTimeout(() => { if (!card.classList.contains("open")) card.hidden = true; }, 200);
  };
  for (const a of buttons) {
    a.setAttribute("aria-controls", "dl-help");
    a.setAttribute("aria-expanded", "false");
    a.addEventListener("click", () => {
      anchor?.setAttribute("aria-expanded", "false");
      anchor = a;
      a.setAttribute("aria-expanded", "true");
      card.hidden = false;
      place();
      requestAnimationFrame(() => card.classList.add("open"));
      const overflow = card.getBoundingClientRect().bottom + 16 - innerHeight;
      if (overflow > 0) scrollBy({ top: overflow, behavior: reducedMotion.matches ? "auto" : "smooth" });
    });
  }
  card.querySelector("[data-dl-close]")!.addEventListener("click", () => { close(); anchor?.focus(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  addEventListener("resize", place);
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (!card.hidden && !card.contains(t) && !anchor?.contains(t)) close();
  });
}

export function initSite() {
  initTheme();
  initNav();
  initDownloads();
  initCount();
}

/** Run `f` while `el` is on screen, and its cleanup when it leaves or the tab is hidden: nothing animates unseen. */
export function whileVisible(el: Element, start: () => () => void) {
  let stop: (() => void) | null = null;
  let onScreen = false;
  const update = () => {
    const run = onScreen && !document.hidden;
    if (run && !stop) stop = start();
    else if (!run && stop) { stop(); stop = null; }
  };
  new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; update(); }, { threshold: 0.15 }).observe(el);
  document.addEventListener("visibilitychange", update);
}
