// Reusable prompts for the composer. Stored in %APPDATA%\Termium\snippets.json.

import { api, protectStore } from "@/lib/api";
import { uid } from "@/lib/util";
import { get, set } from "@/state/store";
import type { Snippet } from "@/types";

export const DEFAULT_SNIPPETS: Snippet[] = [
  { id: "review", name: "Review my changes", text: "Review the uncommitted changes in this repository. List real bugs, risky edits and missing tests, most important first. Don't change any files." },
  { id: "tests", name: "Write tests", text: "Write focused tests for the code you just changed. Follow the existing test style and run them." },
  { id: "explain", name: "Explain this error", text: "Explain what caused the last error in plain language, then fix it with the smallest safe change." },
  { id: "commit", name: "Commit message", text: "Write a concise conventional commit message for the current changes. Don't commit." },
  { id: "plan", name: "Plan before coding", text: "Before writing any code, give me a short step-by-step plan for this task and wait for my go-ahead." },
];

let timer: number | null = null;
const persist = () => {
  if (timer) clearTimeout(timer);
  timer = window.setTimeout(flushSnippets, 400);
};

/** Write a pending (debounced) change now. */
export function flushSnippets(): Promise<void> {
  if (!timer) return Promise.resolve();
  clearTimeout(timer);
  timer = null;
  return api.saveAny("snippets", { version: 1, items: get().snippets }).catch(() => {});
}

export async function loadSnippets() {
  const data = await api.loadAny<{ items?: Snippet[] }>("snippets").catch((e) => { protectStore("snippets", e); return null; });
  if (data && (!Array.isArray(data.items) || data.items.some((s) => typeof s?.text !== "string"))) {
    return protectStore("snippets", "Unsupported snippets format.");
  }
  set({ snippets: data?.items ?? DEFAULT_SNIPPETS });
}

export function addSnippet(name: string, text: string) {
  set((s) => ({ snippets: [...s.snippets, { id: uid(), name: name.trim(), text }] }));
  persist();
}

export function removeSnippet(id: string) {
  set((s) => ({ snippets: s.snippets.filter((x) => x.id !== id) }));
  persist();
}
