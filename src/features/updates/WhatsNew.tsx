import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { unseenReleases } from "@/lib/updates";
import type { Release } from "@/lib/releases";
import { Button } from "@/ui/primitives";
import { Underline } from "@/ui/sketch";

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
  return (
    <>
      <div className="scrim dim" onMouseDown={close} />
      <div className="dialog whatsnew anim-pop" role="dialog" aria-modal aria-label="What's new" onKeyDown={(e) => e.key === "Escape" && close()}>
        <div className="wn-head">
          <Sparkles size={18} />
          <div>
            <div className="wn-kicker">Updated to {version}</div>
            <div className="dialog-title wn-title">What's <Underline seed={5}>new</Underline></div>
          </div>
        </div>
        <div className="wn-list">
          {releases.map((r) => (
            <section key={r.version}>
              {releases.length > 1 && <div className="wn-ver">{r.version} · {r.date}</div>}
              <ul>
                {r.items.map((it) => (
                  <li key={it.title}>
                    <span className="wn-dot" aria-hidden="true" />
                    <div><b>{it.title}</b><p>{it.text}</p></div>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="dialog-actions">
          <Button variant="primary" autoFocus onClick={close}>Got it</Button>
        </div>
      </div>
    </>
  );
}
