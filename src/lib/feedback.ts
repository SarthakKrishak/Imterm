// Feedback: opens a prefilled GitHub issue in the browser. Only the Termium version is filled in,
// never paths, usernames or anything else from this PC.
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "@/lib/api";

export const FEEDBACK_REPO = "https://github.com/SarthakKrishak/Imterm";
export const MAKER_URL = "https://x.com/krishak_sarthak";

export type FeedbackKind = "bug" | "idea";

const TEMPLATES: Record<FeedbackKind, { title: string; body: string }> = {
  bug: {
    title: "Bug: ",
    body: "**What happened?**\n\n\n**What did you expect?**\n\n\n**Steps to reproduce**\n1. \n2. \n\n**Agent / shell involved** (e.g. Claude Code in PowerShell)\n\n",
  },
  idea: {
    title: "Idea: ",
    body: "**What would you like Termium to do?**\n\n\n**Why would it help you?**\n\n",
  },
};

export async function sendFeedback(kind: FeedbackKind = "bug") {
  let version = "";
  try { version = (await api.appInfo()).version; } catch { /* still open the form */ }
  const t = TEMPLATES[kind];
  const body = `${t.body}---\nTermium ${version || "(unknown version)"} on Windows`;
  const url = `${FEEDBACK_REPO}/issues/new?title=${encodeURIComponent(t.title)}&body=${encodeURIComponent(body)}`;
  await openUrl(url).catch(() => {});
}

export function openMaker() {
  void openUrl(MAKER_URL).catch(() => {});
}
