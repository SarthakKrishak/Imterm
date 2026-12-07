import { Underline } from "@/ui/sketch";
import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ArrowRight, Bell, Check, ClipboardList, Download, ExternalLink, FolderOpen, History, KeyRound, MousePointerClick, Terminal } from "lucide-react";
import { useStore, setUi, get, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { THEMES } from "@/lib/themes";
import type { KeyStatus } from "@/types";
import { AgentGlyph, Logo, ShellGlyph } from "@/ui/icons";
import { Button, Switch } from "@/ui/primitives";
import { ThemeCard } from "@/features/settings/ThemePreview";
import type { ReactNode } from "react";

const STEPS = [
  { label: "Welcome", desc: "Agents and shells on this PC" },
  { label: "Appearance", desc: "Pick a theme" },
  { label: "Integrations", desc: "Windows and OpenRouter" },
] as const;
const FEATURED = ["termium-graphite", "termium-ink", "tokyo-night", "catppuccin-mocha", "dracula", "github-dark", "rose-pine", "kanagawa", "gruvbox-dark", "catppuccin-latte"];

/** First-run setup: what's installed, how it looks, how it plugs into Windows. */
export function Onboarding() {
  const open = useStore((s) => s.ui.onboarding);
  if (!open) return null;
  return <OnboardingInner />;
}

function ToggleRow({ icon, label, desc, on, onChange }: { icon: ReactNode; label: string; desc: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="set-row ob-toggle">
      <span className="ob-toggle-icon" aria-hidden="true">{icon}</span>
      <div className="set-text">
        <div className="set-label">{label}</div>
        <div className="set-desc">{desc}</div>
      </div>
      <Switch label={label} on={on} onChange={onChange} />
    </div>
  );
}

function Stat({ value, label, tone }: { value: number; label: string; tone?: "ok" }) {
  return (
    <div className={`ob-stat ${tone ?? ""}`}>
      <span className="ob-stat-value">{value}</span>
      <span className="ob-stat-label">{label}</span>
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
  const known = agents.filter((a) => !a.id.startsWith("custom"));
  const installed = known.filter((a) => a.installed);
  const missing = known.filter((a) => !a.installed);
  const u = A.updateSettings;
  const last = step === STEPS.length - 1;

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
      <div className="onboarding" role="dialog" aria-modal aria-label="Welcome to Termium">
        <aside className="ob-rail">
          <div className="ob-brand">
            <Logo size={28} />
            <span>Termium</span>
          </div>
          <div className="ob-rail-kicker">Setup</div>
          <ol className="ob-steps">
            {STEPS.map((st, i) => (
              <li key={st.label}>
                <button className={`ob-step ${i === step ? "current" : i < step ? "done" : ""}`} aria-current={i === step ? "step" : undefined} onClick={() => setStep(i)}>
                  <span className="ob-step-mark">{i < step ? <Check size={13} strokeWidth={2.5} /> : i + 1}</span>
                  <span className="ob-step-text">
                    <span className="ob-step-label">{st.label}</span>
                    <span className="ob-step-desc">{st.desc}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          <div className="ob-rail-foot">
            <p>Everything here can be changed later in Settings.</p>
            <button className="ob-skip" onClick={() => finish()}>Skip setup</button>
          </div>
        </aside>

        <section className="ob-main">
          <div className="ob-scroll">
            <div className="ob-page" key={step}>
              <div className="ob-eyebrow">Step {step + 1} of {STEPS.length}</div>

              {step === 0 && (
                <>
                  <h1>Welcome to <Underline>Termium</Underline></h1>
                  <p className="ob-lead">The terminal for running coding agents on Windows. Run several side by side, see which one needs you, and review what they changed.</p>
                  <div className="ob-stats">
                    <Stat value={installed.length} label={installed.length === 1 ? "agent ready" : "agents ready"} tone="ok" />
                    <Stat value={missing.length} label="available to install" />
                    <Stat value={shells.length} label={shells.length === 1 ? "shell detected" : "shells detected"} />
                  </div>

                  <div className="ob-section">
                    <div className="ob-section-title">Ready to use <span className="ob-count">{installed.length}</span></div>
                    {installed.length ? (
                      <div className="ob-agents">
                        {installed.map((a) => (
                          <div key={a.id} className="ob-agent ready">
                            <span className="oa-glyph"><AgentGlyph id={a.id} size={18} /></span>
                            <span className="oa-name truncate">{a.name}</span>
                            <span className="oa-status"><i />Ready</span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="ob-empty">No agents found on this PC yet. Pick one below and Termium runs its official installer for you.</div>
                    )}
                  </div>

                  {missing.length > 0 && (
                    <div className="ob-section">
                      <div className="ob-section-title">Available to install <span className="ob-count">{missing.length}</span></div>
                      <div className="ob-agents">
                        {missing.map((a) => (
                          <div key={a.id} className="ob-agent">
                            <span className="oa-glyph"><AgentGlyph id={a.id} size={18} /></span>
                            <span className="oa-name truncate">{a.name}</span>
                            <Button size="sm" variant="ghost" className="oa-install" icon={<Download size={13} />} onClick={() => finish(() => A.launchAgent(a.id))}>Install</Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {shells.length > 0 && (
                    <div className="ob-section">
                      <div className="ob-section-title">Shells <span className="ob-count">{shells.length}</span></div>
                      <div className="ob-chips">
                        {shells.map((x) => <span key={x.id} className="ob-chip"><ShellGlyph kind={x.kind} name={x.name} size={14} />{x.name}</span>)}
                      </div>
                    </div>
                  )}
                </>
              )}

              {step === 1 && (
                <>
                  <h1>Pick a look</h1>
                  <p className="ob-lead">The whole app takes on the theme's colours. Change it any time in Settings → Appearance, where there are {THEMES.length} themes.</p>
                  <div className="ob-themes">
                    {FEATURED.map((id) => <ThemeCard key={id} theme={THEMES.find((x) => x.id === id)!} active={s.theme === id} onPick={() => u({ theme: id })} />)}
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <h1>Connect Termium to Windows</h1>
                  <p className="ob-lead">All optional. Everything stays on this PC.</p>
                  <div className="ob-section">
                    <div className="ob-section-title">Windows</div>
                    <div className="set-card">
                      <ToggleRow icon={<MousePointerClick size={15} />} label="“Open in Termium” in Explorer" desc={installed.length ? `Right-click any folder → Open in Termium → ${installed.slice(0, 3).map((a) => a.name).join(", ")}, or a terminal` : "Right-click any folder → Open in Termium, to start a terminal there"} on={s.explorerMenu} onChange={(v) => u({ explorerMenu: v })} />
                      <ToggleRow icon={<Bell size={15} />} label="Notify me when an agent needs input" desc="Only for agents you aren't looking at" on={s.notifications} onChange={(v) => u({ notifications: v })} />
                      <ToggleRow icon={<ClipboardList size={15} />} label="Clipboard history" desc="Reuse anything you copied with Ctrl+Shift+H. Secrets are never stored." on={s.clipboardHistory} onChange={(v) => u({ clipboardHistory: v })} />
                      <ToggleRow icon={<History size={15} />} label="Checkpoint before agents start" desc="A restorable git snapshot each time an agent starts in a repo" on={s.autoCheckpoint} onChange={(v) => u({ autoCheckpoint: v })} />
                    </div>
                  </div>
                  <div className="ob-section">
                    <div className="ob-section-title">OpenRouter <span className="ob-optional">Optional</span></div>
                    <div className="set-card">
                      {or?.valid ? (
                        <div className="set-row ob-toggle">
                          <span className="ob-toggle-icon ok" aria-hidden="true"><Check size={15} /></span>
                          <div className="set-text">
                            <div className="set-label">Connected</div>
                            <div className="set-desc mono">Key {or.hint}{or.usage != null ? ` · $${or.usage.toFixed(2)} used` : ""}</div>
                          </div>
                        </div>
                      ) : (
                        <div className="set-row ob-toggle ob-key">
                          <span className="ob-toggle-icon" aria-hidden="true"><KeyRound size={15} /></span>
                          <div className="set-text">
                            <div className="set-label">Run Claude Code, Codex and OpenCode on any model</div>
                            <div className="set-desc">Your key is stored in Windows Credential Manager, never in a file. <button className="link" onClick={() => openUrl("https://openrouter.ai/keys")}>Get a key <ExternalLink size={11} /></button></div>
                            <div className="ob-key-row">
                              <input className="input sm" type="password" placeholder="sk-or-…" value={key} onChange={(e) => setKey(e.target.value)} onKeyDown={(e) => e.key === "Enter" && key.trim() && saveKey()} />
                              <Button size="sm" disabled={!key.trim() || saving} onClick={saveKey}>{saving ? "Connecting…" : "Connect"}</Button>
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>

          <footer className="ob-foot">
            <div className="ob-dots" aria-hidden="true">{STEPS.map((x, i) => <i key={x.label} className={i === step ? "on" : i < step ? "done" : ""} />)}</div>
            <div className="ob-foot-actions">
              {step > 0 && <Button variant="ghost" icon={<ArrowLeft size={15} />} onClick={() => setStep(step - 1)}>Back</Button>}
              {!last ? (
                <Button variant="primary" onClick={() => setStep(step + 1)}>Continue <ArrowRight size={15} /></Button>
              ) : (
                <>
                  <Button onClick={() => finish(() => A.addSpaceFromDialog())} icon={<FolderOpen size={15} />}>Open a project…</Button>
                  {installed[0]
                    ? <Button variant="primary" icon={<Terminal size={15} />} onClick={() => finish(() => A.launchAgent(installed[0].id, { spaceId: get().activeSpaceId }))}>Start {installed[0].name}</Button>
                    : <Button variant="primary" onClick={() => finish()}>Finish <ArrowRight size={15} /></Button>}
                </>
              )}
            </div>
          </footer>
        </section>
      </div>
    </>
  );
}
