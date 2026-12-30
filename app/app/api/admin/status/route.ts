import { handleAdminStatus } from "@/lib/server/adminLogs";

/**
 * Batch 33: GET `{ isAdmin }` for a verified @kahanievents.in teammate (Bearer or the HttpOnly session cookie), so
 * the editor / Home show the small Admin link to admins only. Never the admin list. Every gate is in
 * lib/server/adminLogs. With `cacheComponents` every route runs on Node.js and a `runtime` export is refused.
 */
const run = async (request: Request) => {
  const r = await handleAdminStatus(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
