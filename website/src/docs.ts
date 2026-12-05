// Stylesheets are linked from docs/index.html so the first paint is already styled.
import { initDownloadCount, initTheme, initTopLinks } from "./theme";
import { initSmoothScroll } from "./smooth";
import { initSketches } from "./sketch";

initTheme();
initSmoothScroll();
initTopLinks();
initDownloadCount();
initSketches();

const side = document.querySelector<HTMLElement>(".docs-side")!;
const links = [...side.querySelectorAll<HTMLAnchorElement>(".side-nav a")];
const heads = [...side.querySelectorAll<HTMLElement>(".side-h")];
const empty = side.querySelector<HTMLElement>(".side-empty")!;
const input = side.querySelector<HTMLInputElement>(".side-search input")!;
const toggle = side.querySelector<HTMLButtonElement>(".side-toggle")!;

// The sidebar marks the section you're reading.
const sections = links.map((a) => document.querySelector<HTMLElement>(a.hash)).filter((s): s is HTMLElement => !!s);
const spy = new IntersectionObserver(
  (entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      for (const a of links) {
        const on = a.hash === `#${e.target.id}`;
        a.classList.toggle("on", on);
        if (on) a.scrollIntoView({ block: "nearest" });
      }
    }
  },
  { rootMargin: "-20% 0px -70% 0px" },
);
sections.forEach((s) => spy.observe(s));

// Filter topics by title and by the words in each section.
const words = new Map(sections.map((s) => [`#${s.id}`, s.textContent!.toLowerCase()]));
input.addEventListener("input", () => {
  const q = input.value.trim().toLowerCase();
  let any = false;
  for (const a of links) {
    const hit = !q || a.textContent!.toLowerCase().includes(q) || (words.get(a.hash) ?? "").includes(q);
    a.hidden = !hit;
    any ||= hit;
  }
  // a group heading shows only while one of its topics does
  for (const h of heads) {
    let el = h.nextElementSibling;
    let visible = false;
    while (el && el.tagName === "A") { if (!(el as HTMLElement).hidden) visible = true; el = el.nextElementSibling; }
    h.hidden = !visible;
  }
  empty.hidden = any;
});
input.addEventListener("keydown", (e) => {
  if (e.key === "Enter") links.find((a) => !a.hidden)?.click();
  if (e.key === "Escape") { input.value = ""; input.dispatchEvent(new Event("input")); input.blur(); }
});
// "/" jumps to the filter, as on most docs sites.
addEventListener("keydown", (e) => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target as HTMLElement;
  if (t.closest("input, textarea, [contenteditable]")) return;
  e.preventDefault();
  if (getComputedStyle(toggle).display !== "none" && !side.classList.contains("open")) toggle.click();
  input.focus();
});

// On phones the contents fold into a button.
toggle.addEventListener("click", () => {
  const open = side.classList.toggle("open");
  toggle.setAttribute("aria-expanded", String(open));
});
for (const a of links) a.addEventListener("click", () => { side.classList.remove("open"); toggle.setAttribute("aria-expanded", "false"); });

// Section titles become links you can copy.
for (const h of document.querySelectorAll<HTMLElement>(".doc section > h2, .doc section > h1")) {
  const id = h.closest("section")!.id;
  const a = document.createElement("a");
  a.className = "anchor";
  a.href = `#${id}`;
  a.setAttribute("aria-label", "Link to this section");
  a.textContent = "#";
  h.append(a);
}
