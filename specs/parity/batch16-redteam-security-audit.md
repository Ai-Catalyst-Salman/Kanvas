# Batch 16 — B16-MASTER-REDTEAM-PENTEST (16-domain red-team audit)

Scope: `app/` white-box + live grey-box on a fresh `next start` bound to `127.0.0.1:3101`. No payload left
127.0.0.1 (stock routes driven only with inputs rejected before upstream; browser passes block every external host).
Zero UI / CSS / copy / branding change: every edit is in a sanitizer, validator, parser, route guard or header builder.

## Confirmed findings (all fixed, each locked by `tests/batch16-redteam-security.test.ts`)

| ID | Sev | Where | Exploit (proved) | Fix |
|----|-----|-------|------------------|-----|
| F1 | High | `components/editor/Stage.tsx` drop `shape` case → `ElementView.tsx` | Foreign drag data `{kind:"shape",props:{text:{html:"<img onerror>"}}}` (another tab can set the `DND_MIME` type) was spread into the element unsanitized; `ShapeText` renders it via `dangerouslySetInnerHTML`; `script-src 'unsafe-inline'` lets the handler run (Drive token in memory) | Drop payload schema-parsed (`ShapeElementSchema`, unknown keys dropped, no retyping) + `sanitizeElements`; render-time sink `renderSafeHtml` (cached DOMPurify) on all 4 text innerHTML sites; unknown text preset falls back |
| F2 | Med | `lib/sheetFormula.ts` `evaluateSheet` | 2,600-cell reference chain (within 100×26 schema limits) → uncaught `RangeError: Maximum call stack` during render (a shared design bricks the editor) | Stack segmented at `refDepth 200`: deep cells evaluated first on a fresh stack, outer retried (exact values); long cycles settle as memoized `#CYCLE!` |
| F3 | Med | same | Range amplification: 1,300 cells × 3 `SUM` over 1,300 cells = 755 ms main-thread block; whole-sheet self-SUM 316 ms + stack overflow | Shared-range value + number cache (cycle-free reads only), 500 k cell-read budget per evaluation (range reads charged in full) → `#ERR!` |
| F4 | Low | `lib/sheetFormula.ts` `neutralizeCsvCell` | `"  =cmd|' /C calc'!A0"`, `"\n=HYPERLINK(…)"`, full-width `＝` bypassed the DDE guard | Prefix check after leading whitespace / controls + full-width `＝＋－＠` |
| F5 | Low | `lib/drive/client.ts` | Ids from `/view/<id>` / stored prefs went to `/files/${encodeURIComponent(id)}`: `..` / `.` normalize to `/drive/v3/` (path pivot); `addParents` accepted any string | `DRIVE_ID_RE /^[A-Za-z0-9_-]{1,128}$/` on every path id + parents list; reject before any fetch; CSPRNG multipart boundary |
| F6 | Med | `lib/server/pixabay.ts` | `PROXY_MAX_BYTES` 15 MB > Vercel 4.5 MB response cap; malformed `Location` threw `TypeError` (500); body read errors were unhandled; raw (unnormalized) URL forwarded after validation | 4 MB streamed cap (413 even with spoofed / missing Content-Length), guarded redirect parse (403), read errors → 502, fetch the validated normalized URL |
| F7 | Med | `lib/security.ts` `clientKey` | Rate-limit key = first `X-Forwarded-For` hop: rotating a spoofed XFF gave every request a fresh budget (unlimited) | `x-vercel-forwarded-for` only with `VERCEL=1`; `cf-connecting-ip` only with `KANVAS_TRUST_CLOUDFLARE=1`; last XFF hop only with `KANVAS_TRUST_PROXY=1`; else one shared bucket; IP-charset validated |
| F8 | Low | `app/api/stock/*` | No query-length cap, no in-flight upstream cap, a throw → framework 500 | `guardStockRequest`: >2048-char query → 414 first, 429 + Retry-After, 32/16 in-flight cap → 503 + Retry-After, catch-all minimal 500 JSON |
| F9 | Low | `lib/securityHeaders.ts`, `next.config.ts` | No HSTS for the HTTPS deployment | `Strict-Transport-Security: max-age=31536000; includeSubDomains` only when `NODE_ENV=production` and (`VERCEL=1` or `KANVAS_HSTS=1`); never on http://127.0.0.1 (verified live); no `preload` |
| F10 | Low | `lib/exportFormats.ts` (pptxgenjs), `lib/sanitize.ts` | Text / title / notes with `\u0001` produced XML-1.0-invalid `slide1.xml` / `core.xml` (PowerPoint refuses the file); same for exported SVG | `xmlSafeDeep(doc)` before PPTX build; `stripXmlIllegal` on serialized SVG (tags were already escaped) |
| F11 | Low | `lib/io.ts`, `lib/imageTools/ops.ts` | No pixel cap on uploads (65535² PNG bomb); worker jobs unvalidated | Header-size gate (≤16384 px edge, ≤120 MP) before decode; `assertImageOp`: integer dims ≤4096², exact RGBA / mask lengths, known op |

Info (framework, not app-fixable, no leak): Next 16.5.1 answers `TRACE /api/*` with a generic 500 (undici refuses the
method) and `/view/<malformed %-escape>` with a generic 500 (param decode). Bodies are `Internal Server Error` with
no stack or path. Block TRACE/TRACK at Vercel Firewall / Cloudflare WAF.

## Already solid (re-verified)
SSRF allowlist + private/metadata/octal/hex/decimal/IPv4-mapped literals; magic-byte sniffing; `safeNextPath`;
`inAllowedDomain`; token memory-only; `escapeDriveQuery` (`\` before `'`); `safeJsonParse` pollution keys;
DOMPurify SVG/HTML profiles (SMIL, foreignObject, CSS url/expression/@import); `safeLinkUrl`; `sanitizeFilename`;
storage readers (zod / try-catch); `noopener,noreferrer`; no postMessage listeners; dedicated workers terminated.

## Supply chain (`npm audit`: 4 high, 0 critical)
- `zod <4.6.6` (GHSA-mrhx-c7xc-m3w5) only as `@imgly/background-removal`'s nested `zod@3.25.76`; the app no longer
  imports imgly (B14 uses onnxruntime-web directly) and it is absent from `.next` → unreachable. App zod is 4.6.7.
- `image-size` JXL/HEIF/ICNS loops via `pptxgenjs`: Node-only `require` path; not in any client chunk; PPTX images are
  PNGs Kanvas renders → unreachable. No `audit fix --force` (both "fixes" are semver-major downgrades).
- semgrep / gitleaks / osv-scanner not installed (no global installs, per rules); manual secret + bundle scans clean.

## Verification
- tsc 0; eslint 0/0; vitest 780/780 (739 + 41 B16); one full-suite run had a transient failure in batch10
  "3D catalogue items insert as images" (untouched code), passing in isolation and on rerun.
- Mutation: disabling Drive id allowlist, stack segmentation, 4 MB cap, render sink, client-key gating, CSV guard
  each turns the matching B16 test red (6/6).
- build: startup 8 chunks 565.2 KB raw (unchanged) / 174.7 KB gz (level-9 measure); 0 `.map`, 0 secrets, 0 Supabase, 0 eval.
- Live 127.0.0.1:3101: 60 grey-box probes (SSRF 13×403, verbs 405/204, header poisoning, open redirect, traversal 404,
  headers on /, /login, /view, /api, /ocr, 404; no X-Powered-By, no HSTS on http); 4×50 burst: 0 5xx, 0 leaks,
  414 ≤231 ms, probe ≤202 ms, RSS 94→133 MB; rotated spoofed IPs: 120 allowed then 31×429 + Retry-After, recovers.
- Chromium profile: longtask max 126 ms (0 >200 ms), 0 orphan workers, live blob: URLs flat (2), heap cycle-2 vs
  cycle-1 +4.2 %, 0 errors / rejections; jitter 261 STABLE CLS 0; smoke 569/569, 0 console errors, 0 CSP violations.
