import { useEffect, useRef } from "react";

// A quiet dot-matrix backdrop: clusters of dots on a fine grid, thinning out toward the middle
// where the content sits, with a few sparkle marks. Drawn once per size (and per seed) on a
// canvas, never animated: an idle Termium spends nothing on it.

const STEP = 6; // grid spacing, CSS px
const CELL = 72; // noise lattice size, CSS px

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Smooth value noise on a lattice of random values (0..1). */
function valueNoise(cols: number, rows: number, rand: () => number) {
  const grid = Array.from({ length: (cols + 2) * (rows + 2) }, rand);
  const at = (x: number, y: number) => grid[y * (cols + 2) + x];
  const smooth = (t: number) => t * t * (3 - 2 * t);
  return (x: number, y: number) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    const tx = smooth(x - xi), ty = smooth(y - yi);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

// 4x4 ordered-dither thresholds: dots switch on in a regular pattern as density rises, which
// gives the blocky clusters their texture.
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => (v + 0.5) / 16);

/** The area kept clear for content, as fractions of the canvas: centre x/y and radii. */
export type Clear = [cx: number, cy: number, rx: number, ry: number];

function draw(canvas: HTMLCanvasElement, seed: number, clear: Clear) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  const rand = rng(seed);
  const cols = Math.ceil(w / CELL) + 1, rows = Math.ceil(h / CELL) + 1;
  const n1 = valueNoise(cols, rows, rand);
  const n2 = valueNoise(cols * 2, rows * 2, rand);
  const cx = w * clear[0], cy = h * clear[1];
  const rx = w * clear[2], ry = h * clear[3];

  for (let gy = 0, j = 0; gy < h; gy += STEP, j++) {
    for (let gx = 0, i = 0; gx < w; gx += STEP, i++) {
      let d = 0.72 * n1(gx / CELL, gy / CELL) + 0.28 * n2((gx / CELL) * 2, (gy / CELL) * 2);
      d = Math.max(0, (d - 0.44) / 0.56); // only the upper part of the noise makes clusters
      d = Math.min(1, Math.pow(d, 1.1) * 1.35);
      // Keep the content area clear, fading in from its edge.
      const e = ((gx - cx) / rx) ** 2 + ((gy - cy) / ry) ** 2;
      d *= Math.max(0, Math.min(1, (e - 0.85) * 1.4));
      const on = d > BAYER[(j % 4) * 4 + (i % 4)];
      // A sprinkle of lone dots across the rest of the field.
      const lone = !on && e > 1 && rand() < 0.004;
      if (!on && !lone) continue;
      ctx.fillStyle = on ? `rgba(255,255,255,${(0.16 + d * 0.3).toFixed(3)})` : "rgba(255,255,255,0.22)";
      ctx.fillRect(gx, gy, 2, 2);
    }
  }
  // Sparkles: small plus marks.
  ctx.fillStyle = "rgba(255,255,255,0.28)";
  const sparkles = Math.round((w * h) / 90_000);
  for (let k = 0; k < sparkles; k++) {
    const x = Math.round(rand() * w), y = Math.round(rand() * h);
    if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 < 1.2) continue;
    ctx.fillRect(x - 3, y, 7, 1);
    ctx.fillRect(x, y - 3, 1, 7);
  }
}

export function DotField({ seed, clear = [0.5, 0.36, 0.38, 0.32] }: { seed: number; clear?: Clear }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = clear.join(",");
  useEffect(() => {
    const c = ref.current;
    if (!c) return;
    const area = key.split(",").map(Number) as Clear;
    let frame = 0;
    const redraw = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => draw(c, seed, area));
    };
    redraw();
    const ro = new ResizeObserver(redraw);
    ro.observe(c);
    return () => { ro.disconnect(); cancelAnimationFrame(frame); };
  }, [seed, key]);
  return <canvas ref={ref} className="dotfield" aria-hidden />;
}
