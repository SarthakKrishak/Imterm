// Browser test of review notes: notes on lines of a diff, sent to an agent.
// All filesystem and desktop commands use synthetic data.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { createRoot } from "react-dom/client";
import { get, set, setUi } from "@/state/store";
import { startHeadless, dispose, snapshot } from "@/terminal/registry";
import { DiffView, NotesBar } from "@/features/review/DiffView";
import { useReview } from "@/lib/review";
import { Composer } from "@/features/composer/Composer";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** Wait for `cond`, however busy this PC is; false if it never comes true. */
const until = async (cond) => {
  for (let i = 0; i < 100; i++) { if (cond()) return true; await sleep(20); }
  return false;
};
const failures = [];
const check = (ok, msg) => { if (!ok) failures.push(msg); };
const written = [];
let screenOf = null;
let crash = "";
window.addEventListener("error", (e) => { crash += e.message; });
mockWindows("main");
mockIPC(async (cmd, args) => {
  if (cmd === "git_info") return { isRepo: false };
  if (cmd === "pty_write") written.push(args.data);
  if (cmd === "pty_spawn") { screenOf = (s) => args.onData.onmessage(new TextEncoder().encode(s).buffer); return 9; }
}, { shouldMockEvents: true });

const FOLDER = "C:/repo/web";
const scope = "c:/repo/web";
const hunk = (lines) => `diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -1,9 +1,9 @@\n${lines.join("\n")}\n`;
const root = createRoot(document.querySelector("#root"));
const show = async (file, diff) => {
  root.render(<><DiffView diff={diff} file={file} scope={scope} /><NotesBar scope={scope} root="C:/repo" targets={Object.values(get().panes)} /></>);
  await sleep(30);
};
const numbers = () => [...document.querySelectorAll(".dl-no[role=button]")];
const clickLine = async (n) => { numbers().find((x) => x.textContent === String(n)).click(); await sleep(30); };
const box = () => document.querySelector(".dn-edit textarea");
const type = async (el, text) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, text);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  await sleep(30);
};
const enter = async (init = {}) => { box()?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init })); await sleep(30); };
/** The code of the row that shows `el`. */
const rowCode = (el) => el?.closest(".dl-row")?.firstChild.lastChild.textContent;
const notes = () => useReview.getState().notes[scope] ?? [];
const noteBox = (text) => [...document.querySelectorAll(".dn")].find((n) => n.textContent.includes(text));
const button = (text) => [...document.querySelectorAll("button")].find((b) => b.textContent.includes(text));

const before = hunk([" top", "+alpha", "+beta", " end"]);
const shifted = hunk([" top", "+new one", "+new two", "+alpha", "+beta", " end"]);

async function test() {
  set({
    activeSpaceId: "a", spaces: [{ id: "a", path: FOLDER, name: "web", color: 0 }], focusedPaneId: "agent",
    panes: { agent: { id: "agent", spaceId: "a", cwd: FOLDER, profileId: "pwsh", agentId: "claude", launchedAgent: true, title: "", state: "idle", stateSince: 0 } },
  });

  // ── Writing a note while an agent edits the same file ──
  await show("web/src/a.ts", before);
  await clickLine(3);
  await type(box(), "use a constant");
  box().focus();
  await show("web/src/a.ts", shifted);
  check(box()?.value === "use a constant", "A half-written note was lost when the diff refreshed");
  check(rowCode(box()) === "+beta", "A half-written note moved to other code when the diff refreshed");
  check(document.activeElement === box(), "The note lost the keyboard when the diff refreshed");

  // ── Another file, and back ──
  await show("web/src/a.ts", "");
  await show("web/src/b.ts", hunk([" b1", "+b2", "+b3", "+b4", "+b5", "+b6"]));
  check(!box(), "The note editor opened on the same line of another file");
  await show("web/src/a.ts", "");
  await show("web/src/a.ts", shifted);
  check(box()?.value === "use a constant", "A half-written note was lost by looking at another file");
  if (!box()) { await clickLine(5); await type(box(), "use a constant"); }

  // Enter that picks a word in an input method (Hindi, Japanese) isn't Enter to save.
  await enter({ isComposing: true });
  check(notes().length === 0 && !!box(), "Enter in an input method saved the note");
  await enter();
  check(notes().length === 1 && notes()[0].line === 5 && notes()[0].code === "beta", "The note was saved on the wrong line: " + JSON.stringify(notes()));

  // Opening another line keeps what was being written.
  await clickLine(4);
  await type(box(), "rename this");
  await clickLine(2);
  check(notes().some((n) => n.text === "rename this" && n.code === "alpha"), "A half-written note was lost by clicking another line");
  if (box()) { box().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); await sleep(30); }
  check(!box(), "Escape closes the editor");

  // ── A saved note follows its code, and is never hidden ──
  await show("web/src/a.ts", before);
  check(rowCode(noteBox("use a constant")) === "+beta", "A saved note sits on the wrong line after the code moved");
  check(notes().find((n) => n.code === "beta")?.line === 3, "A saved note still names its old line number");
  await show("web/src/a.ts", hunk([" top", " end"]));
  check(!!noteBox("use a constant"), "A note whose line is gone can't be seen, but is still counted");
  await show("web/src/a.ts", before);
  const one = () => useReview.setState({ notes: { [scope]: [{ id: "n", file: "web/src/a.ts", line: 3, side: "new", code: "beta", text: "use a constant" }] } });
  one();
  await sleep(30);

  // ── Sending ──
  await startHeadless("agent");
  await until(() => get().panes.agent.ptyId === 9);
  await show("web/src/a.ts", before); // the bar, with the agent now running
  const ask = "Do you want to proceed?\r\n\u276f 1. Yes\r\n  2. No\r\n";
  screenOf(ask);
  await until(() => snapshot("agent").join("\n").includes("1. Yes"));
  await sleep(50);
  written.length = 0;
  button("Send to")?.click();
  await sleep(700);
  check(!written.some((w) => w.includes("\r")), "Sending notes pressed Enter on the agent's permission question");
  check(notes().length === 1, "Notes that weren't sent are gone");
  check(get().ui.prompt?.title.includes("asking you something"), "Nobody was told why the notes weren't sent");
  setUi({ prompt: null, composer: true });

  // The composer, to the same agent.
  written.length = 0;
  const other = document.body.appendChild(document.createElement("div"));
  const composer = createRoot(other);
  composer.render(<Composer />);
  if (!(await until(() => other.querySelector("textarea")))) throw new Error("the composer didn't open: " + crash);
  await type(other.querySelector("textarea"), "do more");
  [...other.querySelectorAll("button")].filter((b) => /send/i.test(b.textContent)).pop().click();
  await sleep(700);
  check(!written.some((w) => w.includes("\r")), "The composer pressed Enter on the agent's permission question");
  check(other.querySelector("textarea")?.value === "do more", "The composer dropped a prompt it didn't send");
  composer.unmount();
  setUi({ prompt: null, composer: false });

  // Answered: now it goes, with a path from the agent's own folder.
  screenOf("\x1b[2J\x1b[H> ");
  await until(() => !snapshot("agent").join("\n").includes("1. Yes"));
  await sleep(50);
  one();
  await sleep(30);
  written.length = 0;
  button("Send to")?.click();
  check(await until(() => written.some((w) => w.endsWith("\r"))), "The notes weren't sent");
  const sent = written.join("");
  check(sent.includes("1. src/a.ts line 3: `beta`") && sent.includes("use a constant"), "The agent got a path that isn't there from its folder: " + sent.slice(0, 200));
  check(notes().length === 0, "Sent notes stayed");
  dispose("agent");
  document.title = failures.length ? "FAIL " + failures.join(" | ") : "PASS";
}

test().catch((error) => { document.title = "FAIL " + String(error) + " | " + failures.join(" | "); });
