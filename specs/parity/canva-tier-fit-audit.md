# Easel vs Canva: tier-fit audit (read-only)

Audited 2026-12-23 against the working tree of `D:\rea-test\app` (branch `batch3-images-templates`, uncommitted 6B + 6P work included). Sources: `specs/ledger.json`, `specs/parity/*.md`, `app/lib`, `app/components/editor`, `app/components/home`, `app/app/api`. No source file was changed; `.env.local` was not read.

## Method
- Grades: **FULL** = in the UI, end to end, covered by unit tests or the smoke run. **PARTIAL** = exists in a limited form. **STUB** = placeholder card only. **MISSING** = no code.
- Weights: FULL 1.0, PARTIAL 0.5, STUB/MISSING 0. A tier's score covers every feature available at that tier or below (Pro includes Free and Pro Lite features).
- Canva tier assignments follow the brief's matrix and Canva's public plan pages as I know them. Pro Lite is the least certain: I placed single-image BG Remover, single Magic Resize, one Brand Kit, font upload and transparent / compressed export there. Re-check against Canva's current pricing page before quoting the numbers externally.
- "Verified" for Drive features means against the in-memory Drive / GIS fake (`scripts/fake-drive.mjs`); the ledger records that real Google endpoints were not exercised.

## Verdict
**Easel fits below Canva Free overall (44.0% of Free), but already delivers 80.0% of the Pro Lite-specific features. Cumulative: 47.9% of Pro Lite, 33.3% of Pro, 30.8% of Business.** The design editor core (canvas, shapes, graphics, text/fonts, photo editing, presentations, exports, Drive storage, brand kits) is strong; whole surfaces Canva ships in Free (video, audio, docs, whiteboards, websites, real-time collaboration, AI writing) are absent, which pulls the Free score down.

| Tier (cumulative) | Features | FULL | PARTIAL | STUB | MISSING | % Match | Tier-only features | Tier-only % |
|---|---|---|---|---|---|---|---|---|
| Free | 42 | 13 | 11 | 5 | 13 | **44.0%** | 42 | 44.0% |
| Pro Lite | 47 | 16 | 13 | 5 | 13 | **47.9%** | 5 | 80.0% |
| Pro | 75 | 17 | 16 | 5 | 37 | **33.3%** | 28 | 8.9% |
| Business | 86 | 17 | 19 | 5 | 45 | **30.8%** | 11 | 13.6% |

## Where Easel already beats Canva Free (at no cost to the user)
- **Background Remover**: on-device, unlimited, no upload (`lib/bgRemover.ts`, `components/editor/BgRemoverButton.tsx`). Canva: Pro Lite/Pro.
- **Resize to any preset or custom size with content scaling** (`lib/resize.ts`, `components/editor/ResizePopover.tsx`). Canva Magic Resize: paid. (In place only; no copy.)
- **Unlimited Brand Kits** with colours, fonts and logos, synced to Drive (`lib/brand.ts`, `store/brand.ts`, `components/editor/panels/BrandPanel.tsx`). Canva: paid.
- **SVG export, transparent PNG, 1×/2×/3× scale, JPG quality, compressed / high-quality PDF** (`lib/svgExport.ts`, `lib/export.ts`). Canva: Pro for SVG / transparency / compression.
- **Custom font upload** embedded in exports (`lib/customFonts.ts`, `lib/fontEmbed.ts`). Canva: paid.
- **Storage is the user's own Google Drive** (15 GB free Google quota) with folders, trash, copies (`lib/drive/*`, `components/editor/panels/ProjectsPanel.tsx`). Canva Free: 5 GB.
- **Studio stock with no paywall**: Pixabay photos / illustrations / vectors via a cached server proxy, Iconify 3D and full-colour sets, 330 original multi-colour SVGs with 5-slot recolouring (`lib/pixabay.ts`, `app/app/api/stock/*`, `lib/graphicsLibrary.ts`).
- **Editable PPTX, GIF, JSON backup/import, presenter view, timer, notes, find & replace** (`lib/exportFormats.ts`, `lib/gifExport.ts`, `lib/io.ts`, `PresenterView.tsx`, `lib/findReplace.ts`).

## Full feature comparison matrix

### 1. Content & Assets

| Feature | Canva Tier | Easel Status | Codebase Evidence | Gap |
|---|---|---|---|---|
| Free stock photos & graphics | Free | **FULL** | `lib/pixabay.ts`, `app/api/stock/pixabay/route.ts`, `lib/stock.ts` (Openverse + curated), `lib/graphicsLibrary.ts` + `public/graphics/` (330 SVGs), `lib/shapeLibrary.ts`; smoke P1–P7, J1–J5, N2, B1–B7 | None at Free level |
| Premium stock library (100M+ photos, graphics, video, audio) | Pro | **PARTIAL** | Pixabay photos/illustrations/vectors + Iconify designer sets (`components/editor/panels/elements/StudioShelves.tsx`) | Pixabay-scale photos/graphics only; no video or audio stock; no premium/exclusive collection |
| Free fonts | Free | **FULL** | `lib/fonts.ts`, `public/` font manifest (1,218+ Google Fonts, `scripts/build-font-manifest.mjs`), `components/editor/panels/FontPanel.tsx`; smoke P10–P11 | Latin-only manifest, no mood/script filters |
| Premium fonts + upload custom fonts | Pro Lite | **PARTIAL** | `lib/customFonts.ts`, `lib/fontEmbed.ts` (upload with licence tick, embedded in SVG export); smoke P8 | No premium font catalogue; one weight per uploaded file; uploaded-font library not synced across designs |
| Stock videos | Free | **STUB** | `lib/elements.ts` category `videos` with `status: "planned"` (Coming in Batch 6F card in `elements/DrillDown.tsx`) | No video element, player or stock source |
| Stock audio / music | Free | **STUB** | `lib/elements.ts` category `audio` `status: "planned"` | No audio element or timeline |
| Templates library | Free | **PARTIAL** | `lib/templates.ts` (10 original starter templates, 7 categories), `components/editor/panels/TemplatesPanel.tsx` | 10 templates vs Canva's millions; no template search backend |
| Customisable templates | Free | **FULL** | `lib/templates.ts` builds editable pages (frames, text, shapes); applied via `TemplatesPanel.tsx` | None |
| Premium templates | Pro | **MISSING** | No premium template set in `lib/templates.ts` | Needs a large curated template catalogue |
| Brand templates | Pro | **MISSING** | No template mode in `lib/brand.ts` / `store/brand.ts` | Mark a design as a brand template, list it in Templates per kit |
| Save designs as templates | Pro | **MISSING** | `components/editor/panels/ProjectsPanel.tsx` has Make a copy only; no 'save as template' | Template flag + 'Use template' (copy-on-open) in Projects/Drive |
| Sound effects | Pro | **MISSING** | No audio code anywhere in `lib/` or `components/` | Needs audio element + library |

### 2. Design & Export Core

| Feature | Canva Tier | Easel Status | Codebase Evidence | Gap |
|---|---|---|---|---|
| Custom dimensions | Free | **FULL** | `components/editor/ResizePopover.tsx` (presets + Custom size), `lib/resize.ts`; smoke E-section | None |
| Bulk design creation (CSV → many designs) | Pro | **MISSING** | No bulk/data-merge code; CSV parsing exists only for charts (`components/editor/panels/ChartPanel.tsx`) | Data-merge: bind text/image fields to CSV columns, generate pages/designs |
| Export PDF / JPG / PNG | Free | **FULL** | `lib/export.ts` (`exportDesign`), `lib/exportFormats.ts` (`buildPdf`, `buildZip`), `components/editor/SharePopover.tsx`; smoke D2–D3, 4F quality checks | PDF pages are raster images (text not selectable) |
| Export PPTX (editable) | Free | **FULL** | `lib/exportFormats.ts` (`buildPptx`, `pptxPlan`, `pptxTableRows`) via pptxgenjs; smoke Batch 4 section | Fonts not embedded; library shapes/graphics placed as pictures; no animations in PPTX |
| Export GIF / MP4 video | Free | **PARTIAL** | `lib/gifExport.ts`, `lib/export.ts` (`renderGif`); smoke L-section | GIF only (entrance animations); no MP4 (`export.video` todo in ledger) |
| Export SVG | Pro | **FULL** | `lib/svgExport.ts`, `lib/export.ts` (format `svg`); smoke L1, B7, P11 | Some effects embedded as PNG per element |
| Transparent PNG, compression & quality controls | Pro Lite | **FULL** | `lib/export.ts` (`transparent`, `scale` 1×/2×/3×, `quality`, `PDF_PRESETS`), `lib/imageQuality.ts`; smoke D3, P10 | Smaller-file PNG is not indexed PNG-8 |
| Print-ready / CMYK PDF (bleed, crop marks) | Pro | **MISSING** | `lib/exportFormats.ts` `buildPdf` embeds RGB JPG/PNG page images only; bleed is a view-only overlay (`lib/presenter.ts` `BLEED_PX`, `components/editor/CanvasOverlays.tsx`) | Vector PDF, CMYK conversion, bleed + crop marks in output |
| Multiple presentation modes | Free | **PARTIAL** | `components/editor/TopBar.tsx` (Present modes menu), `PresentMode.tsx`, `PresenterView.tsx`, `SlidePlayer.tsx`, `TimerWidget.tsx` | Presenter view is in-window (no pop-out); no Present & record |
| Social sharing / publish to social | Free | **MISSING** | No share-to-network code (only `mailto:`/`tel:` element links in `lib/contextMenu.ts`) | Web Share API + per-network share intents, scheduling |
| Custom short link | Pro | **MISSING** | `SharePopover.tsx` copies Drive `/view/<fileId>` links only | Short-link service or custom domain |
| Offline / browser offline support | Free | **PARTIAL** | localStorage autosave (`easel:document:v1`, `store/editor.ts`), offline curated stock + Basic Vectors (`lib/stock.ts`, `StudioShelves.tsx`), offline-aware status (`lib/drive/client.ts`) | No service worker / PWA install, no offline asset cache |

### 3. AI & Magic Tools

| Feature | Canva Tier | Easel Status | Codebase Evidence | Gap |
|---|---|---|---|---|
| Photo Background Remover (single) | Pro Lite | **FULL** | `lib/bgRemover.ts` (lazy `@imgly/background-removal`), `components/editor/BgRemoverButton.tsx`; tests `batch6P-media-bgremover.test.ts`, smoke P8–P10, real-library run in 6P | Main-thread inference without WebGPU; AGPL-3.0 licence |
| Photo Background Remover at scale (batch) | Pro | **MISSING** | `BgRemoverButton.tsx` handles one selected image | Multi-image queue (Uploads + canvas selection) in a Worker |
| Video Background Remover | Pro | **MISSING** | No video element | Needs video pipeline first |
| Photo Background Generator | Pro | **MISSING** | — | Generative image backend |
| Magic Resize (single) | Pro Lite | **PARTIAL** | `lib/resize.ts` (`resizeDocument`, `scaleElement`), `ResizePopover.tsx` (presets, custom, scale content) | Resizes in place only: 'Copy & resize' deferred (ledger B4A not_done); no smart re-layout |
| Magic Resize at scale (many formats at once) | Pro | **MISSING** | — | Multi-select presets → one new design per size |
| Magic Write / SEO | Free | **MISSING** | `panel.ai` status `todo` in `specs/ledger.json` | LLM text generation |
| Magic Edit / Eraser / Expand / Grab / Morph | Pro | **MISSING** | Ledger B4F not_done: 'No AI image tools' | Inpainting / segmentation models |
| Magic Animate | Pro | **MISSING** | Manual animations only (`lib/animation.ts`, `components/editor/panels/AnimatePanel.tsx`) | Auto-assign animations per element role |
| Magic Charts (data → chart) | Free | **PARTIAL** | `lib/chart.ts`, `components/editor/panels/ChartPanel.tsx` (Import data, paste CSV/TSV), `ChartLibrary.tsx` | No automatic chart suggestion from data |
| Magic Layers | Pro | **MISSING** | — | Flattened image → editable layers |
| Magic Formulas | Free | **MISSING** | `lib/table.ts` has no formula engine | Sheets + formula engine |
| Translate | Pro | **MISSING** | No translation code | Translate text elements per page |
| Style Match | Pro | **PARTIAL** | `lib/copyStyle.ts` (Copy style), Apply colours to page (`lib/contextMenu.ts` `applyColours`) | Manual, not AI-driven across a design |
| Image to Video | Pro | **MISSING** | — | Generative video |
| Music & SFX Generator | Pro | **MISSING** | — | Generative audio |
| Form Generator | Free | **STUB** | `lib/elements.ts` category `forms` `status: "planned"` | Forms element + generator |
| Conversational AI design / Chat / Connectors | Free | **MISSING** | `panel.ai` todo in `specs/ledger.json` | Assistant producing document patches |
| AI Voice | Pro | **MISSING** | — | TTS |
| Beat Sync | Pro | **MISSING** | — | Audio/video timeline |
| Enhance Voice | Pro | **MISSING** | — | Audio pipeline |
| On-device AI tools | Pro | **PARTIAL** | `lib/bgRemover.ts` (on-device ONNX/WASM, image never uploaded) | Only background removal runs on-device |

### 4. Formats & Surfaces

| Feature | Canva Tier | Easel Status | Codebase Evidence | Gap |
|---|---|---|---|---|
| Social media designs | Free | **FULL** | `lib/resize.ts` `RESIZE_PRESETS` (Instagram Post/Story, Facebook cover), Social templates in `lib/templates.ts` | Few size presets |
| Print designs | Free | **PARTIAL** | A4/Poster presets (`lib/resize.ts`), High-quality PDF preset (`lib/export.ts`), bleed overlay (`CanvasOverlays.tsx`) | No CMYK/bleed in output, no print ordering |
| Presentations | Free | **FULL** | `PresentMode.tsx`, `PresenterView.tsx`, `lib/animation.ts`, `TransitionsPanel.tsx`, `NotesPanel.tsx`, PPTX export | No recording |
| Photo Editor | Free | **FULL** | `components/editor/ImageToolbar.tsx`, `panels/ImagePanels.tsx`, `lib/crop.ts`, `lib/imageFilters.ts`, `lib/duotone.ts`, BG Remover; smoke C2–C4, 4F | No Magic Edit tools |
| Video | Free | **STUB** | Videos category planned (`lib/elements.ts`) | Video element, timeline, MP4 export |
| Websites | Free | **MISSING** | — | Publish design as responsive site |
| Whiteboards | Free | **MISSING** | Draw tool exists (`lib/draw.ts`, `DrawLayer.tsx`) but no infinite board | Infinite canvas + sticky notes |
| Docs | Free | **MISSING** | — | Flowing document editor |
| Sheets | Free | **STUB** | `lib/elements.ts` category `sheets` planned; tables exist (`lib/table.ts`) | Spreadsheet surface + formulas |
| Multi-design (mixed formats in one file) | Pro | **MISSING** | One page size per document (`lib/schema.ts` `size`) | Per-page sizes |
| Email | Free | **MISSING** | — | Email-safe HTML export |
| Courses | Free | **MISSING** | — | — |
| Recordings | Free | **MISSING** | No MediaRecorder use | Present & record |
| Mockups | Free | **PARTIAL** | Laptop/phone/polaroid frames (`lib/frames.ts`); Mockups category planned (`lib/elements.ts`) | Product mockup catalogue |
| Photo & Video Animations | Free | **PARTIAL** | Element/page animations on images (`lib/animation.ts`), GIF export | No video animations |

### 5. Collaboration & Brand

| Feature | Canva Tier | Easel Status | Codebase Evidence | Gap |
|---|---|---|---|---|
| Real-time collaboration | Free | **MISSING** | `collab.realtime` todo; ledger B5: last writer wins per file | CRDT sync + presence |
| Comments | Free | **PARTIAL** | `lib/comments.ts`, `components/editor/CommentCard.tsx` (threads, replies, resolve); stored in the design | Single author ('You'), no @mentions or notifications |
| Assign tasks | Free | **MISSING** | — | Assignee on comment threads |
| Link sharing (view / edit) | Free | **FULL** | `components/editor/SharePopover.tsx` (people + Can view/Can edit, Anyone with the link), `lib/drive/client.ts`, `app/view/[fileId]`; smoke Batch 5 (fake Drive) | Verified only against the in-memory Drive fake; no comment role |
| Anonymous / team-only links | Business | **PARTIAL** | 'Anyone with the link can view' in `SharePopover.tsx` | No team-restricted links |
| Brand Kits (1 / 3 / 5 / 100) | Pro Lite | **FULL** | `lib/brand.ts` (kits array, no cap), `store/brand.ts` `createKit`, `panels/BrandPanel.tsx` (colours, fonts, logos), Drive sync `lib/drive/sync.ts` | No per-kit templates or controls |
| Brand Controls | Business | **MISSING** | — | Lock designs to kit colours/fonts |
| Linking folders & Brand Kits | Business | **MISSING** | — | — |
| Element locking | Free | **FULL** | `components/editor/ContextToolbar.tsx` Lock/Unlock, `lib/contextMenu.ts` `lock` | None |
| Replace logos / imagery | Business | **PARTIAL** | Per-element Replace (`components/editor/imageActions.ts` `replaceImage`, `pickAndReplace`) | No replace-across-designs |
| Approvals | Business | **MISSING** | — | Review workflow |
| Org-wide Brand Kits / Templates | Business | **MISSING** | Kits are per user (`lib/brand.ts`) | Org scope |
| Components (reusable synced elements) | Business | **MISSING** | — | Linked symbols |

### 6. Team, Storage, Security & Platform

| Feature | Canva Tier | Easel Status | Codebase Evidence | Gap |
|---|---|---|---|---|
| Folders | Free | **FULL** | `components/editor/panels/ProjectsPanel.tsx` (New folder, Move to folder, breadcrumbs, Trash), `lib/drive/repo.ts`; smoke Batch 5 (fake Drive) | Real Google endpoints not exercised |
| Media / smart tagging | Pro | **MISSING** | Tags exist only on built-in catalogue items (`lib/elements.ts`) | User media tagging/search |
| Cloud storage | Free | **FULL** | User's own Google Drive (`lib/drive/*`, `drive.file` scope) | Quota is the user's Drive; real endpoints not exercised |
| Invite team / roles / ownership transfer | Business | **PARTIAL** | Per-file Drive permissions (reader/writer) in `SharePopover.tsx` | No teams, no ownership transfer |
| Apps Marketplace / SDK / REST API | Free | **MISSING** | `panel.apps` todo; only routes are `app/api/stock/*` | Plugin iframe + postMessage API |
| Data import | Free | **PARTIAL** | Chart CSV/TSV import (`ChartPanel.tsx`), JSON design import (`lib/io.ts`, Share › Import JSON) | No data import into tables / bulk create |
| MFA | Free | **PARTIAL** | Sign-in is Google Identity (`lib/drive/auth.ts`); MFA is whatever the Google account enforces | No Easel-side MFA |
| SSO / SCIM | Business | **MISSING** | — | SAML/OIDC + provisioning |
| Audit logs | Business | **MISSING** | — | — |
| Insights / Analytics | Pro | **MISSING** | No view counts or telemetry (`ops.telemetry` todo) | Per-design view stats |
| Social Content Planner | Pro | **MISSING** | — | Scheduler + network APIs |
| Canva Grow ad tools | Business | **MISSING** | — | — |

## Top 8 high-ROI gaps to reach Canva Pro parity

| Priority | Feature | Effort (batches) | Best zero / low-cost technical strategy |
|---|---|---|---|
| 1 | Templates at scale + Save as template + Brand templates | 2 | Store templates as schema-validated JSON in `public/templates/` (lazy manifest like the graphics packs) plus a `template` flag on Drive files; 'Use template' = copy-on-open via `lib/drive/repo.ts`; author originals using Pixabay photos through the existing proxy. |
| 2 | Video + audio elements, stock video/music, MP4 export | 3 | `<video>`/`<audio>` elements in the schema; Pixabay's free Video API through the same proxy pattern; MP4 via WebCodecs + an MIT muxer (`mp4-muxer`) reusing the GIF frame renderer; this also unlocks Photo/Video animations and Recordings. |
| 3 | Print-ready PDF (vector text, bleed, crop marks, CMYK) | 2 | Draw text / shapes as vectors with pdf-lib and embedded fonts (fonts already embedded for SVG in `lib/fontEmbed.ts`); add bleed + TrimBox / crop marks; CMYK by converting embedded rasters with an ICC transform (e.g. a WASM colour-management build); flag spot-colour limits. |
| 4 | Magic Resize: Copy & resize + many sizes at once | 1 | Build on `resizeDocument` in `lib/resize.ts`: multi-select presets in `ResizePopover.tsx`, create one Drive copy per size; add simple anchoring rules (centre / edge-pinned) instead of uniform scaling. |
| 5 | Real-time collaboration (presence, co-editing, @mentions) | 3 | Yjs document mirroring the Zustand store; `y-webrtc` for zero-server rooms or a self-hosted Hocuspocus; keep Drive as the persisted copy; comments gain authors from the Google profile. |
| 6 | Bulk create (CSV data merge) | 1 | Reuse the CSV parser from `ChartPanel.tsx`; bind text and image placeholders to columns; generate one page (or one Drive design) per row; one undo step per run. |
| 7 | AI writing + Translate (Magic Write, Translate) | 1–2 | A server route like `app/api/stock/*` holding an LLM key (never client-side), streaming patches into text elements; translation per page through the same route; rate-limit and cache like the Pixabay route. |
| 8 | BG Remover at scale + off-main-thread + Magic Eraser | 1–2 | Move `lib/bgRemover.ts` inference into a Web Worker (removes the UI pause), add a queue over the selection / Uploads; Magic Eraser with an on-device inpainting ONNX model. Resolve the AGPL-3.0 licence of `@imgly/background-removal` first (or swap to an MIT/Apache model). |

Also cheap and useful but outside Pro parity: a service worker for real offline use (Free), Web Share API for social sharing (Free), a Google Picker so shared designs open for collaborators (ledger B5 not_done).

## Ledger notes
- `specs/ledger.json` still lists some obligations as todo / in_progress that later batches built (e.g. `collab.comments` todo while `lib/comments.ts` + `CommentCard.tsx` exist; `canvas.context_menu` todo while `lib/contextMenu.ts` + `ContextMenu.tsx` exist; `pages.grid_view` todo while `GridView.tsx` exists). Grades here follow the code, not those statuses.

## Read-only confirmation
Only this file was written. No source, test, config or `.env.local` file was read for secrets or modified.
