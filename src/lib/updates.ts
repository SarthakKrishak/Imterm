// Updates. Release builds check https://termium.imaginum.in/updates/latest.json, falling back to
// the old https://imterm.vercel.app address (both in tauri.conf.json), a little after launch and
// every 6 hours. An update is offered, never forced:
// the status bar shows "Update to x.y" and the user decides when. Installing downloads and
// verifies the signed installer first; only then are sessions saved and ended, and the installer
// runs (it closes Termium and starts the new version, where agents resume).
//
// After an update, the first launch shows What's new for the versions the user hasn't seen.

import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { get, set, setUi, toast } from "@/state/store";
import { api } from "@/lib/api";
import { RELEASES } from "@/lib/releases";

const FIRST_CHECK_MS = 20_000;
const EVERY_MS = 6 * 60 * 60 * 1000;

let pending: Update | null = null;
let started = false;

const patch = (p: Partial<NonNullable<ReturnType<typeof get>["ui"]["update"]>>) =>
  set((s) => ({ ui: { ...s.ui, update: s.ui.update ? { ...s.ui.update, ...p } : null } }));

/** Compare dotted versions ("0.2.0" < "0.10.0"). */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

async function checkNow(manual = false) {
  try {
    const u = await check();
    if (!u) {
      if (manual) toast("Termium is up to date", "success");
      return;
    }
    const known = get().ui.update?.version === u.version;
    pending = u;
    if (!known) {
      set((s) => ({ ui: { ...s.ui, update: { version: u.version, notes: u.body ?? "", state: "available" } } }));
      toast(`Termium ${u.version} is available — Click "Update" in the status bar when it suits you.`, "info");
    }
  } catch (e) {
    if (manual) toast(`Couldn't check for updates — ${String(e)}`, "error");
  }
}

/** Start background checks (release builds only: debug builds have no signed releases). */
export async function startUpdateChecks() {
  if (started) return;
  started = true;
  const info = await api.appInfo().catch(() => null);
  if (!info?.isRelease || info.profile) return; // test profiles never update themselves
  setTimeout(() => void checkNow(), FIRST_CHECK_MS);
  setInterval(() => void checkNow(), EVERY_MS);
}

export const checkForUpdatesNow = () => checkNow(true);

/** Running agents are stopped by the update; ask first. */
export function requestInstall() {
  const agents = Object.values(get().panes).filter((p) => p.agentId && (p.state === "working" || p.state === "needs_you"));
  if (!agents.length) return void install();
  setUi({
    prompt: {
      title: `Update now? ${agents.length} agent${agents.length > 1 ? "s are" : " is"} still working`,
      message: "Termium restarts to update, which stops them. Your layout comes back and Claude Code, Codex and OpenCode pick up their last conversation.",
      confirmOnly: true,
      confirmLabel: "Update and restart",
      onSubmit: () => void install(),
    },
  });
}

async function install() {
  const u = pending;
  if (!u) return;
  try {
    let total = 0;
    let got = 0;
    patch({ state: "downloading", progress: 0, error: undefined });
    // Download (and verify the signature) first: if this fails, nothing has been stopped.
    await u.download((ev) => {
      if (ev.event === "Started") total = ev.data.contentLength ?? 0;
      else if (ev.event === "Progress") {
        got += ev.data.chunkLength;
        if (total) patch({ progress: Math.min(1, got / total) });
      }
    });
    patch({ state: "installing", progress: 1 });
    const { saveSessionNow } = await import("@/state/actions");
    await saveSessionNow().catch(() => {});
    await api.prepareForUpdate().catch(() => {});
    await u.install(); // the installer closes Termium and opens the new version
    await relaunch();
  } catch (e) {
    patch({ state: "error", error: String(e) });
    toast(`The update didn't install — ${String(e)}`, "error");
  }
}

/** On launch: show What's new once if Termium was updated since the user last saw it. */
export async function maybeShowWhatsNew() {
  const s = get().settings;
  const info = await api.appInfo().catch(() => null);
  if (!info) return;
  const current = info.version;
  if (!s.onboarded) return; // a fresh install: onboarding records the version instead
  if (s.lastSeenVersion && compareVersions(s.lastSeenVersion, current) >= 0) return;
  if (!unseenReleases(current).length) return;
  setUi({ whatsNew: true });
}

/** The releases to show: newer than what the user last saw, up to the running version. */
export function unseenReleases(current: string) {
  const last = get().settings.lastSeenVersion;
  // No record (an install from before What's new existed): just this release, not all history.
  if (!last) return RELEASES.filter((r) => r.version === current);
  return RELEASES.filter((r) => compareVersions(r.version, current) <= 0 && compareVersions(r.version, last) > 0);
}
