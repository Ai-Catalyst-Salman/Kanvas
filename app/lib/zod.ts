import * as z from "zod";

/**
 * Batch 8: the one place the app imports zod. `jitless` stops zod v4 from probing
 * `new Function("")` to compile fast parsers, so the strict Content-Security-Policy
 * (no 'unsafe-eval' in production) sees no `script-src eval` violation. Validation
 * is identical; parsing uses zod's interpreted path.
 */
z.config({ jitless: true });

export { z };
