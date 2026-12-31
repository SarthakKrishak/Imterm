// The user count, end to end: the app's own reporting code (src-tauri/src/usercount.rs) against the
// website's own functions (website/api), with a small stand-in for the Redis database.
// Nothing leaves this PC:  node scripts/test-user-count.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

// The functions import each other as ".js", the names they have once deployed.
registerHooks({
  resolve: (spec, ctx, next) => next(spec.startsWith("./_") ? spec.replace(/\.js$/, ".ts") : spec, ctx),
});

const listen = (handler) => new Promise((resolve) => {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d)).on("end", () => handler(req, res, body));
  }).listen(0, "127.0.0.1", () => resolve({ url: `http://127.0.0.1:${s.address().port}/`, close: () => { s.closeAllConnections(); s.close(); } }));
});

const kv = new Map();
const seen = new Map(); // the "termium:pcs" sorted set
let broken = false;
const run = ([cmd, key, ...a]) => {
  if (cmd === "ZSCORE") return seen.has(a[0]) ? String(seen.get(a[0])) : null;
  if (cmd === "ZADD") return seen.set(a[1], Number(a[0])), 1;
  if (cmd === "ZREM") return seen.delete(a[0]) ? 1 : 0;
  if (cmd === "ZCARD") return seen.size;
  if (cmd === "ZCOUNT") return [...seen.values()].filter((t) => t >= Number(a[0])).length;
  if (cmd === "GET") return kv.get(key) ?? null;
  if (cmd === "SET") return kv.has(key) ? null : (kv.set(key, String(a[0])), "OK");
  if (cmd === "INCR") return kv.set(key, String(Number(kv.get(key) ?? 0) + 1)), Number(kv.get(key));
  throw new Error(`the stand-in doesn't know ${cmd}`);
};
const redis = await listen((_req, res, body) => {
  if (broken) return res.writeHead(500).end();
  res.end(JSON.stringify({ result: run(JSON.parse(body)) }));
});
process.env.KV_REST_API_URL = redis.url;
process.env.KV_REST_API_TOKEN = "test";

const { POST } = await import("../website/api/count.ts");
const { GET } = await import("../website/api/downloads.ts");
const post = (body, ip = "203.0.113.1") => POST(new Request("https://site.test/api/count/", {
  method: "POST", headers: ip ? { "x-vercel-forwarded-for": ip } : {}, body: typeof body === "string" ? body : JSON.stringify(body),
})).then((r) => r.status);
const counts = async () => (await GET()).json();
const id = (n) => n.toString(16).padStart(32, "0");
const DAY = 24 * 60 * 60 * 1000;

try {
  // One PC counts once, however often it reports.
  for (let i = 0; i < 3; i++) assert.equal(await post({ id: id(1) }), 204);
  assert.deepEqual((await counts()).pcs, { active: 1, total: 1 });
  // A PC not seen for a month isn't in use, until it comes back.
  seen.set(id(1), Date.now() - 31 * DAY);
  assert.deepEqual((await counts()).pcs, { active: 0, total: 1 });
  assert.equal(await post({ id: id(1) }), 204);
  assert.deepEqual((await counts()).pcs, { active: 1, total: 1 });
  // Turned off: gone.
  assert.equal(await post({ id: id(1), leave: true }), 204);
  assert.deepEqual((await counts()).pcs, { active: 0, total: 0 });
  // Not a number Termium made.
  for (const bad of ["", "null", "[]", "{", { id: 5 }, { id: "x".repeat(32) }, { id: id(1) + "0" }, {}]) assert.equal(await post(bad), 400);
  assert.equal(await post({ id: id(1) }, null), 503);
  assert.equal(seen.size, 0);

  // A script can't add PCs without end, and can't shut out the ones already counted.
  const answers = [];
  for (let i = 1; i <= 25; i++) answers.push(await post({ id: id(100 + i) }, "203.0.113.9"));
  assert.equal(answers.filter((s) => s === 204).length, 20);
  assert.equal(await post({ id: id(101) }, "203.0.113.9"), 204);
  assert.equal(await post({ id: id(2) }, "203.0.113.10"), 204, "another network isn't affected");
  assert.ok([...kv.keys()].every((k) => !k.includes("203.0.113")), "an IP address was stored");

  // The database is down: the page shows nothing, and the app tries again later.
  broken = true;
  assert.equal(await post({ id: id(1) }), 503);
  assert.deepEqual(await counts(), { count: null, pcs: null });
  broken = false;

  // Now the app itself, over HTTP.
  seen.clear();
  const site = await listen(async (req, res, body) => {
    const r = await POST(new Request("https://site.test" + req.url, { method: req.method, headers: { ...req.headers, "x-vercel-forwarded-for": "203.0.113.50" }, body }));
    res.writeHead(r.status).end();
  });
  const app = (env) => new Promise((resolve, reject) => {
    const p = spawn("cargo", ["test", "--lib", "usercount::tests::reports_to_the_website", "--", "--ignored", "--exact"], {
      cwd: fileURLToPath(new URL("../src-tauri", import.meta.url)), env: { ...process.env, TERMIUM_COUNT_URL: site.url + "api/count/", ...env },
    });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", reject);
    p.on("exit", (code) => (code === 0 && out.includes("1 passed") ? resolve() : reject(new Error(out.slice(-3000)))));
  });
  try {
    await app({});
    assert.equal(seen.size, 1, "two days of reports from one PC are one PC");
    await app({ TERMIUM_COUNT_LEAVE: "1" });
    assert.equal(seen.size, 1, "a second PC joined and left");
  } finally {
    site.close();
  }
  console.log("User count: one PC counts once, leaves when turned off, and fakes are limited. The app and the website agree.");
} finally {
  redis.close();
}
