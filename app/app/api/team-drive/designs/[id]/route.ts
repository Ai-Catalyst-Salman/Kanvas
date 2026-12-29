import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/** Batch 32: GET reads a team design; PUT updates it (its creator or a team admin only). */
const run = async (request: Request, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  return teamResponse(await handleTeamDrive(request, "design", typeof id === "string" ? id : ""));
};

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
