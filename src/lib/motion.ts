// One clock for every "working" spinner in the app.
//
// A CSS `animation: infinite` makes Chromium produce a frame on every vsync for as long as it
// runs, which is the whole length of an agent's task. Measured on ten spinners: 60 fps CSS cost
// ~6% of a core over idle, `steps()` cost more (it leaves the compositor), and this clock at
// 4 fps costs ~1.5%. Spinners turn in 45° steps, slower while Termium is in the background,
// and not at all while it's minimised (the webview is hidden then, see src-tauri/src/memory.rs).

import { useStore } from "@/state/store";

const FOCUSED_MS = 250;
const BACKGROUND_MS = 500;

const spinners = document.getElementsByClassName("st-working") as HTMLCollectionOf<HTMLElement>;
let step = 0;
let timer: number | null = null;
let every = 0;

function tick() {
  if (!spinners.length || document.hidden) return;
  step = (step + 1) % 8;
  const v = String(step);
  for (let i = 0; i < spinners.length; i++) spinners[i].style.setProperty("--spin", v);
}

function run(ms: number) {
  if (ms === every) return;
  every = ms;
  if (timer) clearInterval(timer);
  timer = window.setInterval(tick, ms);
}

export function startMotion() {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  run(useStore.getState().windowFocused ? FOCUSED_MS : BACKGROUND_MS);
  useStore.subscribe((s, prev) => {
    if (s.windowFocused !== prev.windowFocused) run(s.windowFocused ? FOCUSED_MS : BACKGROUND_MS);
  });
}
