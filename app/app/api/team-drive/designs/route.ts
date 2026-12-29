import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/** Batch 32: POST saves the current design (schema-validated, ≤ 5 MB) into a team folder as `<title>.kanvas.json`. */
const run = async (request: Request) => teamResponse(await handleTeamDrive(request, "designs"));

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
