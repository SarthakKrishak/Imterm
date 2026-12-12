// The installer is fixed at build time. A missing update feed cannot prevent a download.
import { configured, countDownload, isPerson } from "./_counter.js";
import installer from "../src/installer.json" with { type: "json" };

export async function GET(request: Request): Promise<Response> {
  const target = "/download/" + encodeURIComponent(installer.file);
  const ua = request.headers.get("user-agent");
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim();
  if (ip && configured() && isPerson(ua)) {
    await Promise.race([
      countDownload(ip, ua!).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 250)),
    ]);
  }

  return new Response(null, { status: 302, headers: { Location: target, "Cache-Control": "no-store" } });
}
