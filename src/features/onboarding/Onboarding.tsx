import { Underline } from "@/ui/sketch";
import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowRight, Check, ExternalLink, FolderOpen } from "lucide-react";
import { useStore, setUi, get, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { THEMES } from "@/lib/themes";
import type { KeyStatus } from "@/types";
import { AgentGlyph, Logo } from "@/ui/icons";
import { Button, Switch } from "@/ui/primitives";
import { ThemeCard } from "@/features/settings/ThemePreview";

const STEPS = ["Welcome", "Look", "Connect"] as const;
const FEATURED = ["termium-ink", "tokyo-night", "catppuccin-mocha", "dracula", "github-dark", "rose-pine", "kanagawa", "gruvbox-dark", "catppuccin-latte"];

/** First-run setup: what's installed, how it looks, how it plugs into Windows. */
export function Onboarding() {
  const open = useStore((s) => s.ui.onboarding);
  if (!open) return null;
  return <OnboardingInner />;
}

function ToggleRow({ label, desc, on, onChange }: { label: string; desc: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="set-row">
      <div className="set-text">
        <div className="set-label">{label}</div>
        <div className="set-desc">{desc}</div>
      </div>
      <Switch label={label} on={on} onChange={onChange} />
    </div>
  );
}

function OnboardingInner() {
  const [step, setStep] = useState(0);
  const agents = useStore((s) => s.profiles.agents);
  const shells = useStore((s) => s.profiles.shells);
  const s = useStore((st) => st.settings);
  const [key, setKey] = useState("");
  const [or, setOr] = useState<KeyStatus | null>(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => { api.openrouterStatus().then(setOr).catch(() => {}); }, []);
  const installed = agents.filter((a) => a.installed);
  const u = A.updateSettings;

  const finish = (then?: () => void) => {
    // A fresh install has nothing "new" to show: the next What's new is the next update's.
    api.appInfo().then((i) => u({ lastSeenVersion: i.version })).catch(() => {});
    u({ onboarded: true });
    setUi({ onboarding: false });
    then?.();
  };
  const saveKey = async () => {
    setSaving(true);
    try {
      setOr(await api.openrouterSetKey(key));
      setKey("");
      toast("OpenRouter connected", "success");
    } catch (e) {
      toast(`Couldn't save the key — ${e}`, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="scrim dim" />
      <div className="onboarding" role="dialog" aria-label="Welcome to Termium">
        <div className="ob-progress">{STEPS.map((l, i) => <i key={l} className={i <= step ? "on" : ""} />)}</div>
        <div className="ob-top">
          <span>Step {step + 1} of {STEPS.length} · {STEPS[step]}</span>
          <button className="link" onClick={() => finish()}>Skip setup</button>
        </div>

        {step === 0 && (
          <div className="ob-body">
            <Logo size={36} />
            <h1 style={{ marginTop: 18 }}>Welcome to <Underline>Termium</Underline></h1>
            <p className="ob-lead">The terminal for running coding agents on Windows. Run several side by side, see which one needs you, and review what they changed.</p>
            <div className="ob-section">
              <div className="ob-section-title">Found on this PC</div>
              <div className="ob-agents">
                {agents.filter((a) => !a.id.startsWith("custom")).map((a) => (
                  <div key={a.id} className={`ob-agent ${a.installed ? "" : "missing"}`}>
                    <AgentGlyph id={a.id} size={18} />
                    <span className="oa-main">
                      <span className="oa-name">{a.name}</span>
                      <span className="oa-sub">{a.installed ? "Ready" : "Not installed"}</span>
                    </span>
                    {a.installed
                      ? <Check size={15} className="oa-ok" />
                      : <Button size="sm" variant="ghost" onClick={() => finish(() => A.launchAgent(a.id))}>Install</Button>}
                  </div>
                ))}
              </div>
            </div>
            <div className="ob-note">{shells.length} shells detected: {shells.map((x) => x.name).join(" · ")}</div>
          </div>
        )}

        {step === 1 && (
          <div className="ob-body">
            <h2>Pick a look</h2>
            <p className="ob-lead">The whole app takes on the theme's colours. Change it any time in Settings → Appearance; there are {THEMES.length} themes.</p>
            <div className="ob-themes">
              {FEATURED.map((id) => <ThemeCard key={id} theme={THEMES.find((x) => x.id === id)!} active={s.theme === id} onPick={() => u({ theme: id })} />)}
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="ob-body">
            <h2>Connect Termium to Windows</h2>
            <p className="ob-lead">All optional. Everything stays on this PC.</p>
            <div className="ob-section">
              <div className="set-card">
                <ToggleRow label="“Open in Termium” in Explorer" desc={installed.length ? `Right-click any folder → Open in Termium → ${installed.slice(0, 3).map((a) => a.name).join(", ")}, or a terminal` : "Right-click any folder → Open in Termium, to start a terminal there"} on={s.explorerMenu} onChange={(v) => u({ explorerMenu: v })} />
                <ToggleRow label="Notify me when an agent needs input" desc="Only for agents you aren't looking at" on={s.notifications} onChange={(v) => u({ notifications: v })} />
                <ToggleRow label="Clipboard history" desc="Reuse anything you copied with Ctrl+Shift+H. Secrets are never stored." on={s.clipboardHistory} onChange={(v) => u({ clipboardHistory: v })} />
                <ToggleRow label="Checkpoint before agents start" desc="A restorable git snapshot each time an agent starts in a repo" on={s.autoCheckpoint} onChange={(v) => u({ autoCheckpoint: v })} />
              </div>
            </div>
            <div className="ob-section">
              <div className="ob-section-title">OpenRouter <span className="muted">· optional</span></div>
              <div className="set-card">
                {or?.valid ? (
                  <div className="set-row">
                    <div className="set-text">
                      <div className="set-label">Connected</div>
                      <div className="set-desc mono">Key {or.hint}{or.usage != null ? ` · $${or.usage.toFixed(2)} used` : ""}</div>
                    </div>
                    <Check size={16} className="oa-ok" />
                  </div>
                ) : (
                  <div className="set-row">
                    <div className="set-text">
                      <div className="set-label">Run Claude Code, Codex and OpenCode on any model</div>
                      <div className="set-desc">Your key is stored in Windows Credential Manager, never in a file. <button className="link" onClick={() => openUrl("https://openrouter.ai/keys")}>Get a key <ExternalLink size={11} /></button></div>
                    </div>
                    <input className="input sm" type="password" placeholder="sk-or-…" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key.trim() && saveKey()} style={{ width: 170 }} />
                    <Button size="sm" disabled={!key.trim() || saving} onClick={saveKey}>Connect</Button>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="ob-foot">
          {step > 0 ? <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button> : <span />}
          {step < STEPS.length - 1 ? (
            <Button variant="primary" onClick={() => setStep(step + 1)}>Continue <ArrowRight size={15} /></Button>
          ) : (
            <div className="row">
              <Button onClick={() => finish(() => A.addSpaceFromDialog())} icon={<FolderOpen size={15} />}>Open a project…</Button>
              {installed[0]
                ? <Button variant="primary" onClick={() => finish(() => A.launchAgent(installed[0].id, { spaceId: get().activeSpaceId }))}>Start {installed[0].name}</Button>
                : <Button variant="primary" onClick={() => finish()}>Continue <ArrowRight size={15} /></Button>}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
