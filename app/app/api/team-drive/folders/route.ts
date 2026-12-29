import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/** Batch 32: GET `?parentId=` lists a team folder (default: the company `Kanvas` root); POST creates a team folder. */
const run = async (request: Request) => teamResponse(await handleTeamDrive(request, "folders"));

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
