import { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink, X } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { unseenReleases } from "@/lib/updates";
import { RELEASES, type Release, type ReleaseItem } from "@/lib/releases";
import { Button, IconButton } from "@/ui/primitives";

const RELEASE_NOTES_URL = "https://termium.imaginum.in/releases/";

/** Fixes are written as "Fix: …" in releases.ts; they get their own list, under what's new. */
const isFix = (i: ReleaseItem) => /^fix:\s*/i.test(i.title);
const fixTitle = (t: string) => { const s = t.replace(/^fix:\s*/i, ""); return s.charAt(0).toUpperCase() + s.slice(1); };

/** What's new: once, on the first launch after an update, and any time from Settings. */
export function WhatsNew() {
  const open = useStore((s) => s.ui.whatsNew);
  if (!open) return null;
  return <WhatsNewInner />;
}

function WhatsNewInner() {
  const [version, setVersion] = useState<string | null>(null);
  const [unseen, setUnseen] = useState<Release[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api.appInfo().then((i) => { setVersion(i.version); setUnseen(unseenReleases(i.version)); }).catch(() => {});
  }, []);
  useEffect(() => { if (version) ref.current?.focus(); }, [version]);
  // Opened from Settings with nothing unread: every version, newest first.
  const releases = useMemo(() => (unseen.length ? unseen : RELEASES), [unseen]);
  const close = () => {
    if (version) A.updateSettings({ lastSeenVersion: version });
    setUi({ whatsNew: false });
  };
  if (!version) return null;
  return (
    <>
      <div className="scrim dim stacked" onMouseDown={close} />
      <div ref={ref} tabIndex={-1} className="dialog whatsnew anim-fade" role="dialog" aria-modal aria-labelledby="wn-title" onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}>
        <header className="wn-head">
          <div>
            <h2 id="wn-title">What's new</h2>
            <p>{unseen.length ? `Termium is now version ${version}.` : `You're on version ${version}, the latest one listed here.`}</p>
          </div>
          <IconButton size="sm" tip="Close|Esc" onClick={close}><X size={16} /></IconButton>
        </header>
        <div className="wn-list">
          {releases.map((r) => {
            const news = r.items.filter((i) => !isFix(i));
            const fixes = r.items.filter(isFix);
            return (
              <section key={r.version} className="wn-release">
                <div className="wn-when">
                  <span className="wn-ver">{r.version}</span>
                  <span className="wn-date">{r.date}</span>
                </div>
                <div className="wn-items">
                  {news.map((it) => (
                    <article key={it.title} className="wn-item">
                      <h3>{it.title}</h3>
                      <p>{it.text}</p>
                    </article>
                  ))}
                  {fixes.length > 0 && (
                    <div className="wn-fixes">
                      <h4>Fixed</h4>
                      <ul>{fixes.map((it) => <li key={it.title}><b>{fixTitle(it.title)}.</b> {it.text}</li>)}</ul>
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        <footer className="wn-foot">
          <Button variant="ghost" onClick={() => void openUrl(RELEASE_NOTES_URL)}>All release notes <ExternalLink size={13} /></Button>
          <Button variant="primary" onClick={close}>Continue</Button>
        </footer>
      </div>
    </>
  );
}
