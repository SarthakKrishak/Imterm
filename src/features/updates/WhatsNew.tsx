import { useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { useStore, setUi } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { compareVersions, unseenReleases } from "@/lib/updates";
import { fixTitle, isFix, RELEASES, type Release, type ReleaseItem } from "@/lib/releases";
import { releaseArt, type ReleaseArtId } from "@/lib/releaseArt";
import { agentLogo } from "@/ui/icons";
import { Button } from "@/ui/primitives";

const RELEASE_NOTES_URL = "https://termium.imaginum.in/releases/";

/** Where a note's button leads: straight to the thing it describes. */
const settings = (section: string) => () => setUi({ settings: true, settingsSection: section });
const TRY: Partial<Record<ReleaseArtId, { label: string; go: () => void }>> = {
  logos: { label: "See all agents", go: settings("agents") },
  menu: { label: "Explorer menu settings", go: settings("integrations") },
  look: { label: "Open Settings", go: settings("general") },
  ssh: { label: "Add an SSH host", go: settings("remote") },
  agents: { label: "Install an agent", go: settings("agents") },
  cpu: { label: "Open Usage", go: () => setUi({ usage: true }) },
  skills: { label: "Browse skills", go: () => setUi({ skills: true }) },
};

/** What's new: once, on the first launch after an update, and any time from Settings. */
export function WhatsNew() {
  const open = useStore((s) => s.ui.whatsNew);
  if (!open) return null;
  return <WhatsNewInner />;
}

function WhatsNewInner() {
  const [version, setVersion] = useState<string | null>(null);
  const [unseen, setUnseen] = useState<string[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLDivElement>(null);
  useEffect(() => {
    api.appInfo().then((i) => { setVersion(i.version); setUnseen(unseenReleases(i.version).map((r) => r.version)); }).catch(() => {});
  }, []);
  useEffect(() => { if (version) root.current?.focus(); }, [version]);
  const releases = useMemo(() => (version ? RELEASES.filter((r) => compareVersions(r.version, version) <= 0) : []), [version]);
  const close = () => {
    if (version) A.updateSettings({ lastSeenVersion: version });
    setUi({ whatsNew: false });
  };
  const show = (v: string) => { setPicked(v); main.current?.scrollTo(0, 0); };
  if (!version || !releases.length) return null;
  const at = Math.max(0, releases.findIndex((r) => r.version === picked));
  const older = releases[at + 1];

  return (
    <div
      className="settings whatsnew" ref={root} tabIndex={-1} role="dialog" aria-label="What's new"
      onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } }}
    >
      <nav className="settings-nav" aria-label="Versions">
        <button className="settings-back" onClick={close} data-tip="Back to your terminals|Esc"><ArrowLeft size={15} /> What's new</button>
        {releases.map((r, i) => (
          <button key={r.version} className={`wn-ver ${i === at ? "active" : ""}`} aria-current={i === at ? "page" : undefined} onClick={() => show(r.version)}>
            <span className="wn-num">{r.version}{unseen.includes(r.version) && <i className="wn-new">New</i>}</span>
            <span className="wn-gist">{r.items[0].title.replace(/^Fix: /, "Fixed: ")}</span>
          </button>
        ))}
        <button className="wn-web" onClick={() => void openUrl(RELEASE_NOTES_URL)}>On the website <ExternalLink size={13} /></button>
      </nav>
      <div className="settings-main" ref={main}>
        <div className="wn-page" key={releases[at].version}>
          <Notes release={releases[at]} current={version} close={close} />
          <footer className="wn-foot">
            {older ? <Button variant="ghost" onClick={() => show(older.version)}>Before that: {older.version}</Button> : <span />}
            <Button variant="primary" onClick={close}>Back to work</Button>
          </footer>
        </div>
      </div>
    </div>
  );
}

function Notes({ release, current, close }: { release: Release; current: string; close: () => void }) {
  const big = release.items.filter((i) => i.art);
  const more = release.items.filter((i) => !i.art && !isFix(i));
  const fixes = release.items.filter(isFix);
  return (
    <>
      <header className="wn-head">
        <h1>Termium {release.version}</h1>
        <p>{release.date}{release.version === current ? ". This is the version you're on." : ""}</p>
      </header>
      {big.length > 0 && <div className="wn-grid">{big.map((it) => <Feature key={it.title} item={it} close={close} />)}</div>}
      {more.length > 0 && (
        <section className="wn-list">
          {big.length > 0 && <h2>Also new</h2>}
          {more.map((it) => <article key={it.title}><h3>{it.title}</h3><p>{it.text}</p></article>)}
        </section>
      )}
      {fixes.length > 0 && (
        <section className="wn-list">
          <h2>Fixed</h2>
          {fixes.map((it) => <article key={it.title}><h3>{fixTitle(it)}</h3><p>{it.text}</p></article>)}
        </section>
      )}
    </>
  );
}

function Feature({ item, close }: { item: ReleaseItem; close: () => void }) {
  const go = TRY[item.art!];
  return (
    <article className="wn-card">
      {/* Fixed HTML from lib/releaseArt.ts, never anything typed or downloaded. */}
      <div className="wn-art" dangerouslySetInnerHTML={{ __html: releaseArt(item.art!, agentLogo) }} />
      <div className="wn-text">
        <h3>{item.title}</h3>
        <p>{item.text}</p>
        {go && <Button size="sm" onClick={() => { close(); go.go(); }}>{go.label}</Button>}
      </div>
    </article>
  );
}
