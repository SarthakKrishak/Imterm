import { useCallback, useEffect, useState } from "react";
import { Check, Pencil, Plus, Trash2 } from "lucide-react";
import { setUi, toast } from "@/state/store";
import { api } from "@/lib/api";
import { refreshPlan } from "@/lib/planusage";
import { Button, IconButton } from "@/ui/primitives";
import type { PlanProvider, SavedAccount } from "@/types";

const NAME: Record<PlanProvider, string> = { claude: "Claude", codex: "Codex" };
const LOGIN: Record<PlanProvider, string> = { claude: "/login in Claude Code", codex: "codex login" };

/** Saved accounts for one agent: switch with a click, save the one signed in now. */
export function Accounts({ provider, signedIn }: { provider: PlanProvider; signedIn: boolean }) {
  const [list, setList] = useState<SavedAccount[] | null>(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => {
    api.accountsList(provider).then(setList).catch(() => setList([]));
  }, [provider]);
  useEffect(() => { setList(null); load(); }, [load]);

  const run = async (f: () => Promise<unknown>, ok?: string) => {
    setBusy(true);
    try {
      await f();
      if (ok) toast(ok, "success");
    } catch (e) {
      toast(`${e}`, "error");
    } finally {
      setBusy(false);
      load();
    }
  };

  const switchTo = (a: SavedAccount) => run(async () => {
    await api.accountSwitch(provider, a.id);
    void refreshPlan(provider, true);
  }, `Switched ${NAME[provider]} to ${a.label} — New ${NAME[provider]} sessions use it. Running ones keep their account until restarted.`);

  const save = () => setUi({
    prompt: {
      title: `Save this ${NAME[provider]} account`,
      message: `Keeps an encrypted copy of the sign-in on this PC, so you can switch back to it with one click.`,
      placeholder: "Name, e.g. Work",
      confirmLabel: "Save account",
      onSubmit: (label) => void run(() => api.accountSave(provider, label.trim()), "Account saved"),
    },
  });

  const rename = (a: SavedAccount) => setUi({
    prompt: {
      title: "Rename account",
      placeholder: "Name",
      initial: a.label,
      confirmLabel: "Rename",
      onSubmit: (label) => void run(() => api.accountRename(provider, a.id, label)),
    },
  });

  const remove = (a: SavedAccount) => setUi({
    prompt: {
      title: `Forget ${a.label}?`,
      message: a.active ? "Termium forgets its saved copy. You stay signed in to it." : "Termium forgets its saved copy. To use it again, sign in to it in the agent.",
      confirmOnly: true,
      danger: true,
      confirmLabel: "Forget",
      onSubmit: () => void run(() => api.accountRemove(provider, a.id)),
    },
  });

  if (!list) return null;
  const activeSaved = list.some((a) => a.active);
  return (
    <div className="plan-accounts">
      <div className="pa-head">
        <span>Accounts</span>
        {signedIn && !activeSaved && (
          <Button size="sm" variant="ghost" disabled={busy} onClick={save} icon={<Plus size={13} />}>Save current</Button>
        )}
      </div>
      {list.map((a) => (
        <div key={a.id} className={`pa-row ${a.active ? "on" : ""}`}>
          <button className="pa-main" disabled={busy || a.active} onClick={() => void switchTo(a)} data-tip={a.active ? "In use" : `Switch ${NAME[provider]} to this account`}>
            <span className="pa-check">{a.active && <Check size={13} />}</span>
            <span className="pa-text">
              <span className="pa-label">{a.label}</span>
              <span className="pa-sub">{[a.email !== a.label ? a.email : null, a.plan].filter(Boolean).join(" · ")}</span>
            </span>
          </button>
          <IconButton size="xs" tip="Rename" onClick={() => rename(a)}><Pencil size={12} /></IconButton>
          <IconButton size="xs" tip="Forget" onClick={() => remove(a)}><Trash2 size={12} /></IconButton>
        </div>
      ))}
      <div className="pa-hint">
        {list.length === 0
          ? `Save the account ${NAME[provider]} is signed in to, then sign in to another (${LOGIN[provider]}) and save that too.`
          : `To add another, sign in to it (${LOGIN[provider]}) and save it here.`}
      </div>
    </div>
  );
}
