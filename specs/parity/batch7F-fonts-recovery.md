# Batch 7F: font catalogue forensic recovery and regression lock

Status: 2026-12-23. Typography pipeline only; `schemaVersion` stays 1; no schema change.

## What was proven (no data loss)
- `app/public/fonts/google-fonts-v1.json` is tracked, not ignored, unchanged since `af7598e` (4E-3), 1,217 rows, served with HTTP 200 at the exact `FONT_MANIFEST_URL` (`lib/fonts.ts:167`). `npm run build` never touches it.
- The real catalogue is **1,218 fonts**: 46 built-ins plus 1,172 Google-only families. Of the 1,217 manifest rows, 45 are built-ins and count once. This matches the 4E-3 smoke ("1,218 fonts"); "1,260" was a double count (44 + 1,217).
- `loadFontManifest` already reset its promise on failure. StrictMode double effects share one fetch.

## Root causes of "the fonts disappeared"
1. **Stale server on :3101.** `next start -p 3101` (PID 19896, started 2026-12-22 19:26, not started by this session) keeps its startup build in memory, while later `npm run build` runs rewrote `.next`. After the 7T build it served fonts by chance. After this build its HTML references `/_next/static/chunks/2nbufn_zpfgfo.js` → **HTTP 500**, and the editor never starts. Fix: restart it after every build (left to the user; not this session's process).
2. **`FontPanel.tsx:580`.** The Font drawer stays open when the selection is cleared (`store/editor.ts:535`), but its whole catalogue was replaced by "Select a text element to change its font."
3. **`BrandPanel.tsx:99`.** The Brand Kit font pickers listed only the 46 built-ins (`FONT_CATALOGUE`).
4. **Silent failure caches.**
   - `FontPanel.tsx:481-492`: a failed manifest fetch showed built-ins only until the drawer was reopened, with no Retry.
   - `lib/fonts.ts` `ensureFontCss`: a failed stylesheet was cached forever.
   - `lib/render.ts` `embeddedFontCss`: a failed font-CSS fetch was cached as `""`, so later exports silently used a system font.

## Fixes
- Font drawer with nothing selected: full search / categories / list. A click adds a text box in that font (one undo step).
- Manifest failure shows "Couldn't load the Google Fonts list" with **Retry**, and retries automatically on the `online` event.
- Brand Kit pickers list Uploaded, Built-in (46) and Google Fonts (1,172), loaded lazily when Brand opens. An unknown saved value is kept.
- `ensureFontCss` removes a failed `<link>` and retries after a 15 s back-off, or at once on `online`. It never retries on every call: that flooded the network (`ERR_INSUFFICIENT_RESOURCES`) and was caught in 7E verification. `embeddedFontCss` evicts failed CSS so the next export retries.

## Regression lock
- `tests/batch7F-fonts-recovery.test.ts` (9) covers:
  - manifest on disk at the fetched URL, ≥ 1,200 rows, git-tracked, not ignored;
  - ≥ 1,200 total fonts across 5 categories;
  - search for Playfair / Poppins / Montserrat / Pacifico / Zilla Slab;
  - fetch failure → retry, and one shared fetch for concurrent loads;
  - failed stylesheet retried;
  - Google Font applied in one undo step under schemaVersion 1;
  - export retries after a CSS failure.
- Both cache tests fail against the pre-fix code.
- Smoke 7F-1 to 7F-4: drawer lists 1,218 (manifest 200, the categories add up); apply Zilla Slab (Google-only) with the face loaded, one undo step; nothing-selected browse and add; Brand picker ≥ 1,200.
- Drawer-jitter: Font drawer open, category, typed search, scroll, deselect (browse), switch to Text; all CLS 0.

## Verification
- typecheck / lint 0 errors.
- `npm test` 500/500 (with 7E).
- build: startup JS 564.8 KB raw / 174.1 KB gz (unchanged); the manifest is not in startup chunks; 0 secrets or Supabase.
- Verification ran on :3102 (:3101 held by the stale server above). Drawer-jitter: 199/199 STABLE. Smoke: 514/514 (with 7E), 0 console errors.
