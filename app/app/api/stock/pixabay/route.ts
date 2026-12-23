import { handlePixabaySearch } from "@/lib/server/pixabay";

/**
 * Batch 6P: GET /api/stock/pixabay — validated, SafeSearch, 24 h cached Pixabay
 * search. PIXABAY_API_KEY is read on the server only and never returned.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const r = await handlePixabaySearch(searchParams, { apiKey: process.env.PIXABAY_API_KEY, signal: AbortSignal.any([request.signal, AbortSignal.timeout(10_000)]) });
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
