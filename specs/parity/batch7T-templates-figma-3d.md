# Batch 7T: Templates Pro, Figma Community importer, Save as template, Elements › 3D

Status: delivered 2026-12-23 (B7T in `specs/ledger.json`). `schemaVersion` stays 1; no schema change.

## Figma importer (build-time CLI only)
- `node scripts/import-figma-templates.mjs [--dry-run] [--source <fileKey>] [--offline] [--cache <dir>]`; sources in `scripts/figma-sources.json`.
- Token: `FIGMA_ACCESS_TOKEN` read from env / `app/.env.local` by `scripts/figma/api.mjs` only. Never logged; errors redact `figd_`; never in client code, API routes or `.next`.
- Pacing (`FIGMA_PACE_MS`, 6.5 s), 429 backoff; a Retry-After > 10 min marks the source `pending` with its resume command instead of looping.
- Durable cache `app/.figma-cache/` (git-ignored): files at depth 2, node trees, image-fill and render URL maps (TTL 5 and 10 days). Re-runs cost only missing calls.
- Discovery: skips cover / thumbnail / guide / style-guide pages, flat screenshot slides, odd-size helper frames and team slides with photos; prefers components over instances; deck walker stops at slides.
- Converter `lib/figma/convert.ts` (pure, unit-tested) maps:
  - TEXT → text with mixed-run spans, case, spacing, alignment and slack;
  - RECTANGLE / ELLIPSE / LINE → shapes (solid / gradient / stroke / radius / rotation);
  - IMAGE fills → local images, or circle frames for ellipses;
  - vectors / booleans / masks / vector-only groups → one local PNG render;
  - the root fill → page background.
- Fonts map to the 1260-family catalogue: exact, variant stripped, or style-aware fallback.
- Assets: every Figma S3 URL is downloaded once and never hotlinked: template images ≤ 1600 px, thumbnails ≤ 400 px JPEG, 3D icons trimmed to 512 px palette PNG, under `public/templates/assets/<fileKey>/` and `public/3d/assets/<pack>/`.
- Outputs: `public/templates/templates-v1.json` + `packs/<id>.json` (PageSchema-validated), and `public/3d/3d-v1.json`.

| Source | Kind | Found | Selected | Imported | Status |
|---|---|---|---|---|---|
| Business 3D Icon Pack | elements_3d | 20 | 20 | 20 (0.82 MB) | ok |
| Wedding Invitation Kit | templates_single | 18 | 18 | 0 | pending: Figma quota |
| Instagram Posts Bundle | templates_single | 51 | 30 | 0 | pending: Figma quota |
| Funded Pitch Decks | templates_deck | 1453 slides | 4 editable decks | 0 | pending: Figma quota (1444 flat screenshots skipped) |

The token is on the Figma Starter plan. Its Tier-1 `/v1/images` render quota answered 429 with Retry-After of about 4.6 days (until 2026-12-28). Planning is cached, so the resume needs about 5 render calls.

## Templates panel
- Search, chips (All · Events & Wedding · Social Media · Presentations · Business · Brand / Saved), shelf carousels with Previous / Next / See all.
- See all opens a 2-column incremental grid with a sticky "Back to Templates" header (CLS 0, fixed 118 px thumbnails).
- Cards: thumbnail, title, size or page badge, hover "Use template" (opacity only).
- Decks: Apply all N pages / Add all / Apply page N (Shift: replace), each one undo step.
- Built-ins fold into the shelves (Events + Invitations → Events & Wedding; Posters / Flyers / Resumes → Business).
- Lazy loading: the index loads on first panel open; packs on first use. Both are zod-validated with a src allowlist and DOMPurify sanitizing. Nothing is in startup chunks.

## Save as template
- Entry points: File › Save as template…, Projects › design "…" › Save as template…, and Brand / Saved › Save current design.
- Dialog: Template title, Category, Mark as Brand Template.
- What it stores: a 240 px JPEG preview, plus a deep copy of the whole document.
- Signed out: kept in localStorage `easel:templates:v1` (max 60 templates / 3 MB, quota errors shown as a toast with no data loss).
- Signed in: kept in Drive `Easel Designs/.easel/templates/<title>.easel-template.json`. The folder is created only on first save; local-only templates upload when you sign in.
- Brand / Saved lists Brand templates first, newest next, with a Brand badge, search and delete. Use template always inserts a fresh copy (new ids).

## Elements › 3D
- Graphics › See all 3D now shows the Business 3D Icon Pack (the placeholder is gone): pack shelf, See all, chips, "…" Star / Unstar / See more like this, search hits on the landing.
- Click or drag inserts a same-origin PNG image as one undo step. The 3×3 landing is unchanged.
- `isImageSrcAllowed` accepts only `/templates/assets/**` and `/3d/assets/**` png/jpg/webp, with no `..`.

## Verification (sequential)
- `npm run typecheck`, `npm run lint`: 0 errors. `npm test`: 476/476 (+18 in `tests/batch7T-templates-figma.test.ts`). The 6A registry now expects 3D `ready`.
- `npm run build`:
  - 0 `figd_` / `FIGMA_ACCESS_TOKEN` / `GOCSPX-` / `PIXABAY_API_KEY` / Supabase hits in `.next/static`.
  - 0 Figma S3 URLs in public assets.
  - Startup JS 564.8 KB raw / 174.1 KB gz.
- Port 3101 was held by a foreign `next start -p 3101` (PID 19896, 2026-12-22) serving a stale build. It was left running; verification ran on 3102.
  - Drawer-jitter: 191/191 STABLE, CLS 0 (+21 7T steps).
  - Smoke: 507/507, 0 console errors (+13 7T checks: X1 to X8, C7 updated for the new chips).
