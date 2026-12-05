// GET /api/downloads → { "count": 1234 }, cached at the edge for a minute so page views don't
// each reach the database. { "count": null } when the counter isn't set up.
import { configured, total } from "./_counter.js";

export async function GET(): Promise<Response> {
  let count: number | null = null;
  if (configured()) count = await total().catch(() => null);
  return Response.json(
    { count },
    { headers: { "Cache-Control": count == null ? "no-store" : "public, max-age=0, s-maxage=60, stale-while-revalidate=600" } },
  );
}
