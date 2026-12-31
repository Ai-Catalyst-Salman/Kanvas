import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/** Batch 34: GET `?q=<name>` searches the whole Kahani team library by name (recursive, root-contained, system items hidden). */
const run = async (request: Request) => teamResponse(await handleTeamDrive(request, "search"));

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
