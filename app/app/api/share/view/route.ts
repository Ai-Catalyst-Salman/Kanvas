import { handleShareRequest } from "@/lib/server/shareView";

/**
 * Batch 19: GET /api/share/view?id=<driveFileId> — the design behind a
 * "Anyone with the link can view" Drive share, for signed-out viewers of
 * /view/<id>. Validated id, fixed Google Drive download URL, every redirect
 * hop allow-listed, 4 MB streamed cap, rate / in-flight limits, AUTH_REQUIRED
 * for anything Google keeps behind sign-in, schema-validated and scrubbed
 * JSON only (lib/server/shareView). Private files never pass through here.
 */
export async function GET(request: Request) {
  const r = await handleShareRequest(request);
  return new Response(r.body, { status: r.status, headers: r.headers });
}
