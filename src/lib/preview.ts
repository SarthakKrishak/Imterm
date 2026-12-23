// The preview window (src-tauri/src/preview.rs): your running app in its own window, with a
// "Pick element" button. A picked element lands in the prompt of the agent in the space the
// preview was opened from (not sent: you add what to change, then press Enter).

import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { get, agentName, toast } from "@/state/store";
import { api } from "@/lib/api";
import { agentPaneIn } from "@/lib/review";
import { isSshPane } from "@/lib/ssh";
import * as reg from "@/terminal/registry";

let previewSpaceId: string | null = null;
const LAST_KEY = "termium.previewUrl";

/** Local addresses the terminals in a space have printed (dev servers), newest first. */
export function detectUrls(spaceId: string): string[] {
  const s = get();
  const found: string[] = [];
  const re = /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]|[\w-]+\.localhost)(?::\d{2,5})?(?:\/[^\s'"`)\]<>]*)?/g;
  const panes = Object.values(s.panes).filter((p) => p.spaceId === spaceId).sort((a, b) => b.stateSince - a.stateSince);
  for (const p of panes) {
    const lines = reg.screenTail(p.id, 300);
    for (let i = lines.length - 1; i >= 0; i--) {
      for (const m of lines[i].match(re) ?? []) {
        const url = m.replace("0.0.0.0", "localhost").replace(/[.,;:]+$/, "");
        if (!found.includes(url)) found.push(url);
      }
    }
  }
  return found.slice(0, 6);
}

export function lastPreviewUrl(): string {
  try { return localStorage.getItem(LAST_KEY) ?? ""; } catch { return ""; }
}

/** "localhost:3000" → "http://localhost:3000". */
export function normalizeUrl(raw: string): string {
  const t = raw.trim();
  if (!t) return t;
  if (/^https?:\/\//i.test(t)) return t;
  if (/^(localhost|127\.|\[::1\]|[\w.-]+:\d+)/i.test(t)) return `http://${t}`;
  return `https://${t}`;
}

export async function openPreview(rawUrl: string, spaceId: string): Promise<boolean> {
  const url = normalizeUrl(rawUrl);
  if (!url) return false;
  previewSpaceId = spaceId;
  try {
    await api.previewOpen(url);
    try { localStorage.setItem(LAST_KEY, url); } catch { /* storage unavailable */ }
    return true;
  } catch (e) {
    const overSsh = Object.values(get().panes).some((p) => p.spaceId === spaceId && isSshPane(p));
    toast(`Couldn't open the preview — ${e}${overSsh && /^Nothing is running/.test(String(e)) ? " If it runs on an SSH host, forward its port in Settings, SSH and remote." : ""}`, "error");
    return false;
  }
}

/** The palette's one-step preview: the newest address in this space that something is running at. */
export async function previewSpace(spaceId: string): Promise<boolean> {
  const last = lastPreviewUrl();
  const urls = [...new Set([...detectUrls(spaceId), ...(last ? [last] : [])])];
  const up = urls.length ? await api.previewProbe(urls).catch(() => urls.map(() => true)) : [];
  const url = urls.find((_, i) => up[i]);
  if (url) return openPreview(url, spaceId);
  toast(urls.length ? `Nothing is running at ${urls[0].replace(/^https?:\/\//, "")} — Start your dev server, then try again.` : "No address to preview yet — Start your dev server, or type an address under Preview in the status bar.", "info");
  return false;
}

interface Pick {
  url?: string;
  selector?: string;
  component?: string | null;
  source?: string | null;
  size?: string;
  text?: string;
  styles?: string;
  html?: string;
}

/** Text from the page, on one line. Control characters go: an escape code in it could end the paste early and type a command. */
// eslint-disable-next-line no-control-regex
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\x00-\x1f\x7f-\x9f]+/g, " ").slice(0, max) : "");

/** What the agent gets: enough to find the element in the code and see how it looks now. */
export function formatPick(p: Pick): string {
  const lines = [`[Element from the preview of ${str(p.url, 300)}]`];
  if (p.component) lines.push(`Component: ${str(p.component, 80)}${p.source ? ` (${str(p.source, 200)})` : ""}`);
  else if (p.source) lines.push(`Source: ${str(p.source, 200)}`);
  lines.push(`Selector: ${str(p.selector, 400)}`);
  if (p.size) lines.push(`Size: ${str(p.size, 20)}`);
  if (p.text) lines.push(`Text: "${str(p.text, 160)}"`);
  if (p.html) lines.push(`HTML: ${str(p.html, 800)}`);
  if (p.styles) lines.push(`Computed styles: ${str(p.styles, 900)}`);
  lines.push("", "Change this element: ");
  return lines.join("\n");
}

let listening = false;
export function startPreviewListener() {
  if (listening) return;
  listening = true;
  void listen<Pick>("preview-pick", async (ev) => {
    const spaceId = previewSpaceId && get().spaces.some((s) => s.id === previewSpaceId) ? previewSpaceId : get().activeSpaceId;
    const text = formatPick(ev.payload ?? {});
    const paneId = agentPaneIn(spaceId);
    if (!paneId) {
      await api.clipboardWrite(text).catch(() => {});
      toast("Element copied — No agent is running in this space, so it's on your clipboard.", "info");
      return;
    }
    reg.pasteText(paneId, text);
    await getCurrentWindow().setFocus().catch(() => {});
    reg.focus(paneId);
    const p = get().panes[paneId];
    toast(`Element added to ${p ? agentName(get(), p) : "the agent"}'s prompt — Say what to change, then press Enter.`, "success");
  });
}
