// Attention sounds, synthesized with Web Audio (no audio files to ship or decode).
// "needs" is a bright two-note rise that asks for you; "done" is a soft three-note chord
// that settles. They're distinct enough to tell apart without looking.

export type Chime = "needs" | "done";

let ctx: AudioContext | null = null;
let lastPlayed = 0;

function audio(): AudioContext | null {
  try {
    ctx ??= new AudioContext({ latencyHint: "interactive" });
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

// An open audio context keeps Windows rendering silence: a process of its own, steady CPU, and an
// active audio stream for as long as it's open. So it exists only while a chime plays. (No
// click is needed first: lib.rs starts the webview with autoplay allowed.)
let closing: number | null = null;
function closeAfter(ms: number) {
  if (closing != null) clearTimeout(closing);
  closing = window.setTimeout(() => {
    closing = null;
    const c = ctx;
    ctx = null;
    c?.close().catch(() => {});
  }, ms);
}

function note(ac: AudioContext, out: AudioNode, freq: number, at: number, dur: number, gain: number) {
  // A sine body plus a quiet octave-up triangle gives a bell-like tone without harshness.
  for (const [type, mult, level] of [["sine", 1, 1], ["triangle", 2, 0.18]] as const) {
    const osc = ac.createOscillator();
    const g = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq * mult, at);
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(gain * level, at + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    osc.connect(g).connect(out);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  }
}

/**
 * Play an attention chime. `volume` is 0–1. Several agents changing state together
 * produce one sound, not a pile-up.
 */
export function playChime(kind: Chime, volume = 0.7, force = false) {
  const now = performance.now();
  if (volume <= 0 || (!force && now - lastPlayed < 1200)) return;
  lastPlayed = now;
  const ac = audio();
  if (!ac) return;
  closeAfter(3000); // the longest chime is about 1.3 s
  const master = ac.createGain();
  master.gain.value = Math.min(1, volume) * 0.32;
  master.connect(ac.destination);
  const t = ac.currentTime + 0.02;
  if (kind === "needs") {
    note(ac, master, 659.25, t, 0.32, 1); // E5
    note(ac, master, 987.77, t + 0.13, 0.55, 1); // B5
  } else {
    note(ac, master, 523.25, t, 0.9, 0.7); // C5
    note(ac, master, 659.25, t + 0.07, 0.9, 0.6); // E5
    note(ac, master, 783.99, t + 0.14, 1.1, 0.6); // G5
  }
}
