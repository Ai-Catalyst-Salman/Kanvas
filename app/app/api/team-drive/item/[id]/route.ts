import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/** Batch 32: DELETE removes a team upload, folder or design (its creator or a team admin only; never the root or Uploads). */
const run = async (request: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return teamResponse(await handleTeamDrive(request, "item", typeof id === "string" ? id : ""));
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
