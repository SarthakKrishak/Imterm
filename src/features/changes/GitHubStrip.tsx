import { useCallback, useEffect, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CircleCheck, CircleDot, CircleX, ExternalLink, GitCommitHorizontal, GitPullRequest, Loader2, MessageSquare, Sparkles, Wrench } from "lucide-react";
import { get, setUi, toast } from "@/state/store";
import * as A from "@/state/actions";
import { api } from "@/lib/api";
import { sendToAgent } from "@/lib/review";
import { Button, IconButton } from "@/ui/primitives";
import type { PullRequest } from "@/types";

type Gh = { installed: boolean; signedIn: boolean; githubRemote: boolean };
// gh's sign-in and the repo's remotes rarely change: asked once per repo per few minutes.
const ghCache = new Map<string, { at: number; v: Gh }>();

const humanize = (branch: string) => {
  const s = branch.split("/").pop()!.replace(/[-_]+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : branch;
};

/** The pull request for this branch, its checks, and "send this to the agent" buttons. */
export function GitHubStrip({ path, spaceId, branch }: { path: string; spaceId: string; branch?: string }) {
  const [gh, setGh] = useState<Gh | null>(() => ghCache.get(path)?.v ?? null);
  const [pr, setPr] = useState<PullRequest | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const inFlight = useRef(false);

  useEffect(() => {
    const c = ghCache.get(path);
    if (c && Date.now() - c.at < 5 * 60_000) { setGh(c.v); return; }
    let alive = true;
    api.ghStatus(path).then((v) => { ghCache.set(path, { at: Date.now(), v }); if (alive) setGh(v); }).catch(() => {});
    return () => { alive = false; };
  }, [path]);

  const ready = !!gh?.installed && gh.signedIn && gh.githubRemote;
  const load = useCallback(async () => {
    if (!ready || inFlight.current) return;
    inFlight.current = true;
    try {
      setPr(await api.ghPr(path));
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      inFlight.current = false;
    }
  }, [path, ready]);

  // Once when shown or the branch changes, then every minute while Termium is in front.
  useEffect(() => {
    setPr(undefined);
    void load();
    const t = setInterval(() => { if (get().windowFocused && get().ui.changesTab === "changes") void load(); }, 60_000);
    return () => clearInterval(t);
  }, [load, branch]);

  if (!gh || !gh.githubRemote) return null;
  if (!gh.installed) {
    return (
      <div className="gh-strip gh-hint">
        <GitPullRequest size={14} /> <span>Install the GitHub CLI to see pull requests and checks here.</span>
        <button className="link" onClick={() => void openUrl("https://cli.github.com")}>Get it <ExternalLink size={11} /></button>
      </div>
    );
  }
  if (!gh.signedIn) {
    return (
      <div className="gh-strip gh-hint">
        <GitPullRequest size={14} /> <span>Sign in to GitHub to see pull requests and checks.</span>
        <button className="link" onClick={() => { ghCache.delete(path); A.openPane({ spaceId, typeText: "gh auth login\r" }); }}>Sign in</button>
      </div>
    );
  }

  const send = async (kind: "checks" | "review") => {
    setBusy(kind);
    try {
      const msg = kind === "checks" ? await api.ghFailingChecks(path) : await api.ghReviewComments(path);
      if (!sendToAgent(spaceId, msg)) {
        await api.clipboardWrite(msg);
        toast("No agent is running in this space — The feedback is on your clipboard instead.", "info");
      }
    } catch (e) {
      toast(`Couldn't get that from GitHub — ${e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const create = () => {
    const b = branch ?? "";
    setUi({
      prompt: {
        title: "Open a pull request",
        message: `Pushes ${b} to GitHub and opens a pull request for it.`,
        placeholder: "Title",
        initial: humanize(b),
        confirmLabel: "Push and open",
        onSubmit: async (title) => {
          setBusy("create");
          try {
            const url = await api.ghPrCreate(path, title, "", false);
            toast(`Pull request opened — ${url}`, "success");
            void load();
          } catch (e) {
            toast(`Couldn't open the pull request — ${e}`, "error");
          } finally {
            setBusy(null);
          }
        },
      },
    });
  };

  if (error) return <div className="gh-strip gh-hint" data-tip={error}><GitPullRequest size={14} /> <span className="gh-err">{error}</span></div>;
  if (pr === undefined) return <div className="gh-strip gh-hint"><Loader2 size={13} className="spin" /> <span>Checking GitHub…</span></div>;
  if (!pr) {
    const onDefault = !branch || ["main", "master", "trunk", "develop"].includes(branch);
    if (onDefault) return null;
    return (
      <div className="gh-strip">
        <GitPullRequest size={14} /> <span className="gh-none">No pull request for {branch}</span>
        <span className="sb-fill" />
        <Button size="sm" variant="secondary" disabled={busy === "create"} onClick={create}>{busy === "create" ? "Opening…" : "Open pull request…"}</Button>
      </div>
    );
  }

  const fail = pr.checks.filter((c) => c.state === "fail").length;
  const pend = pr.checks.filter((c) => c.state === "pending").length;
  const pass = pr.checks.filter((c) => c.state === "pass").length;
  const reviewLabel = pr.review === "APPROVED" ? "Approved" : pr.review === "CHANGES_REQUESTED" ? "Changes requested" : pr.review === "REVIEW_REQUIRED" ? "Review required" : null;
  return (
    <div className="gh-strip gh-pr">
      <div className="gh-row">
        <GitPullRequest size={14} className={`gh-state-${pr.state.toLowerCase()}${pr.draft ? " draft" : ""}`} />
        <button className="gh-title" onClick={() => void openUrl(pr.url)} data-tip={`Open #${pr.number} on GitHub`}>
          <span className="mono">#{pr.number}</span> {pr.title}
        </button>
        <IconButton size="xs" tip="Open on GitHub" onClick={() => void openUrl(pr.url)}><ExternalLink size={12} /></IconButton>
      </div>
      <div className="gh-row gh-sub">
        {pr.draft && <span className="gh-badge">Draft</span>}
        {pr.state !== "OPEN" && <span className="gh-badge">{pr.state === "MERGED" ? "Merged" : "Closed"}</span>}
        {reviewLabel && <span className={`gh-badge ${pr.review === "APPROVED" ? "ok" : pr.review === "CHANGES_REQUESTED" ? "bad" : ""}`}>{reviewLabel}</span>}
        {pr.checks.length > 0 && (
          <span className="gh-checks" data-tip={pr.checks.map((c) => `${c.name}: ${c.state}`).join("\n").slice(0, 600)}>
            {pass > 0 && <span className="ok"><CircleCheck size={12} /> {pass}</span>}
            {fail > 0 && <span className="bad"><CircleX size={12} /> {fail}</span>}
            {pend > 0 && <span className="wait"><CircleDot size={12} /> {pend}</span>}
          </span>
        )}
        <span className="sb-fill" />
        {fail > 0 && (
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void send("checks")} icon={busy === "checks" ? <Loader2 size={13} className="spin" /> : <Wrench size={13} />}>Fix checks</Button>
        )}
        {(pr.review === "CHANGES_REQUESTED" || pr.comments > 0) && (
          <Button size="sm" variant="secondary" disabled={!!busy} onClick={() => void send("review")} icon={busy === "review" ? <Loader2 size={13} className="spin" /> : <MessageSquare size={13} />}>Address review</Button>
        )}
      </div>
    </div>
  );
}

/** Commit everything with a message, or have the agent write the message and commit. */
export function CommitBox({ path, spaceId, onDone }: { path: string; spaceId: string; onDone: () => void }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const commit = async () => {
    if (!msg.trim() || busy) return;
    setBusy(true);
    try {
      const sha = await api.gitCommitAll(path, msg);
      setMsg("");
      toast(`Committed ${sha}`, "success");
      onDone();
      A.refreshGit(spaceId);
    } catch (e) {
      toast(`Couldn't commit — ${e}`, "error");
    } finally {
      setBusy(false);
    }
  };
  const ask = () => {
    const ok = sendToAgent(spaceId, "Write a clear, concise commit message for the uncommitted changes in this repository (a short summary line, then details if they help), and commit all of them.");
    if (!ok) toast("No agent is running in this space — Start one, or write the message yourself.", "info");
  };
  return (
    <div className="commit-box">
      <input
        className="input sm" value={msg} placeholder="Commit message" spellCheck={false}
        onChange={(e) => setMsg(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && e.ctrlKey) void commit(); }}
      />
      <IconButton size="sm" tip="Ask the agent to write the message and commit" onClick={ask}><Sparkles size={14} /></IconButton>
      <Button size="sm" variant="primary" disabled={!msg.trim() || busy} onClick={() => void commit()} icon={<GitCommitHorizontal size={14} />} tip="Commit all changes|Ctrl+Enter">
        {busy ? "Committing…" : "Commit all"}
      </Button>
    </div>
  );
}
