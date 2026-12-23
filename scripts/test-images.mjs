import { build } from "vite";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const browser = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const { output } = await build({ logLevel: "error", build: { write: false, rollupOptions: { input: "scripts/test-images.jsx" } } });
const entry = output.find((o) => o.isEntry);
let report;
const result = new Promise((r) => { report = r; });
const server = createServer((req, res) => {
  if (req.url === "/result") {
    let s = "";
    req.on("data", (d) => { s += d; }).on("end", () => { res.end(); report(s); });
    return;
  }
  if (req.url === "/") {
    res.setHeader("Content-Type", "text/html");
    return res.end(`<!doctype html>${output.filter((o) => o.fileName.endsWith(".css")).map((o) => `<link rel="stylesheet" href="/${o.fileName}">`).join("")}<body><script type="module" src="/${entry.fileName}"></script>`);
  }
  const asset = output.find((o) => "/" + o.fileName === req.url);
  if (!asset) return res.writeHead(404).end();
  res.setHeader("Content-Type", asset.type === "chunk" ? "text/javascript" : req.url.endsWith(".css") ? "text/css" : "application/octet-stream");
  res.end(asset.code ?? asset.source);
});
const profile = await mkdtemp(join(tmpdir(), "termium-images-test-"));
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const chrome = spawn(browser, ["--headless", "--no-first-run", "--disable-background-networking", "--disable-extensions", "--remote-debugging-port=0", "--user-data-dir=" + profile, "http://127.0.0.1:" + server.address().port], { windowsHide: true, stdio: "ignore" });
const timer = setTimeout(() => report("no answer within 45 seconds"), 45_000);
try {
  assert.equal(await result, "PASS");
  console.log("Pictures and search loaded on demand behave as when loaded at startup.");
} finally {
  clearTimeout(timer);
  spawn("taskkill", ["/pid", String(chrome.pid), "/t", "/f"], { stdio: "ignore", windowsHide: true });
  await new Promise((r) => chrome.once("exit", r));
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => {});
}
