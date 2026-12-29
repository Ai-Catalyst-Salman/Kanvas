import { handleImageAiRequest, handleImageAiStatus } from "@/lib/server/imageAi";

/**
 * Batch 30: /api/image-ai — the hybrid cloud AI router (Gemini Vision Grab Text with OCR.space backup, Cloudflare
 * Workers AI background generation, optional Modal GPU for BG Remover / Magic Remover / Magic Grab / Upscaler).
 * GET answers which providers are configured (booleans only); POST runs one action for a verified
 * @kahanievents.in Google account. Every gate, limit and provider call is in lib/server/imageAi. With
 * `cacheComponents` every route runs on Node.js and a `runtime` export is refused by the build, so none is declared.
 */

const run = async (request: Request) => {
  const r = await handleImageAiRequest(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

const status = (request: Request) => {
  const r = handleImageAiStatus(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

export const GET = status;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
