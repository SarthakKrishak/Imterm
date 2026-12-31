// Counts this PC as one that uses Termium, once a day, unless that's turned off in Settings →
// General. What is sent, and how often, is up to the backend (src-tauri/src/usercount.rs).

import { get } from "@/state/store";
import { api } from "@/lib/api";

const FIRST_MS = 60_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

/** Not before the first-run setup is done: that's where a new user can say no. */
const report = () => {
  const { countMe, onboarded } = get().settings;
  if (countMe && onboarded) api.countPc(true).catch(() => {}); // offline: next time
};

let started = false;
export function startUserCount() {
  if (started) return;
  started = true;
  setTimeout(report, FIRST_MS);
  setInterval(report, EVERY_MS);
}
