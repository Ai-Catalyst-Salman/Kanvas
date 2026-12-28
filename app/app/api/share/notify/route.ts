import { handleShareNotifyRequest, handleShareNotifyStatus } from "@/lib/server/shareEmail";

/**
 * Batch 23: POST /api/share/notify — the branded "<name> shared '<design>'
 * with you" email, sent when the owner adds a @kahanievents.in teammate in the
 * Share popover (Drive's own email is turned off). The caller's Google token
 * is verified with Google, the file must be theirs and already shared with the
 * recipient, the link is built from a fixed origin; every gate and limit is in
 * lib/server/shareEmail. Server-only (nodemailer over SMTP) on the Node.js
 * runtime: with `cacheComponents` (next.config) every route runs on Node.js and
 * a `runtime` / `dynamic` export is refused by the build, so none is declared.
 * Reading the request makes every answer dynamic (never prerendered or cached).
 *
 * Batch 25: GET is the capability probe `{ smtpConfigured }` (no env value, no
 * external call; cross-site refused), so the Share popover can fall back to
 * Drive's own email when SMTP isn't set up.
 */

const send = async (request: Request) => {
  const r = await handleShareNotifyRequest(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

const status = (request: Request) => {
  const r = handleShareNotifyStatus(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

export const POST = send;
export const GET = status;
export const PUT = send;
export const PATCH = send;
export const DELETE = send;
