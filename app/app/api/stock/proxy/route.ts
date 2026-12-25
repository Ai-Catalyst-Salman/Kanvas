import { guardStockRequest, handleImageProxy, proxyInFlight, proxyLimiter } from "@/lib/server/pixabay";

/**
 * Batch 6P: GET /api/stock/proxy?url= — same-origin bytes for an allowlisted
 * Pixabay image (https://pixabay.com, https://cdn.pixabay.com only), image MIME
 * and size enforced, so canvas inserts, BG Remover and exports never hit
 * CORS taint and saved designs never hotlink an expiring URL.
 * Batch 8: private / metadata hosts refused, magic bytes verified, per-client rate limit.
 * Batch 16: 4 MB streamed cap (Vercel 4.5 MB response limit), query-length cap (414),
 * in-flight upstream cap (503), no-throw guard.
 */
export async function GET(request: Request) {
  return guardStockRequest(request, proxyLimiter, proxyInFlight, async (searchParams) => {
    const r = await handleImageProxy(searchParams.get("url"), { signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]) });
    if (r.body instanceof Uint8Array) return new Response(r.body as BodyInit, { status: r.status, headers: r.headers });
    return Response.json(r.body, { status: r.status, headers: r.headers });
  });
}
