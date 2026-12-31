// Two counters, kept in Redis (Upstash, connected to the Vercel project from its Storage tab,
// which sets the variables below). No IP address or user agent is stored in either.
//
// Downloads: clicks on the download button. Each makes a one-way hash of (IP, browser, day, a
// secret), kept for a day only so the same person clicking twice counts once; the only lasting
// value is the total. It says nothing about who installed Termium, or still uses it.
//
// PCs: copies of Termium that are really in use. Each has a random number it made itself
// (src-tauri/src/usercount.rs) and reports about once a day. Kept: that number and when it was
// last seen, so every PC counts once. A new number also counts against its network's daily limit,
// under the same kind of one-way hash, kept for a day.

// Node globals, declared here so the site's TypeScript setup needs no Node types.
declare const process: { env: Record<string, string | undefined> };

const URL_VARS = ["KV_REST_API_URL", "UPSTASH_REDIS_REST_URL"];
const TOKEN_VARS = ["KV_REST_API_TOKEN", "UPSTASH_REDIS_REST_TOKEN"];
const TOTAL_KEY = "imterm:downloads:windows";

function env(names: string[]): string | undefined {
  for (const n of names) if (process.env[n]) return process.env[n];
  return undefined;
}

export function configured(): boolean {
  return !!(env(URL_VARS) && env(TOKEN_VARS));
}

async function redis(command: (string | number)[]): Promise<unknown> {
  const res = await fetch(env(URL_VARS)!, {
    method: "POST",
    headers: { Authorization: `Bearer ${env(TOKEN_VARS)}`, "Content-Type": "application/json" },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(2500),
  });
  if (!res.ok) throw new Error(`redis ${res.status}`);
  return ((await res.json()) as { result: unknown }).result;
}

// Link previews, crawlers, scripts and uptime checks aren't people downloading Termium.
const NOT_A_PERSON = /bot|crawl|spider|slurp|preview|facebookexternalhit|embed|curl|wget|python|go-http|java\/|okhttp|axios|node-fetch|undici|headless|lighthouse|monitor|uptime|scan/i;

export function isPerson(userAgent: string | null): boolean {
  return !!userAgent && userAgent.length > 20 && !NOT_A_PERSON.test(userAgent);
}

async function visitorKey(ip: string, userAgent: string): Promise<string> {
  const day = new Date().toISOString().slice(0, 10);
  const encoder = new TextEncoder();
  // Configure a separate DOWNLOAD_HASH_SECRET in production. Legacy deployments
  // derive a purpose-specific key until the separate secret has been provisioned.
  const secret = process.env.DOWNLOAD_HASH_SECRET || ("termium:download:v1:" + env(TOKEN_VARS));
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const hash = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(JSON.stringify([ip, userAgent, day]))));
  return "imterm:dl-seen:" + Array.from(hash.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Atomic: count only the first download per visitor per day.
const COUNT_ONCE = `
local count = redis.call('INCR', KEYS[3])
if count == 1 then redis.call('EXPIRE', KEYS[3], 60) end
if count > 10 then return 0 end
if redis.call('SET', KEYS[1], '1', 'NX', 'EX', 86400) then return redis.call('INCR', KEYS[2]) end
return 0`;

export async function countDownload(ip: string, userAgent: string): Promise<void> {
  await redis(["EVAL", COUNT_ONCE, 3, await visitorKey(ip, userAgent), TOTAL_KEY, "limit:" + await visitorKey(ip, "")]);
}

const PCS_KEY = "termium:pcs"; // each PC's number → when it was last seen (ms)
const ACTIVE_MS = 30 * 24 * 60 * 60 * 1000;
/** New PCs one network may add in a day. An office can hit this: its other PCs get in later. */
const NEW_PER_DAY = 20;

/** The number a copy of Termium makes for itself: 128 random bits. */
export const isPcId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{32}$/.test(id);

/** Record that a PC is using Termium. False: too many new ones from this network today. */
export async function seenPc(id: string, ip: string): Promise<boolean> {
  if ((await redis(["ZSCORE", PCS_KEY, id])) == null) {
    const limit = "termium:pcs-new:" + (await visitorKey(ip, "pc"));
    await redis(["SET", limit, 0, "NX", "EX", 86400]);
    if (Number(await redis(["INCR", limit])) > NEW_PER_DAY) return false;
  }
  await redis(["ZADD", PCS_KEY, Date.now(), id]);
  return true;
}

export async function forgetPc(id: string): Promise<void> {
  await redis(["ZREM", PCS_KEY, id]);
}

/** `active`: seen in the last 30 days. `total`: ever. */
export async function pcs(): Promise<{ active: number; total: number }> {
  const [active, all] = await Promise.all([redis(["ZCOUNT", PCS_KEY, Date.now() - ACTIVE_MS, "+inf"]), redis(["ZCARD", PCS_KEY])]);
  return { active: Number(active) || 0, total: Number(all) || 0 };
}

export async function total(): Promise<number> {
  return Number((await redis(["GET", TOTAL_KEY])) ?? 0) || 0;
}
