import { useEffect, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  Bot, Code2, Cpu, ExternalLink, Gauge, LayoutPanelLeft, Palette, Pin, ShieldCheck, Sparkles, Tag, Wrench, X, type LucideIcon,
} from "lucide-react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { unseenReleases } from "@/lib/updates";
import type { Release } from "@/lib/releases";
import { Button, IconButton } from "@/ui/primitives";

const RELEASE_NOTES_URL = "https://termium.imaginum.in/releases/";

/** An icon for a release item, picked from words in its title. */
const ICONS: [RegExp, LucideIcon][] = [
  [/\bfix/i, Wrench],
  [/\b(faster|lighter|memory|cpu|speed|perf)/i, Gauge],
  [/\b(look|design|theme|colou?r)/i, Palette],
  [/\bmodels?\b/i, Cpu],
  [/\b(code|editor|diff)\b/i, Code2],
  [/\bagents?\b/i, Bot],
  [/\bpin/i, Pin],
  [/\b(fold|sidebar|panel)/i, LayoutPanelLeft],
  [/\b(secret|checkpoint|safe|secur)/i, ShieldCheck],
  [/\b(name|renamed|now)\b/i, Tag],
];
const iconFor = (title: string) => ICONS.find(([re]) => re.test(title))?.[1] ?? Sparkles;

/** What's new: once, on the first launch after an update. */
export function WhatsNew() {
  const open = useStore((s) => s.ui.whatsNew);
  if (!open) return null;
  return <WhatsNewInner />;
}

function WhatsNewInner() {
  const [version, setVersion] = useState<string | null>(null);
  const [releases, setReleases] = useState<Release[]>([]);
  useEffect(() => {
    api.appInfo().then((i) => { setVersion(i.version); setReleases(unseenReleases(i.version)); }).catch(() => {});
  }, []);
  const close = () => {
    if (version) A.updateSettings({ lastSeenVersion: version });
    setUi({ whatsNew: false });
  };
  if (!version) return null;
  const many = releases.length > 1;
  const sub = many
    ? `${releases.length} updates since you last opened Termium.`
    : releases[0]
      ? `Released ${releases[0].date}. Here's what changed.`
      : "Bug fixes and improvements.";
  return (
    <>
      <div className="scrim dim" onMouseDown={close} />
      <div className="dialog whatsnew anim-pop" role="dialog" aria-modal aria-labelledby="wn-title" onKeyDown={(e) => e.key === "Escape" && close()}>
        <header className="wn-hero">
          <div className="wn-hero-art" aria-hidden="true" />
          <IconButton size="sm" tip="Close" className="wn-close" onClick={close}><X size={15} /></IconButton>
          <span className="wn-badge"><Sparkles size={12} /> Updated to v{version}</span>
          <h2 id="wn-title" className="wn-title">What's new in Termium</h2>
          <p className="wn-sub">{sub}</p>
        </header>
        {releases.length > 0 && (
          <div className="wn-list">
            {releases.map((r) => (
              <section key={r.version} className="wn-release">
                {many && (
                  <div className="wn-ver">
                    <span className="wn-ver-tag">v{r.version}</span>
                    <span className="wn-ver-date">{r.date}</span>
                    <span className="wn-ver-rule" />
                  </div>
                )}
                <ul>
                  {r.items.map((it) => {
                    const Icon = iconFor(it.title);
                    return (
                      <li key={it.title} className="wn-item">
                        <span className="wn-item-icon" aria-hidden="true"><Icon size={15} /></span>
                        <div className="wn-item-body">
                          <div className="wn-item-title">{it.title}</div>
                          <p className="wn-item-text">{it.text}</p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
        )}
        <footer className="wn-foot">
          <button className="wn-notes" onClick={() => void openUrl(RELEASE_NOTES_URL)}>
            All release notes <ExternalLink size={12} />
          </button>
          <Button variant="primary" autoFocus onClick={close}>Got it</Button>
        </footer>
      </div>
    </>
  );
}
