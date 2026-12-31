// Browser test of the Code view beside running agents, and of panes that end or fail early.
// All filesystem and desktop commands use synthetic data.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { emit } from "@tauri-apps/api/event";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { get, set } from "@/state/store";
import { onWindowKey } from "@/app/keys";
import { startHeadless, dispose, onExit, snapshot } from "@/terminal/registry";
import CodeView from "@/features/code/CodeView";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** Wait for `cond`, however busy this PC is; false if it never comes true. */
const until = async (cond) => {
  for (let i = 0; i < 100; i++) { if (cond()) return true; await sleep(20); }
  return false;
};
const failures = [];
const check = (ok, msg) => { if (!ok) failures.push(msg); };
const calls = [];
let disk = "one\n";
let readDelay = 0;
let exitBeforeId = false;
let checkpointFails = false;
mockWindows("main");
mockIPC(async (cmd, args) => {
  calls.push(cmd);
  if (cmd === "git_info") return { isRepo: checkpointFails };
  if (cmd === "checkpoint_create") throw new Error("error: open(\"db.lock\"): Permission denied");
  if (cmd === "code_list_dir") return ["a.txt", "b.txt"].map((f) => ({ name: f, path: f, dir: false }));
  if (cmd === "code_read") { const text = disk; await sleep(readDelay); return { text, size: 4, mtime: 1 }; }
  if (cmd === "code_head") { await sleep(20); return { status: "tracked", text: "one\n" }; }
  if (cmd === "git_changes") return [];
  if (cmd === "clipboard_read") return { text: "pasted" };
  if (cmd === "pty_spawn") {
    if (exitBeforeId) { onExit(77, 3); await sleep(20); return 77; }
    return 5;
  }
}, { shouldMockEvents: true });

const editor = () => EditorView.findFromDOM(document.querySelector(".cm-content"));
const text = () => editor()?.state.doc.toString();
const press = (key, code, mods = {}) => {
  const e = new KeyboardEvent("keydown", { key, code, keyCode: code.startsWith("Key") ? code.charCodeAt(3) : 0, bubbles: true, cancelable: true, ...mods });
  document.activeElement.dispatchEvent(e);
  return e;
};

async function test() {
  window.addEventListener("keydown", onWindowKey, true);
  const root = createRoot(document.querySelector("#root"));
  // A plain terminal has the app's focus while you type in the Code view.
  set((s) => ({
    activeSpaceId: "a", spaces: [{ id: "a", path: "C:/a", name: "a", color: 0 }], focusedPaneId: "shell",
    panes: { shell: { id: "shell", spaceId: "a", cwd: "C:/a", profileId: "pwsh", agentId: "claude", state: "idle" } },
    git: { a: { isRepo: true, branch: "main", changed: 0 } }, settings: { ...s.settings, codeFollow: false },
  }));
  root.render(<CodeView />);
  await until(() => document.querySelectorAll(".cv-row").length === 2);
  document.querySelector(".cv-row").click();
  if (!(await until(() => text() === "one\n"))) throw new Error("a.txt didn't open");
  await sleep(50); // its text in the last commit
  editor().focus();

  // ── Keys belong to the editor while you type in it ──
  check(!press("v", "KeyV", { ctrlKey: true }).defaultPrevented, "Ctrl+V in the Code view pasted into the terminal");
  check(!press("Enter", "Enter", { shiftKey: true }).defaultPrevented || editor().state.doc.lines === 3, "Shift+Enter in the Code view went to the agent");
  editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: "x\ny\n" }, selection: { anchor: 0 } });
  press("K", "KeyK", { ctrlKey: true, shiftKey: true });
  check(editor().state.doc.toString() === "y\n", "Ctrl+Shift+K in the Code view cleared the terminal instead of deleting a line");
  press("I", "KeyI", { ctrlKey: true, shiftKey: true });
  check(get().ui.code === true, "Termium's own shortcuts still work from the Code view");
  editor().dispatch({ changes: { from: 0, to: editor().state.doc.length, insert: "one\n" } });
  await sleep(50);

  // ── The same keys on a Russian keyboard ──
  document.activeElement.blur();
  check(press("м", "KeyV", { ctrlKey: true }).defaultPrevented, "Ctrl+V on a non-Latin keyboard didn't paste");

  // ── An agent's edit shows, even when git's status moves at the same moment ──
  readDelay = 120;
  disk = "one\ntwo\n";
  void emit("code-changed", { root: "C:/a", changes: [{ path: "a.txt", kind: "write" }] });
  await sleep(30);
  set({ git: { a: { isRepo: true, branch: "main", changed: 1 } } });
  check(await until(() => text() === "one\ntwo\n"), "An agent's edit was dropped: the file on screen is old");

  // Two edits in a row, the first read slower than the second: the last one stays.
  readDelay = 200;
  disk = "first\n";
  void emit("code-changed", { root: "C:/a", changes: [{ path: "a.txt", kind: "write" }] });
  await sleep(20);
  readDelay = 10;
  disk = "second\n";
  void emit("code-changed", { root: "C:/a", changes: [{ path: "a.txt", kind: "write" }] });
  await sleep(400);
  check(text() === "second\n", "An older read replaced a newer edit");

  // An edit made while the file is still opening isn't missed.
  readDelay = 100;
  disk = "before\n";
  document.querySelectorAll(".cv-row")[1].click();
  await sleep(30);
  readDelay = 10;
  disk = "after\n";
  void emit("code-changed", { root: "C:/a", changes: [{ path: "b.txt", kind: "write" }] });
  check(await until(() => text() === "after\n"), "An edit made while the file was opening was missed");
  root.unmount();

  // ── A program that ends before the page knows its id ──
  exitBeforeId = true;
  set({ panes: { quick: { id: "quick", spaceId: "a", cwd: "C:/a", profileId: "pwsh", state: "none" } } });
  await startHeadless("quick");
  await until(() => get().panes.quick.exited === 3 && snapshot("quick").join("\n").includes("exited"));
  check(get().panes.quick.exited === 3 && snapshot("quick").join("\n").includes("process exited with code 3"), "A program that ended at once left a dead pane with no message");
  dispose("quick");
  exitBeforeId = false;

  // ── A checkpoint that can't be made doesn't stop the agent ──
  checkpointFails = true;
  calls.length = 0;
  set({ panes: { agent: { id: "agent", spaceId: "a", cwd: "C:/a", profileId: "pwsh", launchedAgent: true, agentId: "claude", state: "none" } } });
  await startHeadless("agent");
  await until(() => calls.includes("pty_spawn"));
  check(calls.includes("checkpoint_create") && calls.includes("pty_spawn"), "A failed checkpoint stopped the agent from starting");
  check(get().ui.toasts.some((t) => JSON.stringify(t).includes("Permission denied")), "Nobody was told the checkpoint failed");
  dispose("agent");
  document.title = failures.length ? "FAIL " + failures.join(" | ") : "PASS";
}

test().catch((error) => { document.title = "FAIL " + String(error) + " | " + failures.join(" | "); });
