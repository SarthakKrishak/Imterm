import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown, Download, FolderOpen } from "lucide-react";
import { useStore, setUi, get } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { agentInfo, POPULAR_AGENTS } from "@/lib/agents";
import { THEMES } from "@/lib/themes";
import { AgentGlyph } from "@/ui/icons";
import { Button, Switch } from "@/ui/primitives";
import { ThemeCard } from "@/features/settings/ThemePreview";
import { Stage } from "./Stage";

const STEPS = ["Agents", "Appearance", "Windows"] as const;
const FEATURED = ["termium-graphite", "termium-ink", "tokyo-night", "catppuccin-mocha", "dracula", "github-dark", "rose-pine", "kanagawa", "gruvbox-dark"];

/** First-run setup: the agents on this PC, how Termium looks, and how it plugs into Windows. */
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
  const [all, setAll] = useState(false);
  const agents = useStore((s) => s.profiles.agents);
  const s = useStore((st) => st.settings);
  const known = agents.filter((a) => !a.id.startsWith("custom") && a.id !== "ollama");
  const installed = known.filter((a) => a.installed);
  const missing = known.filter((a) => !a.installed);
  const popular = POPULAR_AGENTS.flatMap((id) => missing.filter((a) => a.id === id));
  // What's ready, then the best known ones to add, up to seven rows; the rest on request.
  const room = Math.max(2, 7 - installed.length);
  const rest = all ? [...popular, ...missing.filter((a) => !popular.includes(a))] : popular.slice(0, room);
  const hidden = missing.length - rest.length;
  const u = A.updateSettings;
  const last = step === STEPS.length - 1;

  const finish = (then?: () => void) => {
    // A fresh install has nothing "new" to show: the next What's new is the next update's.
    api.appInfo().then((i) => u({ lastSeenVersion: i.version })).catch(() => {});
    u({ onboarded: true });
    setUi({ onboarding: false });
    then?.();
  };

  // Enter goes on, unless a control has the keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || last || (e.target as HTMLElement)?.closest?.("button, input, a")) return;
      setStep((v) => Math.min(STEPS.length - 1, v + 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [last]);

  return (
    <div className="onboarding" role="dialog" aria-modal aria-label="Welcome to Termium">
      <section className="ob-main">
        <ol className="ob-steps">
          {STEPS.map((label, i) => (
            <li key={label}>
              <button className={`ob-step ${i === step ? "current" : i < step ? "done" : ""}`} aria-current={i === step ? "step" : undefined} onClick={() => setStep(i)}>
                <span className="ob-step-mark">{i < step ? <Check size={11} strokeWidth={3} /> : i + 1}</span>
                <span className="ob-step-label">{label}</span>
              </button>
            </li>
          ))}
          <button className="ob-skip" onClick={() => finish()}>Skip setup</button>
        </ol>

        <div className="ob-scroll">
          <div className="ob-page" key={step}>
            {step === 0 && (
              <>
                <h1>Run your coding agents side by side</h1>
                <p className="ob-lead">
                  {installed.length
                    ? `Termium found ${installed.length === 1 ? "one agent" : `${installed.length} agents`} on this PC. You can add more now or at any time.`
                    : "Termium didn't find an agent on this PC yet. Pick one and Termium runs its official installer for you."}
                </p>
                <div className="ob-section">
                  <div className="ob-agents">
                    {installed.map((a) => (
                      <div key={a.id} className="ob-agent ready">
                        <AgentGlyph id={a.id} size={18} />
                        <span className="oa-name">{a.name}</span>
                        <span className="oa-by">{agentInfo(a.id)?.by}</span>
                        <span className="set-ok"><Check size={13} /> Ready</span>
                      </div>
                    ))}
                    {rest.map((a) => (
                      <div key={a.id} className="ob-agent">
                        <AgentGlyph id={a.id} size={18} />
                        <span className="oa-name">{a.name}</span>
                        <span className="oa-by">{agentInfo(a.id)?.by}</span>
                        <Button size="sm" icon={<Download size={13} />} onClick={() => finish(() => A.launchAgent(a.id))}>Install</Button>
                      </div>
                    ))}
                    {hidden > 0 && <button className="ob-all" onClick={() => setAll(true)}>Show {hidden} more <ChevronDown size={14} /></button>}
                  </div>
                </div>
              </>
            )}

            {step === 1 && (
              <>
                <h1>Pick a theme</h1>
                <p className="ob-lead">The whole window takes on its colours. Settings has {THEMES.length} to choose from, light ones included.</p>
                <div className="ob-themes">
                  {FEATURED.map((id) => <ThemeCard key={id} theme={THEMES.find((x) => x.id === id)!} active={s.theme === id} onPick={() => u({ theme: id })} />)}
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <h1>Fit it into Windows</h1>
                <p className="ob-lead">Turn off anything you don't want. You can change it later in Settings.</p>
                <div className="ob-section">
                  <div className="set-card">
                    <ToggleRow label="Tell me when an agent needs input" desc="A Windows notification, only for agents you aren't looking at" on={s.notifications} onChange={(v) => u({ notifications: v })} />
                    <ToggleRow label="Checkpoint before an agent starts" desc="A git snapshot, so you can undo everything it did" on={s.autoCheckpoint} onChange={(v) => u({ autoCheckpoint: v })} />
                    <ToggleRow label="“Open in Termium” in Explorer" desc="In the right-click menu of folders" on={s.explorerMenu} onChange={(v) => u({ explorerMenu: v })} />
                    <ToggleRow label="Clipboard history" desc="Paste anything you copied earlier with Ctrl+Shift+H. Passwords and keys are skipped." on={s.clipboardHistory} onChange={(v) => u({ clipboardHistory: v })} />
                    <ToggleRow label="Count this PC" desc="Sends a random number once a day, so we know how many people use Termium. Everything else here stays on your PC." on={s.countMe} onChange={(v) => u({ countMe: v })} />
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        <footer className="ob-foot">
          {step > 0 && <Button variant="ghost" icon={<ArrowLeft size={15} />} onClick={() => setStep(step - 1)}>Back</Button>}
          <div className="ob-foot-actions">
            {!last ? (
              <Button variant="primary" onClick={() => setStep(step + 1)}>Continue <ArrowRight size={15} /></Button>
            ) : (
              <>
                {installed[0] && <Button onClick={() => finish(() => A.launchAgent(installed[0].id, { spaceId: get().activeSpaceId }))}>Start {installed[0].name}</Button>}
                <Button variant="primary" onClick={() => finish(() => A.addSpaceFromDialog())} icon={<FolderOpen size={15} />}>Open a project</Button>
              </>
            )}
          </div>
        </footer>
      </section>
      <Stage step={step} />
    </div>
  );
}
