# Batch 0: Pre-flight stabilization

Completed 2026-12-22. Scope: the stock-media pipeline behind Elements › Photos / Icons
(`app/lib/stock.ts`, `app/components/editor/panels/StockMedia.tsx`) and a lightweight
performance audit. No UI outside the stock tiles and status notes changed; no schema change
(`schemaVersion: 1`); no REA inspection of Canva was needed (no new parity surface).

## 1. Findings (root causes)

| # | Symptom | Root cause | Evidence |
|---|---------|------------|----------|
| 1 | Live icons blank in Elements search / Graphics / Icons "See all" | Each Iconify result was its own `<img src="https://api.iconify.design/{prefix}/{name}.svg">`: up to 64 requests per (debounced) query. Iconify's Cloudflare front rate-limits per IP and answers `429 text/plain` with no CORS headers; Chrome's Opaque Response Blocking (ORB) then blocks every such image load. | Live repro: 384 of ~397 icon loads `net::ERR_BLOCKED_BY_ORB`; `curl` → `HTTP/1.1 429`, `Retry-After: 269`, `Content-Type: text/plain` |
| 2 | Clicking an icon failed after a burst ("could not be used") | The insert re-fetched the same `.svg` with `fetch()`; the 429 page has no `Access-Control-Allow-Origin`, so the browser reported a CORS failure. | Console: `Access to fetch at 'https://api.iconify.design/mdi/cat.svg' … blocked by CORS policy` |
| 3 | "You're offline" shown while online | `getJson` mapped every `TypeError` to `offline`; a CORS-less 429 surfaces as exactly that `TypeError`. | Unit test `batch0 › error classification` |
| 4 | Broken-image tiles when an Openverse thumbnail fails | The tile fell back once (CORS → no CORS) and then showed the browser's broken image. | Code review of `PhotoTile` |
| 5 | `unhandledRejection: AbortError: signal is aborted without reason` (stock.ts:323 ← StockIconResults effect cleanup) | **Not reproduced** on the current tree. Every call site already handled the rejection (`.catch`); ~30 forced aborts (StrictMode dev + production, slow-mocked and live, typing storms, unmount mid-flight) produced 0 `unhandledrejection` events in a clean Chrome profile. Line 323 is the hand-written signal bridge (`onAbort = () => ctrl.abort()`), which created reason-less AbortErrors. A fetch-wrapping browser extension in the reporting profile is the most likely remaining source; it cannot be verified from here. | Repro script (deleted), Next dev log forwarder (`forward-logs.js` prefixes window `unhandledrejection` events) |

## 2. Fixes

1. **Batched Iconify markup** (`searchIcons`): after `/search`, the icons are fetched as
   `GET /{prefix}.json?icons=a,b,…` (one request per icon set, ≤ `ICON_BATCH` = 48 names each).
   `parseIconSet` builds full `<svg>` markup (per-icon or set view box; aliases resolved to their
   parent, depth ≤ 4; > 200 KB rejected). Each `StockIcon` carries `svg`. Tiles render the
   **DOMPurify-sanitized** markup as `data:image/svg+xml` images (no network). Inserts and drag use
   the same markup immediately. `fetchIconSvg` only fetches when an icon has no markup. A query
   costs 1 + (number of sets) requests instead of 1 + 64. The sanitized cache is bounded (600).
2. **Cancellation**: `getJson` combines the caller signal with `AbortSignal.timeout(10 s)` via
   `AbortSignal.any` (no manual listener bridge). A caller abort rejects with the caller's reason.
   The panel's `runStock` helper aborts with `supersededReason()` (a named `AbortError`),
   swallows cancellations (`isAbortError`) and never sets state after an abort. An
   already-aborted signal never reaches the network.
3. **Classification**: `offline` only when `navigator.onLine === false`. A timeout or
   network/CORS failure while online is `error`, and a readable 429 is `rate-limited` (shared 60 s
   cooldown). Failed results are never cached.
4. **Retry**: photo status notes (`StatusNote`) and the Iconify "More icons" status both carry a
   Retry button. It sends one user-initiated request (`clearStockCooldown()` + attempt counter),
   with a spinner while in flight.
5. **Photo tile fallback chain** (`tileSources`): thumbnail with CORS (drag snapshot possible) →
   thumbnail without CORS → full https image → "Preview unavailable" placeholder. The tile keeps
   its fixed aspect-ratio box, so there is no layout shift.

## 3. Performance audit (Before → After)

Probe: Playwright + Chrome, 1600×1000, stock APIs routed to instant fixtures (64 icons per
search) so the numbers measure the app. Long tasks are from `PerformanceObserver('longtask')`.

| Scenario | Dev before | Dev after | Production after |
|----------|-----------|-----------|------------------|
| Stock requests for one icon search (64 results) | **67** | **5** | **4** |
| Live icon loads blocked by ORB (real Iconify, burst of searches) | **384** | **0** | **0** |
| Failed stock requests in the live repro | 390 | 1 (intentional abort) | 2 (intentional aborts) |
| Unhandled rejections / page errors (live repro) | 0 / 0 | 0 / 0 | 0 / 0 |
| Drag an element, 60 frames: long tasks | 2 (126 ms) | 0 | 0 |
| Type "flower" in Elements search: longest task | 108 ms | 104 ms | 111 ms |
| Switch rail panels ×6: longest task | 279 ms | 282 ms | 206 ms |
| Reload to interactive: JS heap | 24.8 MB | 24.8 MB | 11.8 MB |

Other audit results (no change needed):

- **No leaks:** after forced GC, live DOM returns to the same counts on every panel revisit
  (Elements 1,496 → 1,508 → 1,521 nodes across 3 visits; others are identical). Inactive panels
  unmount.
- **Autosave:** already debounced (600 ms) with `pagehide` / `beforeunload` flush. Drive autosave
  rides the same subscription.
- **Elements mount (production trace):** ~130 ms on the renderer main thread: ~80 ms React mount
  of the landing (~1,500 nodes), ~15 ms forced style/layout, ~10 ms paint. Below the 200 ms
  "sluggish" line. Deferring below-the-fold landing sections is left to the 6B `CatalogGrid`
  work, where it can keep CLS at 0.
- **Dev-only cost:** in `next dev` most of the drawer cost is React's development JSX/owner-stack
  bookkeeping (`jsxDEV` alone 112 ms self time when Elements mounts). Production is about 3× lighter.
- **Environment:** stale `next start -p 3101` and `next dev` processes from earlier sessions
  were still running and holding the dev lock. They were stopped. Leftover servers are a
  plausible contributor to the "localhost lag" report.

## 4. Verification

| Step | Result |
|------|--------|
| `npm run typecheck` | 0 errors |
| `npm run lint` | 0 errors |
| `npm test` | 387 / 387 (19 files; +14 in `tests/batch0.test.ts`) |
| `npm run build` | clean; production output 0 `GOCSPX-`, 0 `supabase` |
| `drawer-jitter.mjs` (3101) | 12 / 12 STABLE, CLS 0 |
| `smoke.mjs` run 1 (3101) | 464 / 464 |
| `smoke.mjs` run 2 (3101) | 464 / 464 |

New smoke checks: **J6b** (one batched icon-set request, 0 per-icon SVG requests), **J6c**
(a real-world 429 without CORS → "busy" with Retry, not "offline"; Retry recovers with exactly
one request), **J6d** (seven superseded queries against a slow service, then leaving mid-flight:
0 unhandled rejections, 0 errors), and an end-of-run `window.unhandledrejection` check. The
Iconify fixture now serves `/{prefix}.json` with a hostile body (`onload`, `<script>`) to keep
the sanitizer assertion meaningful.

## 5. Stock provider keys

No keys are required. Openverse (photos) and Iconify (icons) are keyless, CORS-enabled and work
live after this batch. Pexels / Unsplash / Pixabay are **not recommended yet**. Their keys must not
ship in the client bundle, so they would need a server route (a new backend surface). Unsplash also
requires hotlinking plus download-event pings. If Openverse's anonymous limits become a problem,
register an Openverse API application, which is free and gives higher limits. Its OAuth
client-credentials token would also need a small server route.
