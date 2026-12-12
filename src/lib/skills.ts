// Installed Claude Code skills, kept current: the backend watches the skill folders (yours, the
// active space's, and the plugin list) and says when something changed, so a skill you copy in,
// or one Claude Code writes, shows up by itself (backend: src-tauri/src/skills.rs).
//
// Cost: one folder listing a few seconds after start, then only when a skill folder changes.

import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { api } from "@/lib/api";
import { activeSpace, get, toast, useStore } from "@/state/store";
import type { InstalledSkill } from "@/types";

interface SkillsState {
  list: InstalledSkill[] | null;
  /** Paths of skills that turned up since the Skills page was last open. */
  fresh: string[];
}

export const useSkills = create<SkillsState>()(() => ({ list: null, fresh: [] }));

/** Paths Termium is adding itself right now: no "new skill" toast for those. */
const expected = new Set<string>();
export const expectSkill = (name: string) => expected.add(name.toLowerCase());

let loading: Promise<void> | null = null;
/** The project the list was last read for. */
let listedFor: string | undefined | null = null;
let again = false;

export function reloadSkills(): Promise<void> {
  if (loading) { again = true; return loading; }
  loading = (async () => {
    do {
      again = false;
      const project = activeSpace()?.path;
      const list = await api.skillsList(project).catch(() => null);
      if (!list) break;
      const prev = useSkills.getState().list;
      let fresh = useSkills.getState().fresh;
      if (prev) {
        const before = new Set(prev.map((s) => s.path.toLowerCase()));
        const added = list.filter((s) => !before.has(s.path.toLowerCase()));
        const surprising = added.filter((s) => !expected.has(s.name.toLowerCase()) && !expected.has(folderName(s.path)));
        for (const s of added) { expected.delete(s.name.toLowerCase()); expected.delete(folderName(s.path)); }
        // Another space's project skills aren't new, they're just that space's.
        const newOnes = surprising.filter((s) => s.scope !== "project" || listedFor === project);
        if (newOnes.length) {
          fresh = [...new Set([...fresh, ...newOnes.map((s) => s.path)])];
          const names = newOnes.map((s) => s.name);
          // With the page open you see it arrive (marked New); otherwise say so.
          if (!get().ui.skills) toast(`New skill${names.length > 1 ? "s" : ""}: ${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more` : ""} — Claude Code can use ${names.length > 1 ? "them" : "it"} now. See it in Skills (Ctrl+Shift+L).`, "success");
        }
        const paths = new Set(list.map((s) => s.path));
        fresh = fresh.filter((p) => paths.has(p));
      }
      listedFor = project;
      useSkills.setState({ list, fresh });
    } while (again);
  })().finally(() => { loading = null; });
  return loading;
}

const folderName = (path: string) => (path.split(/[\\/]/).pop() ?? "").toLowerCase();

export function markSkillsSeen() {
  if (useSkills.getState().fresh.length) useSkills.setState({ fresh: [] });
}

let started = false;
export function startSkills() {
  if (started) return;
  started = true;
  let timer = 0;
  void listen("skills-changed", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void reloadSkills(), 150);
  });
  let lastPath: string | undefined;
  const follow = () => {
    const path = activeSpace()?.path;
    if (path === lastPath) return;
    const first = lastPath === undefined;
    lastPath = path;
    void api.skillsWatch(path).catch(() => {});
    if (!first) void reloadSkills();
  };
  follow();
  void reloadSkills();
  useStore.subscribe((s, p) => { if (s.activeSpaceId !== p.activeSpaceId || s.spaces !== p.spaces) follow(); });
}
