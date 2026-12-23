// SSH hosts as terminal profiles: the ones saved in Settings, and the names in ~/.ssh/config.
// They sit in the same list as the local shells, with the kind "ssh", so tabs, splits, the
// sidebar and a restored session treat them alike. The connection itself is ssh.rs.
import type { PaneInfo, ShellProfile, SshConfigHost, SshHost, SshTarget } from "@/types";

const SAVED = "ssh:";
const CONFIG = "ssh:config:";

export const isSshProfile = (id: string | undefined) => !!id?.startsWith(SAVED);
/** This pane is a terminal on another machine: its folders and files aren't on this PC. */
export const isSshPane = (p: Pick<PaneInfo, "profileId">) => isSshProfile(p.profileId);

export const newSshHost = (id: string): SshHost => ({ id, name: "", host: "", user: "", port: null, keyFile: "", folder: "", command: "", forwards: "", options: "" });

/** "me@box:2222", as people write it. */
export function sshAddress(h: SshHost): string {
  const user = h.user && !h.host.includes("@") ? `${h.user}@` : "";
  return `${user}${h.host}${h.port && h.port !== 22 ? `:${h.port}` : ""}`;
}

export function sshProfiles(saved: SshHost[], config: SshConfigHost[]): ShellProfile[] {
  return [
    ...saved.map((h) => ({ id: SAVED + h.id, name: h.name || h.host, kind: "ssh", program: sshAddress(h), args: [] })),
    ...config.map((c) => ({ id: CONFIG + c.alias, name: c.alias, kind: "ssh", program: c.detail, args: [] })),
  ];
}

/** What to connect to for a profile, or null when its saved host was removed. */
export function sshTarget(profileId: string, saved: SshHost[]): SshTarget | null {
  if (profileId.startsWith(CONFIG)) return { alias: profileId.slice(CONFIG.length) };
  const h = saved.find((x) => SAVED + x.id === profileId);
  if (!h) return null;
  const { id: _id, name: _name, ...rest } = h;
  return rest;
}
