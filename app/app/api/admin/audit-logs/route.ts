import { handleAdminLogs } from "@/lib/server/adminLogs";

/**
 * Batch 37: GET /api/admin/audit-logs — the same admins-only handler as /api/admin/logs (which the dashboard uses),
 * read fresh from storage on every call and never cached.
 */
const run = async (request: Request) => {
  const r = await handleAdminLogs(request);
  return new Response(r.body, { status: r.status, headers: { ...r.headers, "cache-control": "private, no-store, max-age=0" } });
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
