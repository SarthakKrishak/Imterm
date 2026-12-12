import { build } from "vite";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import assert from "node:assert/strict";

const browser = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { output } = await build({
  logLevel: "error",
  build: { write: false, rollupOptions: { input: "scripts/test-desktop-ui.jsx" } },
});
const entry = output.find((item) => item.isEntry);
const server = createServer((req, res) => {
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end(`<title>WAIT</title><div id="root"></div><script type="module" src="/${entry.fileName}"></script>`);
  }
  const asset = output.find((item) => "/" + item.fileName === req.url);
  if (!asset) return res.writeHead(404).end();
  res.setHeader("Content-Type", asset.type === "chunk" ? "text/javascript" : "text/css");
  res.end(asset.code ?? asset.source);
});
const profile = await mkdtemp(join(tmpdir(), "termium-ui-test-"));
try {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const { stdout } = await promisify(execFile)(browser, [
    "--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions",
    "--user-data-dir=" + profile, "--virtual-time-budget=4500", "--dump-dom",
    "http://127.0.0.1:" + server.address().port,
  ], { timeout: 45000, windowsHide: true });
  const title = stdout.match(/<title>(.*?)<\/title>/)?.[1];
  assert.equal(title, "PASS");
  console.log("Remote placeholder, draft retention, quit guard, delayed save, checkpoint ordering and PTY cleanup passed.");
} finally {
  server.close();
  const target = resolve(profile);
  assert.equal(dirname(target), resolve(tmpdir()));
  assert.match(basename(target), /^termium-ui-test-[a-zA-Z0-9]{6}$/);
  await rm(target, { recursive: true, force: true, maxRetries: 5 });
}
