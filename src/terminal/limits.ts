// Usage limits, read from what agents print. Free of imports so it can be tested on its own
// (scripts/test-limits.mjs).
//   Codex:       "You've hit your usage limit. Upgrade to Pro (…) or try again at 3:05 PM."
//                "… or try again at 3:05 PM on 6 Dec 2026." / "… try again in 2 hours 14 minutes."
//   Claude Code: "Claude usage limit reached. Your limit will reset at 7pm (Asia/Kolkata)."
//                "5-hour limit reached ∙ resets 3am", "usage limit; resets 3pm"
// Claude Code continues by itself when its limit resets; Codex doesn't, so Termium can.

export interface LimitInfo {
  /** When the limit resets (ms since epoch), when the agent says. */
  resetAt?: number;
  /** "3:05 PM", "tomorrow 7 PM", "in 2 h 14 min": for the sidebar. */
  label?: string;
  /** The words that gave the time: the same words are the same limit, however often it's read. */
  key?: string;
}

/** A clock time this recently passed is today's, not tomorrow's: the message is still showing. */
const JUST_PASSED_MS = 10 * 60_000;

const HIT = [/you[’']?ve hit your usage limit/i, /usage limit reached/i, /\blimit reached\b.*\bresets?\b/i];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function at(h: number, m: number, ampm: string | undefined, now: Date, date?: Date): Date {
  let hh = h % 12;
  if (ampm) { if (/p/i.test(ampm)) hh += 12; } else hh = h; // 24-hour clock
  const d = new Date(date ?? now);
  d.setHours(hh, m, 0, 0);
  if (!date && d.getTime() <= now.getTime() - JUST_PASSED_MS) d.setDate(d.getDate() + 1); // "3 PM" already passed: tomorrow
  return d;
}

const fmt = (d: Date, now: Date) => {
  const t = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86_400_000);
  return days === 0 ? t : days === 1 ? `tomorrow ${t}` : `${d.toLocaleDateString([], { day: "numeric", month: "short" })} ${t}`;
};

const keyOf = (words: string) => words.replace(/\s/g, "").toLowerCase();

/**
 * Which limit a pane is waiting out. An agent's message stays on screen, and is read again on
 * every change there: "try again in 2 hours" mustn't start the two hours over, and a limit
 * already dealt with mustn't count as a new one.
 */
export class LimitWatch {
  private waiting?: string;
  private done?: string;

  /** Is this one to start waiting for? */
  isNew(lim: LimitInfo): boolean {
    return !!lim.resetAt && lim.key !== this.waiting && lim.key !== this.done;
  }
  start(lim: LimitInfo) {
    this.waiting = lim.key;
    this.done = undefined;
  }
  /** The wait is over, whether or not anything was done about it. */
  finish() {
    this.done = this.waiting;
    this.waiting = undefined;
  }
  /** No limit on screen any more: the next one is new, even in the same words. */
  gone() {
    this.done = undefined;
  }
}

/** The usage limit shown in these screen lines, or null if there's none. */
export function parseLimit(lines: string[], now = new Date()): LimitInfo | null {
  // Only the last lines count: an old message scrolled up is history, not the current state.
  const text = lines.slice(-12).join(" ").replace(/\s+/g, " ");
  if (!HIT.some((re) => re.test(text))) return null;

  // "try again in 2 hours 14 minutes" / "resets in 3h"
  const rel = /(?:try again|resets?) in ((?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m)\s*)+)/i.exec(text);
  if (rel) {
    let ms = 0;
    for (const [, n, u] of rel[1].matchAll(/(\d+)\s*(days?|d|hours?|hrs?|h|minutes?|mins?|m)/gi)) {
      const k = u.toLowerCase();
      ms += Number(n) * (k.startsWith("d") ? 86_400_000 : k.startsWith("h") ? 3_600_000 : 60_000);
    }
    if (ms > 0) {
      const d = new Date(now.getTime() + ms);
      return { resetAt: d.getTime(), label: fmt(d, now), key: keyOf(rel[0]) };
    }
  }

  // "try again at 3:05 PM on 6 Dec 2026", "resets 3am", "will reset at 7pm (Asia/Kolkata)"
  const abs = /(?:try again at|resets?(?: at)?|reset at)\s+(\d{1,2})(?::(\d{2}))?\s*([ap]\.?m\.?)?(?:\s+on\s+(\d{1,2})\s+([a-z]{3})[a-z]*\s+(\d{4}))?/i.exec(text);
  if (abs) {
    const h = Number(abs[1]);
    const m = Number(abs[2] ?? 0);
    const ampm = abs[3];
    if (h <= 24 && m < 60 && (ampm || abs[2])) {
      let date: Date | undefined;
      if (abs[4]) {
        const mon = MONTHS.indexOf(abs[5].toLowerCase());
        if (mon >= 0) date = new Date(Number(abs[6]), mon, Number(abs[4]));
      }
      const d = at(h, m, ampm, now, date);
      return { resetAt: d.getTime(), label: fmt(d, now), key: keyOf(abs[0]) };
    }
  }
  return {};
}
