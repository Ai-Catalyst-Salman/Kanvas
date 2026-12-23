# Batch 6P — Studio-grade media: Pixabay proxy, Iconify designer sets, lazy BG Remover

Status: done (2026-12-22). Milestone `B6P`, obligation `elements.media_studio`.

## Server (key never leaves the server)
- `GET /api/stock/pixabay` (`app/app/api/stock/pixabay/route.ts` → `lib/server/pixabay.ts`): reads `PIXABAY_API_KEY`
  from `process.env` only. Unset → `200 { configured: false, hits: [], totalHits: 0 }`. `?probe=1` answers locally.
- Allowlisted params: `q` ≤ 100, `image_type`, `orientation`, `category`, `colors` (≤ 4 Pixabay names),
  `editors_choice`, `order`, `page` 1–25, `per_page` 3–60 (24). `safesearch=true` always.
- 24 h TTL LRU (500 keys) + `Cache-Control: public, max-age=86400, s-maxage=86400`; 429 → `{ error: "rate_limited",
  retryAfter }`; errors and 429s never cached; fetch errors are never echoed (no URL, so no key, in any response).
- Minimal DTO: id, pageURL, type, tags, previewURL, webformatURL, largeImageURL, width, height, user, userProfileURL.
- `GET /api/stock/proxy?url=`: https `pixabay.com` / `cdn.pixabay.com` only (no credentials, no custom port);
  redirects followed manually and re-validated; image MIME (png / jpeg / webp / gif / avif, no SVG); ≤ 15 MB by
  header and while streaming; `nosniff`, same-origin CORP, 24 h cache.

## Graphics (`components/editor/panels/elements/StudioShelves.tsx`)
- Leads with 9 Pixabay shelves (transparent `illustration`: Trending, Watercolor & Floral, Wedding & Luxury Events,
  Abstract & Brushstrokes, Stickers & Badges, Business & Marketing; transparent `vector`: Ornaments & Frames,
  Doodles & Hand-drawn, Icons & Badges), then 3 Iconify shelves: 3D Glossy (`fluent-emoji`, `noto`),
  Full-Colour Stickers (`streamline-color`, `fluent-emoji-flat`, `flat-color-icons`, `twemoji`, `openmoji`),
  Modern Duotone & Brand (`solar`, `ph`, `logos`). Every name was checked against the live icon sets.
- Shelves load when they come near the viewport; fixed 76 px rows (skeleton → tiles → "Preview unavailable" +
  Retry in the same box), Previous / Next, "See all" (24-at-a-time grid, Load more), "Powered by Pixabay".
- The 330 Batch 6B SVGs, the 13 carousels, stickers and icons sit unchanged under "Basic Vectors (Offline)".
- Search adds Pixabay illustrations (colour filter → Pixabay `colors`, orientation) and the Iconify designer sets
  (`prefixes=`), next to the 6B results and the generic Iconify results.
- Iconify inserts: sanitized SVG, palette kept (`recolor: false`, 5-slot recolouring, Flip, Copy style); single-colour
  sets get a concrete hex so they recolour the same way. Pixabay inserts: proxy → PNG data URL (alpha kept),
  credit stored, one undo step. Drag uses the tile snapshot (same-origin, never tainted).

## Photos
- Pixabay configured: 7 carousels (Trending, Backgrounds, Events & Celebrations, Nature, Business, Textures,
  Minimal) with See all; search / topic chips / Editor's choice / Elements orientation + colour filters switch to
  the Pixabay grid with Load more. Pixabay error or offline → Openverse + curated below the status row.
  Unconfigured → the Batch 4D Openverse + curated panel, unchanged.
- Click fills the selected frame / grid slot or adds an image (embedded JPEG via the proxy, one step).

## BG Remover (`lib/bgRemover.ts`, `components/editor/BgRemoverButton.tsx`)
- Toolbar button on a selected image. On click: `import("@/lib/bgRemover")`, then `import("@imgly/background-removal")`
  (model + WASM from IMG.LY's CDN on first use; the image never leaves the device). 0 bytes before the click.
- Inline "Loading AI model…" → "Removing background…" (painted before the inference) with Cancel. Leaving the image
  cancels. Pixabay URLs go through the proxy.
- Result: PNG data URL in `src`, previous source in `originalSrc`, `bgRemoved: true`, one undo step; a stale result
  (image changed meanwhile) is dropped. "Restore original" is one undo step. Replace clears both fields.
- Schema: `originalSrc?`, `bgRemoved?` on `ImageElement` (`schemaVersion` stays 1).
- Tests: `setBgRemoverImpl()`; smoke sets `window.__EASEL_BG_REMOVER__ = "mock"` (corner-colour key-out stand-in).

## Verification (port 3102: 3101 was held by a server started outside this session)
- typecheck / lint 0 errors · tests 458/458 (+20) · build: 0 key / `GOCSPX-` / `PIXABAY_API_KEY` in `.next/static`.
- Startup chunks 564.7 KB raw (unchanged) / 174.1 KB gz; imgly / ONNX only in lazy chunks.
- drawer-jitter 170/170 stable, CLS 0 · smoke 494/494, 0 console errors, 0 unhandled rejections.
- Real library run (production build, once): cutout with transparent corners in ~30 s incl. model download.
- Elements open median 9–11 ms; Graphics drill-down ~40–46 ms (12 extra shelves).

## Not done / caveats
- `@imgly/background-removal` is AGPL-3.0; inference runs on the main thread without WebGPU (short pause).
- No right-click BG Remover entry; drag from a Pixabay tile embeds the 340 px tile, click embeds the large image.
