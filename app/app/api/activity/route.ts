import { handleActivity } from "@/lib/server/activity";

/**
 * Batch 37: POST /api/activity — one line of Team Activity for work done in a teammate's own Google Drive. The actor
 * is always the verified HttpOnly session's; every gate is in lib/server/activity. With `cacheComponents` every
 * route runs on Node.js and a `runtime` export is refused.
 */
const run = async (request: Request) => {
  const r = await handleActivity(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
