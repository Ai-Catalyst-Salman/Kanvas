import { handleAuthSession } from "@/lib/server/authSession";

/**
 * Batch 26: the refresh-proof session (lib/server/authSession). GET restores,
 * POST stores (after a server-side Google userinfo check), DELETE clears; the
 * token is kept only in the HttpOnly, AES-256-GCM sealed `kanvas_session` cookie.
 * Node.js is the default runtime (no `runtime` export: `cacheComponents`).
 */

const handle = async (request: Request) => {
  const r = await handleAuthSession(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
export const PUT = handle;
export const PATCH = handle;
