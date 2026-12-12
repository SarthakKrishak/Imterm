// Download counter, kept in Redis (Upstash, connected to the Vercel project from its Storage
// tab, which sets the variables below). Privacy: no IP address or user agent is stored. Each
// download makes a one-way hash of (IP, browser, day, a secret), kept for a day only so the
// same person clicking twice counts once; the only lasting value is the total.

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

export async function total(): Promise<number> {
  return Number((await redis(["GET", TOTAL_KEY])) ?? 0) || 0;
}
