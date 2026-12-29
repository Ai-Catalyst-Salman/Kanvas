import { handleTeamDrive, teamResponse } from "@/lib/server/teamDrive";

/**
 * Batch 32: GET lists the universal Kahani team uploads (`Kanvas/Uploads`); POST stores one raster image
 * (≤ 10 MB, magic bytes checked) for every @kahanievents.in teammate. Every gate is in lib/server/teamDrive.
 * With `cacheComponents` every route runs on Node.js and a `runtime` export is refused, so none is declared.
 */
const run = async (request: Request) => teamResponse(await handleTeamDrive(request, "uploads"));

export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
