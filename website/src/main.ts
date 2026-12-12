// Stylesheets are linked from index.html so the first paint is already styled.
import { Demo, SCENES } from "./demo";
import { initDownloadCount, initTheme, initTopLinks } from "./theme";
import { initSmoothScroll, scrollPageTo } from "./smooth";
import { initSketches } from "./sketch";

const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

initTheme();
initSmoothScroll();
initTopLinks();
initDownloadCount();
initSketches();

// Download buttons go to /api/download, which counts the download and redirects to the current
// installer (see api/download.ts). The dev server has no /api, so it links the file directly.
// VITE_DOWNLOAD_WINDOWS (for example a GitHub release asset) overrides both.
const DIRECT_INSTALLER = "/download/Termium_0.2.8_x64-setup.exe";
const WINDOWS_INSTALLER: string = import.meta.env.VITE_DOWNLOAD_WINDOWS || (import.meta.env.MODE === "development" ? DIRECT_INSTALLER : "/api/download/");
for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-download="windows"]')) a.href = a.hasAttribute("data-dl-retry") ? (import.meta.env.VITE_DOWNLOAD_WINDOWS || DIRECT_INSTALLER) : WINDOWS_INSTALLER;

// A Download click also drops down a card under that button: the installer isn't code-signed
// yet, so Chrome's scan and Windows SmartScreen may warn, and people who aren't told abandon it.
// The click itself is left alone, so the download starts exactly as before. The card lives at
// page level (sections clip their content), placed in page coordinates so it scrolls with the button.
const dlHelp = document.querySelector<HTMLElement>("[data-dl-toast]");
if (dlHelp) {
  let anchor: HTMLElement | null = null;
  const place = () => {
    if (!anchor || dlHelp.hidden) return;
    const b = anchor.getBoundingClientRect();
    const w = dlHelp.offsetWidth;
    const mid = b.left + b.width / 2;
    const left = Math.min(Math.max(16, mid - w / 2), document.documentElement.clientWidth - w - 16);
    dlHelp.style.left = `${left + scrollX}px`;
    dlHelp.style.top = `${b.bottom + scrollY + 12}px`;
    dlHelp.style.setProperty("--caret", `${mid - left}px`);
  };
  const close = () => {
    if (dlHelp.hidden) return;
    dlHelp.classList.remove("open");
    anchor?.setAttribute("aria-expanded", "false");
    setTimeout(() => { if (!dlHelp.classList.contains("open")) dlHelp.hidden = true; }, 200);
  };
  for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-download="windows"]:not([data-dl-retry])')) {
    a.setAttribute("aria-controls", "dl-help");
    a.setAttribute("aria-expanded", "false");
    a.addEventListener("click", () => {
      anchor?.setAttribute("aria-expanded", "false");
      anchor = a;
      a.setAttribute("aria-expanded", "true");
      dlHelp.hidden = false;
      place();
      requestAnimationFrame(() => dlHelp.classList.add("open"));
      // Near the bottom of the screen (the download section's button), bring the whole card into view.
      const overflow = dlHelp.getBoundingClientRect().bottom + 16 - innerHeight;
      if (overflow > 0) scrollPageTo(scrollY + overflow);
    });
  }
  dlHelp.querySelector("[data-dl-close]")?.addEventListener("click", () => { close(); anchor?.focus(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });
  addEventListener("resize", place);
  // A click anywhere else closes it (but not the Download click that just opened it).
  document.addEventListener("pointerdown", (e) => {
    const t = e.target as Node;
    if (!dlHelp.hidden && !dlHelp.contains(t) && !anchor?.contains(t)) close();
  });
}

// Nav gets its hairline once the page has scrolled.
const nav = document.querySelector<HTMLElement>(".nav")!;
const onScrollNav = () => nav.classList.toggle("scrolled", scrollY > 8);
addEventListener("scroll", onScrollNav, { passive: true });
onScrollNav();

// The nav link for the section in view is marked. Every section is watched,
// so a section without a nav link clears the mark.
const navLinks = [...document.querySelectorAll<HTMLAnchorElement>(".nav-links a")];
const spy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      for (const a of navLinks) a.classList.toggle("on", a.hash === `#${e.target.id}`);
    }
  },
  { rootMargin: "-45% 0px -50% 0px" },
);
document.querySelectorAll<HTMLElement>("main section[id]").forEach((s) => spy.observe(s));

// Elements fade up as they enter; siblings in a group are staggered.
const reveal = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      e.target.classList.add("in");
      reveal.unobserve(e.target);
    }
  },
  { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
);
for (const group of document.querySelectorAll<HTMLElement>(".bento, .callouts, .doc-cards")) {
  [...group.querySelectorAll<HTMLElement>(":scope > .rv")].forEach((el, i) => el.style.setProperty("--d", `${(i % 3) * 0.08}s`));
}
document.querySelectorAll(".rv").forEach((el) => reveal.observe(el));

// The agent strip loops: a second copy of the list follows the first.
const track = document.querySelector<HTMLUListElement>(".mq-track");
if (track) {
  for (const li of [...track.children]) {
    const copy = li.cloneNode(true) as HTMLElement;
    copy.setAttribute("aria-hidden", "true");
    track.append(copy);
  }
}

// Feature tiles carry a soft light under the pointer.
for (const tile of document.querySelectorAll<HTMLElement>(".tile")) {
  tile.addEventListener("pointermove", (e) => {
    const r = tile.getBoundingClientRect();
    tile.style.setProperty("--mx", `${e.clientX - r.left}px`);
    tile.style.setProperty("--my", `${e.clientY - r.top}px`);
  });
}

// ---------- Tour ----------
// Scroll picks the scene. When a scene has finished playing and you leave the page alone,
// the tour moves on by itself: the bar under the current step counts down, then the page
// scrolls to the next scene. Any wheel, touch or key cancels the countdown until you stop.
const tour = document.querySelector<HTMLElement>(".tour")!;
const sticky = tour.querySelector<HTMLElement>(".tour-sticky")!;
const stage = tour.querySelector<HTMLElement>(".stage")!;
const app = tour.querySelector<HTMLElement>(".app")!;
const stepsEl = tour.querySelector<HTMLOListElement>(".steps")!;
const caption = tour.querySelector<HTMLElement>(".caption")!;
const capTitle = caption.querySelector<HTMLElement>(".cap-title")!;
const capText = caption.querySelector<HTMLElement>(".cap-text")!;
const demo = new Demo(app.querySelector<HTMLElement>(".app-scale")!);
// Matches the breakpoint in styles.css where the tour stops being sticky.
const compact = matchMedia("(max-width: 720px)");
const AUTO_MS = 2600; // pause after a scene finishes before moving on
const IDLE_MS = 1400; // how long after your last scroll the countdown may start
tour.style.setProperty("--steps", String(SCENES.length));

stepsEl.innerHTML = SCENES.map(
  (s, i) => `<li><button class="step" role="tab" aria-selected="false" data-i="${i}"><span class="n">0${i + 1}</span><span class="label">${s.tab}</span><span class="bar"></span></button></li>`,
).join("");
const stepButtons = [...stepsEl.querySelectorAll<HTMLButtonElement>(".step")];

let current = -1;
let finished = -1; // the scene whose animation has played to the end
let autoTimer = 0;
let idleTimer = 0;
let busyUntil = 0;

function show(i: number) {
  if (i === current) return;
  disarm();
  current = i;
  finished = -1;
  stepButtons.forEach((b, j) => b.setAttribute("aria-selected", String(j === i)));
  capTitle.textContent = SCENES[i].title;
  capText.textContent = SCENES[i].text;
  caption.classList.remove("swap");
  void caption.offsetWidth;
  caption.classList.add("swap");
  demo.play(i, () => {
    finished = i;
    arm();
  });
}

// Is the tour pinned on screen (desktop), or on screen at all (phones)?
function inView() {
  const r = (compact.matches ? stage : tour).getBoundingClientRect();
  if (compact.matches) return r.top < innerHeight * 0.75 && r.bottom > innerHeight * 0.25;
  return r.top <= nav.offsetHeight + 2 && r.bottom >= innerHeight - 2;
}

function arm() {
  disarm();
  if (reduceMotion.matches || finished !== current) return;
  const last = current >= SCENES.length - 1;
  if (last && !compact.matches) return; // on desktop the last scene hands over to the page
  if (performance.now() < busyUntil || !inView()) return;
  const btn = stepButtons[current];
  btn.style.setProperty("--t", `${AUTO_MS}ms`);
  requestAnimationFrame(() => requestAnimationFrame(() => btn.classList.add("arming")));
  autoTimer = window.setTimeout(() => {
    autoTimer = 0;
    btn.classList.remove("arming");
    go((current + 1) % SCENES.length);
  }, AUTO_MS);
}

function disarm() {
  clearTimeout(autoTimer);
  autoTimer = 0;
  stepButtons.forEach((b) => b.classList.remove("arming"));
}

// The scroll offset at which scene i starts.
function sceneTop(i: number) {
  const span = tour.offsetHeight - sticky.offsetHeight;
  return tour.getBoundingClientRect().top + scrollY + span * ((i + 0.02) / SCENES.length);
}

function go(i: number) {
  if (compact.matches) return show(i);
  scrollPageTo(sceneTop(i));
}

// You're steering: hold the countdown, and start it again once you've been still a moment.
function userActed() {
  busyUntil = performance.now() + IDLE_MS;
  disarm();
  clearTimeout(idleTimer);
  idleTimer = window.setTimeout(arm, IDLE_MS + 50);
}
for (const ev of ["wheel", "touchstart", "keydown", "pointerdown"] as const) addEventListener(ev, userActed, { passive: true });

// Fit the 1180×720 window into the space the sticky frame leaves.
function fit() {
  const w = Math.min(stage.clientWidth, 1180);
  const h = compact.matches ? Infinity : stage.clientHeight;
  const s = Math.min(w / 1180, h / 720, 1);
  app.style.setProperty("--s", s.toFixed(4));
}

// Scroll position inside the tour picks the scene.
function onScroll() {
  if (compact.matches) {
    if (finished === current && !autoTimer) arm();
    return;
  }
  const r = tour.getBoundingClientRect();
  const span = tour.offsetHeight - sticky.offsetHeight;
  if (!(span > 0)) return; // minimised or not laid out yet: nothing to pick
  const p = Math.min(Math.max(-r.top / span, 0), 0.9999);
  show(Math.min(SCENES.length - 1, Math.max(0, Math.floor(p * SCENES.length))));
}

stepsEl.addEventListener("click", (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".step");
  if (b) go(Number(b.dataset.i));
});

let raf = 0;
addEventListener("scroll", () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(onScroll); }, { passive: true });
// A scene that finished while the tour was off screen starts counting once you come back to it.
new IntersectionObserver(() => arm(), { threshold: [0, 0.5, 1] }).observe(stage);
new ResizeObserver(() => { fit(); onScroll(); }).observe(stage);
compact.addEventListener("change", () => { fit(); current = -1; onScroll(); if (compact.matches) show(0); });
fit();
if (compact.matches) show(0); else onScroll();
