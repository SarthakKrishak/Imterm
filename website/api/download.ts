// GET /api/download → counts the download, then redirects to the current Windows installer
// (named in updates/latest.json, which the release script writes). Counting never blocks or
// breaks a download: if it fails, the redirect still happens.
import { configured, countDownload, isPerson } from "./_counter.js";

export async function GET(request: Request): Promise<Response> {
  const origin = new URL(request.url).origin;
  let target = "/#download";
  try {
    const latest = (await (await fetch(`${origin}/updates/latest.json`, { signal: AbortSignal.timeout(2500) })).json()) as {
      platforms: Record<string, { url: string }>;
    };
    target = new URL(latest.platforms["windows-x86_64"].url).pathname;
  } catch {
    // keep the fallback: the download section, which links the file directly
  }

  const ua = request.headers.get("user-agent");
  if (configured() && isPerson(ua) && target.startsWith("/download/")) {
    const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || request.headers.get("x-real-ip") || "unknown";
    await countDownload(ip, ua!).catch(() => {});
  }

  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
