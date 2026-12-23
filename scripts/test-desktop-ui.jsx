// Browser smoke test. All filesystem and desktop commands use synthetic data.
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { set } from "@/state/store";
import { flushAll } from "@/state/actions";
import { startHeadless, dispose } from "@/terminal/registry";
import CodeView from "@/features/code/CodeView";
import { RemoteSettings } from "@/features/settings/sections/Remote";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const check = (ok, msg) => { if (!ok) throw new Error(msg); };
const calls = [];
const writes = [];
let checkpointDone = false;
let premature = false;
let killed;
mockWindows("main");
mockIPC(async (cmd, args) => {
  calls.push(cmd);
  if (cmd === "git_info") return { isRepo: true };
  if (cmd === "checkpoint_create") {
    await sleep(65);
    checkpointDone = true;
    return null;
  }
  if (cmd === "pty_spawn") {
    premature = !checkpointDone;
    await sleep(150);
    return 42;
  }
  if (cmd === "pty_kill") killed = args.id;
  if (cmd === "code_list_dir") return [{ name: "sample.txt", path: "sample.txt", dir: false }];
  if (cmd === "code_read") return { text: "initial", size: 7, mtime: 1 };
  if (cmd === "git_changes") return [];
  if (cmd === "code_write") {
    writes.push(args.text);
    await sleep(60);
    return writes.length + 1;
  }
}, { shouldMockEvents: true });

async function test() {
  const root = createRoot(document.querySelector("#root"));
  root.render(<RemoteSettings />);
  await sleep(100);
  check(document.body.innerText.includes("Control Termium from your phone") && document.body.innerText.includes("Coming soon"), "Remote status");
  check(document.body.innerText.includes("SSH hosts") && document.body.innerText.includes("Add host"), "SSH hosts");
  check(!calls.some((name) => name.startsWith("remote_")), "Unexpected remote call");
  set({ activeSpaceId: "a", spaces: ["a", "b"].map((id) => ({ id, path: id, name: id, color: 0 })) });
  root.render(<CodeView />);
  await sleep(100);
  document.querySelector(".cv-row").click();
  await sleep(100);
  const editor = () => EditorView.findFromDOM(document.querySelector(".cm-content"));
  const save = () => editor().contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true, bubbles: true }));
  const type = (insert) => editor().dispatch({ changes: { from: editor().state.doc.length, insert } });
  type(" draft");
  await sleep(50);
  set({ activeSpaceId: "b" });
  await sleep(80);
  let blocked = false;
  try { await flushAll(); } catch (error) { blocked = String(error).includes("Code"); }
  check(blocked, "Quit should stop for hidden drafts");
  set({ activeSpaceId: "a" });
  await sleep(80);
  check(editor().state.doc.toString() === "initial draft", "Draft lost on switching spaces");
  root.render(null);
  await sleep(80);
  root.render(<CodeView />);
  await sleep(80);
  save();
  type(" later");
  await sleep(130);
  check(writes[0] === "initial draft", "Restored editor could not save");
  check(document.querySelector(".cv-dirty"), "A late save cleared newer edits");
  save();
  await sleep(130);
  await flushAll();
  check(writes[1] === "initial draft later" && !document.querySelector(".cv-dirty"), "Final save failed");
  root.unmount();
  set({ panes: { test: { id: "test", cwd: "a", launchedAgent: true, agentId: "claude" } } });
  const started = startHeadless("test");
  await sleep(110);
  check(calls.includes("pty_spawn") && !premature, "Checkpoint did not precede spawn");
  dispose("test");
  await sleep(160);
  check(await started === null && killed === 42, "A late PTY survived disposal");
  document.title = "PASS";
}

test().catch((error) => { document.title = "FAIL " + String(error); });
