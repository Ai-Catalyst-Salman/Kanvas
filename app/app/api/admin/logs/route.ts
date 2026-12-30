import { handleAdminLogs } from "@/lib/server/adminLogs";

/**
 * Batch 33: GET the team activity log for KANVAS_TEAM_ADMIN_EMAILS admins only (403 ADMIN_ONLY otherwise; fail
 * closed when unset). `?format=csv` downloads it as a formula-injection-safe CSV. Every gate is in
 * lib/server/adminLogs. With `cacheComponents` every route runs on Node.js and a `runtime` export is refused.
 */
const run = async (request: Request) => {
  const r = await handleAdminLogs(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
