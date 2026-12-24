# Batch 8-FINAL: exact-size exports, Drive folder picker, /login + secure sign-out, OWASP hardening

Status: 2026-12-23. `schemaVersion` stays 1; no schema change. Scope stays `drive.file`.

## Forensic findings
- **Export engine is model-driven.** `exportDesign` renders every page through `renderPageToCanvas` / `mountPage`: an off-screen host sized to the page in page units. It never reads stage zoom, `getBoundingClientRect` of the stage, or `devicePixelRatio`. PNG/JPG = `round(w × scale) × round(h × scale)`, PDF page = `w × 0.75 × h × 0.75` pt, PPTX = 9525 EMU / px.
- **Real causes of "shrunken" downloads:**
  1. Pixabay drag-and-drop embedded the 340 px tile snapshot instead of the full-resolution asset.
  2. Download selection exported only a single element at a fixed 2× and dropped rotation.
  3. The Download dialog said "1×" without saying that 1× is the exact canvas size.
- **CSP findings (from the smoke's `securitypolicyviolation` counter):**
  1. zod v4 probes `Function("")` to decide whether to JIT-compile parsers.
  2. JSZip's `require("stream")` pulled in the bundler's `stream` + `util` polyfills. The `util` polyfill runs `Function("return function*() {}")` when it loads.

  Both were swallowed by `try/catch`, so they never showed as console errors. Under a strict CSP each was still a `script-src eval` violation.

## Fixes
- **Exact 1:1 sizes.**
  - The size picker offers `1× Exact / 2× Crisp / 3× Print / Custom width` (default 1×). A live readout (`describeOutput`) shows the output, for example "Output: 1920 × 1080 px (1× exact canvas size)", the PDF page in pt / in, and the PPTX slide in in / mm.
  - Pixabay drops resolve `largeImageURL` / `webformatURL` before falling back to the tile.
  - Download selection renders `selectionPage(els)`: one element at its own size, unrotated; several elements in their rotated joint bounds, moved to the origin.
- **Drive Folder Picker** (`components/editor/drive/DriveFolderPicker.tsx`):
  - Breadcrumb, Up, folder list (`listSubfolders`), New folder (`createFolder`, sanitized name).
  - Confirm is disabled at My Drive root: nothing is saved loose in My Drive.
  - Used by:
    - File → Save to folder… (moves the design, with a "save new designs here by default" option);
    - Make a copy → Change folder…;
    - Download → Save to Google Drive, for PPTX / PDF / PNG / JPG / SVG with exact MIME types and an editable file name.
  - Default save folder and last export folder are remembered per account.
  - After saving: "Open file in Drive" + "Open folder" links.
  - Ctrl+S and File → Save to Drive show `Saving…`, then `Saved to <Folder>`. A failure shows `Save failed: …` with Retry, and the local draft is kept.
- **Auth:**
  - New `/login` page: Google sign-in with `hd`, a safe `?next=` (`safeNextPath`), "Continue offline (browser only)", and OAuth diagnostics showing `window.location.origin`.
  - The token lives in memory only; any legacy stored token is dropped. A reload needs one Reconnect click, with the remembered account and no chooser.
  - Sign-out:
    - aborts in-flight Drive requests and clears timers / caches;
    - calls `google.accounts.id.disableAutoSelect()` and revokes the token;
    - wipes state and redirects to `/login?signedOut=1` ("Signed out securely.").
  - A 401 sets `sessionLost` and shows a "Session expired: Re-authenticate" banner.
- **OWASP hardening:**
  - Security headers on every route (`lib/securityHeaders.ts` via `next.config.ts`):
    - CSP, nosniff, `X-Frame-Options: DENY`, Referrer- and Permissions-Policy;
    - COOP `same-origin-allow-popups`;
    - no `X-Powered-By`.
  - Content and input:
    - link schemes limited to https / http / mailto / tel (`safeLinkUrl`);
    - `escapeDriveQuery`;
    - JSON size cap, prototype-pollution reviver, and `schemaVersion === 1` enforced on import;
    - filename sanitizing.
  - SSRF proxy:
    - private, loopback, link-local, CGNAT, IPv6 and integer/hex host spellings blocked;
    - redirects re-validated;
    - magic-byte sniffing (no SVG / HTML disguised as PNG → 415);
    - 15 MB cap.
  - Rate limits: 120 searches and 300 proxy requests per minute per client, returning 429 with `Retry-After`.
  - No `files.create` without explicit `parents`.
  - Eval-free CSP:
    - `lib/zod.ts` sets `z.config({ jitless: true })` and is the only runtime zod import;
    - `turbopack.resolveAlias.stream.browser` points at `lib/shims/empty-stream.ts`, so JSZip reports `nodestream=false` and the polyfills are not shipped.

## Residuals
- Drive "Recent" can still surface `.easel/*.json` files. Hiding them fully needs `appDataFolder` (an extra OAuth scope); not changed.
- The Pixabay API's `largeImageURL` is at most 1280 px. Stock inserts are capped at 1600 px (`MAX_STOCK_EDGE`).
- `tel:` links stay allowed: the schema already allows them, and they are not an XSS vector.
- The Workspace domain comes from `NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN` / `window.__EASEL_GOOGLE__`. It is public config and is inlined in the client bundle.

## Tests
- `tests/batch8-export-size-parity.test.ts` (24):
  - PNG/JPG 1× / 2× / 3× exact for 1920×1080, 1080², 1080×1920 at zoom 40 / 54 / 100 / 150 %;
  - DPR 2.5 + zoom 35 % has no effect;
  - SVG width / height / viewBox and the image box;
  - PDF MediaBox for 16:9, 1:1, 9:16 and 794×1123 (A4 @ 96 dpi);
  - PPTX `sldSz` / `xfrm` identical at 40 % and 150 %, `ppt/media` = 2× the element;
  - selection tight bounds (400×300; rotated joint AABB);
  - Drive thumbnail 1600 px long side, full page.
- `tests/batch8-security-hardening.test.ts` (30): XSS / SVG, links, Drive q-injection, open redirect, prototype pollution, filenames, SSRF + magic bytes + rate limiting, headers, jitless zod / no `Function()`, Drive parents and the picker, sign-out teardown, in-flight abort, 401 → re-auth, failed saves never report "Saved", secret scan.
- Mutation checks:
  - removing the image `rasterPad` fix fails the PPTX test;
  - removing `escapeDriveQuery` fails 2 tests;
  - removing `jitless` fails the CSP test.
- Updated for the memory-only token: batch5 / batch5b session assertions, smoke R2 / R18 / S12, and 7E-2 (picker). The 6P proxy fixture is now a real PNG signature.
- Smoke `8-0` … `8-14` (exact sizes and painted bboxes are decoded in the browser).

## Verification
- typecheck / lint: 0 errors.
- `npm test`: 554/554.
- `npm run build`: startup 565.0 KB raw / 174.2 KB gz (baseline 564.8 / 174.1); 0 secrets / Supabase in `.next/static`.
- Fresh `next start -p 3101`:
  - headers verified on `/`, `/login`, `/api/stock/pixabay`;
  - live SSRF probes return 403; a 310-request burst returns 429 + `Retry-After`;
  - drawer-jitter: all transitions stable, CLS 0;
  - smoke 529/529: 0 console errors, 0 CSP violations, 0 unhandled rejections.
