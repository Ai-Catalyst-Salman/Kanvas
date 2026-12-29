import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/** Batch 32: GET streams a team upload's bytes from this origin (HttpOnly session cookie or Bearer), so canvases and exports never taint. */
const run = async (request: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return teamResponse(await handleTeamDrive(request, "file", typeof id === "string" ? id : ""));
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
