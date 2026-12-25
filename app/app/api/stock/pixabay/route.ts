import { guardStockRequest, handlePixabaySearch, searchInFlight, searchLimiter } from "@/lib/server/pixabay";

/**
 * Batch 6P: GET /api/stock/pixabay — validated, SafeSearch, 24 h cached Pixabay
 * search. PIXABAY_API_KEY is read on the server only and never returned.
 * Batch 8: per-client rate limit (429 + Retry-After).
 * Batch 16: query-length cap (414), in-flight upstream cap (503), no-throw guard.
 */
export async function GET(request: Request) {
  return guardStockRequest(request, searchLimiter, searchInFlight, async (searchParams) => {
    const r = await handlePixabaySearch(searchParams, { apiKey: process.env.PIXABAY_API_KEY, signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]) });
    return Response.json(r.body, { status: r.status, headers: r.headers });
  });
}
