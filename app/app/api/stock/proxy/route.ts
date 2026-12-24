import { handleImageProxy, proxyLimiter, rateLimited } from "@/lib/server/pixabay";
import { clientKey } from "@/lib/security";

/**
 * Batch 6P: GET /api/stock/proxy?url= — same-origin bytes for an allowlisted
 * Pixabay image (https://pixabay.com, https://cdn.pixabay.com only), image MIME
 * and <= 15 MB enforced, so canvas inserts, BG Remover and exports never hit
 * CORS taint and saved designs never hotlink an expiring URL.
 * Batch 8: private / metadata hosts refused, magic bytes verified, per-client rate limit.
 */
export async function GET(request: Request) {
  const limited = rateLimited(proxyLimiter, clientKey(request.headers));
  if (limited) return Response.json(limited.body, { status: limited.status, headers: limited.headers });
  const { searchParams } = new URL(request.url);
  const r = await handleImageProxy(searchParams.get("url"), { signal: AbortSignal.any([request.signal, AbortSignal.timeout(15_000)]) });
  if (r.body instanceof Uint8Array) return new Response(r.body as BodyInit, { status: r.status, headers: r.headers });
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
