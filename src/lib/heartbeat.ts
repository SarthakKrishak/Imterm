// One timer for everything Termium checks now and then (git, agent teams, tokens, plan usage).
// Each used to keep its own setInterval; together they woke the computer several times a second
// for nothing. Jobs share a beat, so their checks land on the same wake-up, and while Termium is
// minimised there is no timer at all: nobody is looking, and each job catches up when it's shown.

const BEAT_MS = 5000;

interface Job { every: number; run: () => void; last: number }
const jobs = new Set<Job>();
let timer: number | null = null;

function beat() {
  const now = Date.now();
  // Half a beat of slack: a job due at the next beat runs now rather than a whole beat late.
  for (const j of jobs) if (now - j.last >= j.every - BEAT_MS / 2) { j.last = now; j.run(); }
}

function sync() {
  const on = !document.hidden && jobs.size > 0;
  if (on && timer == null) timer = window.setInterval(beat, BEAT_MS);
  else if (!on && timer != null) { clearInterval(timer); timer = null; }
}

document.addEventListener("visibilitychange", () => {
  sync();
  if (!document.hidden) beat();
});

/** Run `run` about every `ms` (rounded to the shared beat) while Termium is on screen. */
export function every(ms: number, run: () => void): () => void {
  const job: Job = { every: ms, run, last: Date.now() };
  jobs.add(job);
  sync();
  return () => { jobs.delete(job); sync(); };
}
