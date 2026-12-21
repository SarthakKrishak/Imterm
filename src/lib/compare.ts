// Compare agents: one prompt, several agents, each in its own git worktree started from the
// same commit (backend: src-tauri/src/compare.rs). Each agent gets a space of its own, grouped
// under the run's name. You pick the result you like; it's applied to your main folder as
// uncommitted changes, after a checkpoint, and the other worktrees can be removed.

import { get, set, setUi, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { uid } from "@/lib/util";
import type { CompareEntry, CompareRun } from "@/types";

export const MAX_COMPARE = 5;

/** "Fix the pricing page copy" → "fix-the-pricing-page". */
export function slugOf(text: string): string {
  const s = text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "");
  return s || "task";
}

const nameOf = (agentId: string) => get().profiles.agents.find((a) => a.id === agentId)?.name ?? agentId;

function patchRun(id: string, f: (r: CompareRun) => CompareRun | null) {
  set((s) => ({
    compares: s.compares.flatMap((r) => {
      if (r.id !== id) return [r];
      const next = f(r);
      return next ? [next] : [];
    }),
  }));
}

/** Start a run: a worktree and a space per agent, each agent given the prompt once it's ready. */
export async function startCompare(spaceId: string, agentIds: string[], prompt: string): Promise<boolean> {
  const space = get().spaces.find((x) => x.id === spaceId);
  if (!space || agentIds.length < 2 || !prompt.trim()) return false;
  let head: Awaited<ReturnType<typeof api.compareHead>>;
  try {
    head = await api.compareHead(space.path);
  } catch (e) {
    toast(`Can't compare agents here — ${e}`, "error");
    return false;
  }
  const slug = `${slugOf(prompt)}-${uid().slice(0, 4).toLowerCase().replace(/[^a-z0-9]/g, "x")}`;
  const run: CompareRun = {
    id: uid(), prompt: prompt.trim(), repoRoot: head.root, baseSha: head.sha, baseBranch: head.branch,
    sourceSpaceId: spaceId, createdAt: Date.now(), entries: [],
  };
  set((s) => ({ compares: [run, ...s.compares] }));
  let groupId: string | undefined;
  const failed: string[] = [];
  // One at a time: `git worktree add` takes a lock on the repo.
  for (const agentId of agentIds) {
    const branch = `compare/${slug}/${agentId}`;
    try {
      const dir = await api.worktreeAdd(head.root, branch);
      const sp = A.addSpace(dir, `${nameOf(agentId)} · ${slug}`, groupId);
      if (!groupId) groupId = A.createGroup([sp.id], `Compare · ${prompt.trim().split("\n")[0].slice(0, 40)}`);
      const entry: CompareEntry = { agentId, branch, dir, spaceId: sp.id };
      patchRun(run.id, (r) => ({ ...r, entries: [...r.entries, entry] }));
      const paneId = A.launchAgent(agentId, { spaceId: sp.id, cwd: dir, tabName: nameOf(agentId) });
      if (paneId) A.deliverPrompt(paneId, run.prompt);
      else failed.push(nameOf(agentId));
    } catch (e) {
      failed.push(`${nameOf(agentId)} (${e})`);
    }
  }
  if (!get().compares.find((r) => r.id === run.id)?.entries.length) {
    patchRun(run.id, () => null);
    toast(`Couldn't start the comparison — ${failed.join(", ")}`, "error");
    return false;
  }
  if (failed.length) toast(`Some agents didn't start — ${failed.join(", ")}`, "error");
  else toast(`${agentIds.length} agents are on it — Each works in its own worktree. Compare their results in Changes → Compare.`, "success");
  if (head.dirty) toast("Your uncommitted changes aren't included — The agents started from your last commit.", "info");
  setUi({ changes: true, changesTab: "compare", inbox: false, clipboard: false, code: false });
  return true;
}

/** Apply one agent's result to the main folder (after a checkpoint). */
export function applyResult(runId: string, entry: CompareEntry, files: number) {
  const run = get().compares.find((r) => r.id === runId);
  if (!run) return;
  const name = nameOf(entry.agentId);
  setUi({
    prompt: {
      title: `Apply ${name}'s changes?`,
      message: `${files === 1 ? "Its changed file goes" : `Its ${files} changed files go`} into ${run.baseBranch ?? "your main folder"} as uncommitted changes, for you to review and commit. A checkpoint is taken first, so you can undo this from Checkpoints.`,
      confirmOnly: true,
      confirmLabel: "Apply changes",
      onSubmit: async () => {
        try {
          const r = await api.compareApply(run.repoRoot, entry.dir, run.baseSha, `${name}'s result`);
          patchRun(runId, (x) => ({ ...x, entries: x.entries.map((e) => (e.dir === entry.dir ? { ...e, appliedAt: Date.now() } : e)) }));
          if (r.conflicts.length) {
            toast(`Applied with conflicts — Resolve them in ${r.conflicts.slice(0, 3).join(", ")}${r.conflicts.length > 3 ? ` and ${r.conflicts.length - 3} more` : ""}.`, "error");
          } else {
            toast(`${name}'s changes are applied — ${r.files} file${r.files === 1 ? "" : "s"}. Review them in Changes.`, "success");
          }
          const src = get().spaces.find((s) => s.id === run.sourceSpaceId);
          if (src) A.refreshGit(src.id);
        } catch (e) {
          toast(`Couldn't apply the changes — ${e}`, "error");
        }
      },
    },
  });
}

async function removeOne(run: CompareRun, entry: CompareEntry): Promise<string | null> {
  if (get().spaces.some((s) => s.id === entry.spaceId) && !A.removeSpacesNow([entry.spaceId])) {
    return `${nameOf(entry.agentId)}: close its unsaved files in Code first`;
  }
  // Windows keeps a folder locked while a process still runs in it: give the agent a moment to exit.
  for (const wait of [600, 1500, 3000]) {
    await new Promise((r) => setTimeout(r, wait));
    try {
      await api.compareRemove(run.repoRoot, entry.dir, entry.branch);
      return null;
    } catch (e) {
      if (wait === 3000) return `${nameOf(entry.agentId)}: ${e}`;
    }
  }
  return null;
}

/** Remove agents' worktrees (folder, branch, space and tabs). Asks first. */
export function removeEntries(runId: string, dirs: string[]) {
  const run = get().compares.find((r) => r.id === runId);
  if (!run) return;
  const entries = run.entries.filter((e) => dirs.includes(e.dir));
  if (!entries.length) return;
  const names = entries.map((e) => nameOf(e.agentId)).join(", ");
  const unapplied = entries.some((e) => !e.appliedAt);
  setUi({
    prompt: {
      title: entries.length === 1 ? `Remove ${names}'s worktree?` : `Remove ${entries.length} worktrees?`,
      message: `Closes ${entries.length === 1 ? "its tabs" : "their tabs"} and deletes ${entries.length === 1 ? "the folder and branch" : "their folders and branches"} (${names}).${unapplied ? " Changes you haven't applied are lost." : ""}`,
      confirmOnly: true,
      danger: true,
      confirmLabel: "Remove",
      onSubmit: async () => {
        const errors: string[] = [];
        for (const e of entries) {
          const err = await removeOne(run, e);
          if (err) errors.push(err);
          else patchRun(runId, (r) => {
            const left = r.entries.filter((x) => x.dir !== e.dir);
            return left.length ? { ...r, entries: left } : null;
          });
        }
        if (errors.length) toast(`Some worktrees weren't removed — ${errors.join("; ")}`, "error");
        else toast(entries.length === 1 ? "Worktree removed" : `${entries.length} worktrees removed`, "success");
      },
    },
  });
}

/** Forget a run without touching its worktrees (they stay as ordinary spaces). */
export function forgetRun(runId: string) {
  patchRun(runId, () => null);
}
