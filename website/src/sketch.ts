// Hand-drawn marks with rough.js: the speed chart, its legend, an underline and a circle.
// Strokes use currentColor, so CSS picks the colour and a theme switch needs no redraw.
// Each mark draws itself in, stroke by stroke, the first time it scrolls into view.

import rough from "roughjs";
import type { Options } from "roughjs/bin/core";

const NS = "http://www.w3.org/2000/svg";
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");

const ink = (seed: number, extra: Options = {}): Options => ({
  seed,
  stroke: "currentColor",
  strokeWidth: 1.3,
  roughness: 1.4,
  bowing: 1.4,
  fill: "currentColor",
  fillStyle: "hachure",
  hachureGap: 4.5,
  hachureAngle: -41,
  fillWeight: 1,
  ...extra,
});

function clear(svg: SVGSVGElement) {
  while (svg.firstChild) svg.firstChild.remove();
}

// Hide every stroke so it can be drawn in later.
function prime(svg: SVGSVGElement) {
  for (const p of svg.querySelectorAll<SVGPathElement>("path")) {
    const len = Math.ceil(p.getTotalLength()) + 2;
    p.style.strokeDasharray = `${len}`;
    p.style.strokeDashoffset = `${len}`;
    p.style.transition = "none";
  }
}

// Draw the strokes in order: each group's outline first, then its hatching.
function drawIn(svg: SVGSVGElement, start = 0) {
  let delay = start;
  for (const g of svg.querySelectorAll<SVGGElement>(":scope > g")) {
    const paths = [...g.querySelectorAll<SVGPathElement>("path")].reverse(); // rough emits fill before outline
    for (const p of paths) {
      const len = parseFloat(p.style.strokeDasharray) || 100;
      const dur = Math.min(0.55, 0.12 + len / 900);
      p.style.transition = `stroke-dashoffset ${dur}s cubic-bezier(.45,.05,.3,1) ${delay}s`;
      p.style.strokeDashoffset = "0";
      delay += 0.018;
    }
    delay += 0.08;
  }
  return delay;
}

function whenVisible(el: Element, fn: () => void) {
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); fn(); }
  }, { threshold: 0.35 });
  io.observe(el);
}

// ---------- Comparison charts ----------
// Each row has three bars, in order: Termium, Windows Terminal, Console Host. A row's bars
// share one scale (its largest value), and each bar carries its number.
const SERIES = ["termium", "wt", "conhost"] as const;
const SERIES_INK: Record<(typeof SERIES)[number], Options> = {
  termium: { strokeWidth: 1.8, hachureGap: 3.4, hachureAngle: 41, fillWeight: 1.4 },
  wt: { hachureGap: 4.2 },
  conhost: { hachureGap: 6, fillWeight: 0.8 },
};
const BAR_H = 11;
const BAR_GAP = 6;
const LABEL_W = 64;

function drawRow(row: HTMLElement, hidden: boolean) {
  const svg = row.querySelector<SVGSVGElement>("svg.sk")!;
  clear(svg);
  row.querySelector(".sk-note")?.remove();
  const w = svg.clientWidth;
  if (!w) return;
  const values = (row.dataset.values ?? "").split(",").map(Number);
  const unit = row.dataset.unit ?? "";
  const h = SERIES.length * BAR_H + (SERIES.length - 1) * BAR_GAP + 4;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.style.height = `${h}px`;
  const rc = rough.svg(svg);
  const seed = Number(row.dataset.seed) || 1;
  const max = Math.max(...values);
  const usable = w - LABEL_W - 6;
  SERIES.forEach((name, i) => {
    const v = values[i] ?? 0;
    const y = 2 + i * (BAR_H + BAR_GAP);
    const bw = Math.max(3, (v / max) * usable);
    const g = rc.rectangle(3, y, bw, BAR_H, ink(seed + i, SERIES_INK[name]));
    g.classList.add(`s-${name}`);
    svg.append(g);
    const t = document.createElementNS(NS, "text");
    t.setAttribute("x", String(3 + bw + 8));
    t.setAttribute("y", String(y + BAR_H - 1.5));
    t.setAttribute("class", `sk-val s-${name}`);
    t.textContent = `${v < 100 ? v.toFixed(1) : Math.round(v)} ${unit}`;
    svg.append(t);
  });
  if (hidden) prime(svg);
}

function drawSwatch(svg: SVGSVGElement, kind: string, hidden: boolean) {
  clear(svg);
  const name = (SERIES as readonly string[]).includes(kind) ? (kind as (typeof SERIES)[number]) : "wt";
  const g = rough.svg(svg).rectangle(1, 1, 16, 10, ink(4, { ...SERIES_INK[name], hachureGap: name === "conhost" ? 4 : 2.8 }));
  g.classList.add(`s-${name}`);
  svg.append(g);
  if (hidden) prime(svg);
}

function initBench() {
  for (const bench of document.querySelectorAll<HTMLElement>(".bench")) {
    const rows = [...bench.querySelectorAll<HTMLElement>(".bench-row")];
    const swatches = [...bench.querySelectorAll<SVGSVGElement>("svg[data-swatch]")];
    let drawn = reduceMotion.matches;
    const render = () => {
      rows.forEach((r) => drawRow(r, !drawn));
      swatches.forEach((s) => drawSwatch(s, s.dataset.swatch!, !drawn));
    };
    render();
    if (drawn) bench.classList.add("drawn");
    else whenVisible(bench, () => {
      drawn = true;
      let t = 0.1;
      swatches.forEach((s) => drawIn(s, 0));
      for (const r of rows) t = drawIn(r.querySelector<SVGSVGElement>("svg.sk")!, t) - 0.5;
      bench.classList.add("drawn");
    });
    let last = bench.clientWidth;
    new ResizeObserver(() => {
      if (bench.clientWidth === last) return;
      last = bench.clientWidth;
      render();
    }).observe(bench);
  }
}

// ---------- Underline and circle ----------
function overlay(el: HTMLElement, pad: { x: number; y: number }, below = false) {
  el.querySelector(":scope > svg.sk-mark")?.remove();
  const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
  svg.classList.add("sk-mark");
  svg.setAttribute("aria-hidden", "true");
  const w = el.offsetWidth + pad.x * 2;
  const h = below ? 16 : el.offsetHeight + pad.y * 2;
  svg.setAttribute("width", `${w}`);
  svg.setAttribute("height", `${h}`);
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  svg.style.left = `${-pad.x}px`;
  svg.style.top = below ? "calc(100% - 4px)" : `${-pad.y}px`;
  el.append(svg);
  return { svg, w, h, rc: rough.svg(svg) };
}

function initMarks() {
  const marks: { el: HTMLElement; draw: (hidden: boolean) => SVGSVGElement }[] = [];
  let n = 0;
  for (const el of document.querySelectorAll<HTMLElement>("[data-underline]")) {
    const seed = 9 + n++ * 7;
    marks.push({
      el,
      draw: (hidden) => {
        const { svg, w, rc } = overlay(el, { x: 2, y: 0 }, true);
        svg.append(rc.curve([[3, 9], [w * 0.28, 12], [w * 0.62, 7], [w - 3, 10]], { seed, stroke: "currentColor", strokeWidth: 2.4, roughness: 1.3 }));
        if (hidden) prime(svg);
        return svg;
      },
    });
  }
  for (const el of document.querySelectorAll<HTMLElement>("[data-circle]")) {
    marks.push({
      el,
      draw: (hidden) => {
        const { svg, w, h, rc } = overlay(el, { x: 16, y: 12 });
        svg.append(rc.ellipse(w / 2, h / 2, w - 6, h - 6, { seed: 4, stroke: "currentColor", strokeWidth: 1.9, roughness: 1.6 }));
        if (hidden) prime(svg);
        return svg;
      },
    });
  }
  for (const m of marks) {
    let shown = reduceMotion.matches;
    m.draw(!shown);
    if (!shown) whenVisible(m.el, () => { shown = true; drawIn(m.el.querySelector<SVGSVGElement>(":scope > svg.sk-mark")!, 0.35); });
    let lastW = m.el.offsetWidth;
    new ResizeObserver(() => {
      if (m.el.offsetWidth === lastW) return;
      lastW = m.el.offsetWidth;
      m.draw(!shown);
    }).observe(m.el);
  }
}

// ---------- Hand-drawn frames: cards, tiles, buttons, boxes ----------
// Each framed element gets an SVG laid over its edge with a rough rounded rectangle. CSS
// borders stay underneath until the frame exists (.sk-on), so without script nothing breaks.

// Boxes only: buttons keep their plain, solid look.
const FRAMES: [selector: string, radius: number | "pill", kind?: "fill"][] = [
  [".tile", 16], [".callout", 16], [".doc-card", 14], [".plat", 14], [".bench", 16], [".more", 16],
  [".toast-x", 10], [".prompt", 10], [".chips span", 8], [".soon", 9],
  [".doc-quick a", 12], [".steps-list li", 12], [".callout-doc", 12], [".doc-foot", 14],
  [".side-search", 10], [".agent-grid span", 10], [".rel", 16],
];

// A rounded rectangle as a path rough.js can wobble (quadratic corners, no arcs).
function rounded(x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h - r} Q${x + w},${y + h} ${x + w - r},${y + h} H${x + r} Q${x},${y + h} ${x},${y + h - r} V${y + r} Q${x},${y} ${x + r},${y} Z`;
}

let seedCounter = 100;

function initFrames() {
  for (const [selector, radius, kind] of FRAMES) {
    for (const el of document.querySelectorAll<HTMLElement>(selector)) {
      if (el.dataset.skFramed) continue;
      el.dataset.skFramed = "1";
      let seed = seedCounter++;
      let shown = reduceMotion.matches;
      let lastW = 0;
      let lastH = 0;
      const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
      svg.classList.add("sk-box");
      if (kind === "fill") svg.classList.add("sk-fill");
      svg.setAttribute("aria-hidden", "true");

      const draw = (hidden: boolean) => {
        const w = el.offsetWidth;
        const h = el.offsetHeight;
        if (!w || !h) return;
        lastW = w;
        lastH = h;
        clear(svg);
        svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
        const rc = rough.svg(svg);
        const r = radius === "pill" ? h / 2 : radius;
        const inset = kind === "fill" ? 2 : 1.5;
        const opts: Options = { seed, stroke: "currentColor", strokeWidth: kind === "fill" ? 1.2 : 1.25, roughness: 0.9, bowing: 0.7 };
        if (kind === "fill") Object.assign(opts, { fill: "currentColor", fillStyle: "solid" });
        svg.append(rc.path(rounded(inset, inset, w - inset * 2, h - inset * 2, r), opts));
        if (hidden && kind !== "fill") prime(svg);
      };

      el.prepend(svg);
      el.classList.add("sk-host");
      draw(!shown);
      el.classList.add("sk-on");
      if (!shown) whenVisible(el, () => { shown = true; drawIn(svg, 0.05); });

      // Sketched again, a little differently, each time the pointer arrives.
      el.addEventListener("pointerenter", () => { seed = seedCounter++; draw(false); });
      new ResizeObserver(() => {
        if (el.offsetWidth === lastW && el.offsetHeight === lastH) return;
        draw(!shown);
      }).observe(el);
    }
  }
}

// ---------- Pencil rules between sections ----------
function initRules() {
  document.documentElement.classList.add("sketchy");
  let seed = 300;
  for (const band of document.querySelectorAll<HTMLElement>(".band")) {
    const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
    svg.classList.add("sk-rule");
    svg.setAttribute("aria-hidden", "true");
    band.prepend(svg);
    const s = seed++;
    const draw = () => {
      const w = svg.clientWidth;
      if (!w) return;
      clear(svg);
      svg.setAttribute("viewBox", `0 0 ${w} 12`);
      svg.append(rough.svg(svg).line(2, 6, w - 2, 6, { seed: s, stroke: "currentColor", strokeWidth: 1.1, roughness: 1.1, bowing: 2.2 }));
    };
    draw();
    new ResizeObserver(draw).observe(svg);
  }
}

// ---------- Ticks and arrows ----------
function initTicks() {
  let seed = 500;
  for (const tick of document.querySelectorAll<HTMLElement>(".tick")) {
    const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
    svg.setAttribute("viewBox", "0 0 16 14");
    svg.setAttribute("aria-hidden", "true");
    svg.append(rough.svg(svg).linearPath([[1.5, 7.5], [6, 12], [14.5, 1.5]], { seed: seed++, stroke: "currentColor", strokeWidth: 1.8, roughness: 1.1 }));
    tick.replaceChildren(svg);
    let shown = reduceMotion.matches;
    if (!shown) { prime(svg); whenVisible(tick, () => { shown = true; drawIn(svg, 0.2); }); }
  }
}

// A curly arrow from a handwritten note toward what it describes (drawn to the note's left).
function initNotes() {
  for (const note of document.querySelectorAll<HTMLElement>("[data-arrow]")) {
    const svg = document.createElementNS(NS, "svg") as SVGSVGElement;
    svg.classList.add("sk-arrow");
    svg.setAttribute("viewBox", "0 0 64 40");
    svg.setAttribute("aria-hidden", "true");
    const rc = rough.svg(svg);
    const o = { seed: 77, stroke: "currentColor", strokeWidth: 1.5, roughness: 1 };
    svg.append(
      rc.curve([[60, 8], [40, 4], [22, 14], [8, 30]], o),
      rc.line(8, 30, 10, 20, { ...o, seed: 78 }),
      rc.line(8, 30, 17, 27, { ...o, seed: 79 }),
    );
    note.prepend(svg);
    if (!reduceMotion.matches) { prime(svg); whenVisible(note, () => drawIn(svg, 0.9)); }
  }
}

export function initSketches() {
  // Text sizes decide where the marks go, so wait for the fonts.
  document.fonts.ready.then(() => {
    initFrames();
    initRules();
    initTicks();
    initNotes();
    initBench();
    initMarks();
  });
}
