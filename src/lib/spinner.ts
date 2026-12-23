// Turns the "working" marks (.st-working). A CSS animation would make the browser draw 60 frames a
// second for as long as any agent works, even when the mark moves only 12 times: with four agents
// that was about a tenth of its CPU. A working agent is drawing anyway, so the marks move in the
// frames its output causes, and by themselves, slowly, only while everything is quiet.

const marks = document.getElementsByClassName("st-working") as HTMLCollectionOf<HTMLElement>;
const still = window.matchMedia("(prefers-reduced-motion: reduce)");
const STEP_DEG = 45;
/** Least time between two steps, and the wait before a step without any output. */
const STEP_MS = 110;
const QUIET_MS = 220;

let last = 0;
let deg = 0;
let timer = 0;

/** Called with every piece of terminal output, so it must cost nothing when there's nothing to turn. */
export function turnSpinners(now = performance.now()) {
  if (now - last < STEP_MS || !marks.length) return;
  last = now;
  // Behind other windows nobody sees it turn; the next output after that starts it again.
  if (document.hidden || still.matches || document.documentElement.classList.contains("covered")) return;
  deg = (deg + STEP_DEG) % 360;
  for (const m of marks) m.style.transform = `rotate(${deg}deg)`;
  clearTimeout(timer);
  timer = window.setTimeout(() => turnSpinners(), QUIET_MS);
}
