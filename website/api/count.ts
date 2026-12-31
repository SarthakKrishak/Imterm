// POST /api/count/ { "id": "<32 hex digits>" }: a copy of Termium in use, about once a day.
// { "id": …, "leave": true }: its user turned the count off, so it's removed.
// The app's side, and what the id is: src-tauri/src/usercount.rs.
import { configured, forgetPc, isPcId, seenPc } from "./_counter.js";

const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request): Promise<Response> {
  if (Number(request.headers.get("content-length") ?? 0) > 200) return answer(413);
  const body = (await request.json().catch(() => null)) as { id?: unknown; leave?: unknown } | null;
  if (!isPcId(body?.id)) return answer(400);
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim();
  if (!ip || !configured()) return answer(503);
  try {
    if (body.leave === true) await forgetPc(body.id);
    else if (!(await seenPc(body.id, ip))) return answer(429); // Termium tries again later
    return answer(204);
  } catch {
    return answer(503);
  }
}
