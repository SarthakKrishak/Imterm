// GET /api/downloads → { "count": 1234, "pcs": { "active": 210, "total": 340 } }, cached at the
// edge for a minute so page views don't each reach the database. `count` is clicks on the download
// button, `pcs` copies of Termium in use (in the last 30 days, and ever). null: not known.
import { configured, pcs, total } from "./_counter.js";

export async function GET(): Promise<Response> {
  const known = configured();
  const [count, inUse] = await Promise.all([known ? total().catch(() => null) : null, known ? pcs().catch(() => null) : null]);
  return Response.json(
    { count, pcs: inUse },
    { headers: { "Cache-Control": count == null || inUse == null ? "no-store" : "public, max-age=0, s-maxage=60, stale-while-revalidate=600" } },
  );
}
