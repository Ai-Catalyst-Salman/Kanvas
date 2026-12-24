import { handlePixabaySearch, rateLimited, searchLimiter } from "@/lib/server/pixabay";
import { clientKey } from "@/lib/security";

/**
 * Batch 6P: GET /api/stock/pixabay — validated, SafeSearch, 24 h cached Pixabay
 * search. PIXABAY_API_KEY is read on the server only and never returned.
 * Batch 8: per-client rate limit (429 + Retry-After).
 */
export async function GET(request: Request) {
  const limited = rateLimited(searchLimiter, clientKey(request.headers));
  if (limited) return Response.json(limited.body, { status: limited.status, headers: limited.headers });
  const { searchParams } = new URL(request.url);
  const r = await handlePixabaySearch(searchParams, { apiKey: process.env.PIXABAY_API_KEY, signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]) });
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
