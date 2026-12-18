# Batch 4D parity spec: find & replace, stock media search, presenter view, SVG / GIF export

This is a clean-room specification written 2026-12-14. The Canva tab was found through REA on loopback CDP port 9222 (target list evidence `ev_168a86bc5ef4999c5d716f987cf5e4c54decbbc7fd1c7785343edcd339da72ff`, the same `/design/…/edit` target as Batch 4C). The single interaction capture we attempted (open the design and press Ctrl+F) failed inside the capture tool with `execution_failure` / `cleanup_incomplete`. The C: drive was almost full at the time. We did not retry, because the rules allow REA only when it is needed to verify UI state, and every contract below is verified against Easel's own build by the browser smoke suite (`app/scripts/smoke.mjs`, sections I–L). No screenshots, accessibility dumps, cookies, tokens or bundles were read or kept.

## Evidence

| State | What | Evidence |
|---|---|---|
| Targets | CDP target list (Canva editor tab present) | `ev_168a86bc5ef4999c5d716f987cf5e4c54decbbc7fd1c7785343edcd339da72ff` |
| Easel I1–I8 | Find & replace bar | smoke checks I1–I8 (23 checks) |
| Easel J1–J6 | Stock photos and icons | smoke checks J1–J6 (10 checks) |
| Easel K1–K6 | Presenter view | smoke checks K1–K6 (10 checks) |
| Easel L1–L3 | SVG and GIF export | smoke checks L1–L3 (12 checks) |

**Not captured from Canva (designed from scratch):**
- Canva's Find & Replace UI: placement, wording, options.
- Canva's stock media providers, licensing UI and search ranking. Easel uses Openverse (CC-licensed photos) and Iconify (open icon sets) together with its own procedurally drawn curated set.
- Canva's presenter window layout and its pop-out window behaviour.
- Canva's SVG and GIF export dialogs (SVG is a Pro feature in Canva) and their sizing rules.

## 1. Find & replace

### Control inventory

| Control | Role / name | Notes |
|---|---|---|
| Card | `dialog` "Find and replace" (non-modal) | `absolute right-4 top-14 z-40`, width **372 px**, pinned to the top right of the canvas area; it does not cover the left rail or the page strip |
| Find field | `textbox` "Find" | autofocused and selected on open |
| Match counter | element labelled "Match count" | `i of n`, or `No results` (search stops at 2000 matches) |
| Previous / next | `button` "Previous match" / "Next match" | |
| Toggle replace | `button` "Show replace" / "Hide replace" | |
| Close | `button` "Close find and replace" | |
| Replace field | `textbox` "Replace with" | only in replace mode |
| Replace | `button` "Replace" | replaces the current match |
| Replace all | `button` "Replace all" | |
| Options | toggle buttons (`aria-pressed`) "Match case", "Whole words", "Include notes" | |
| Scope | `radiogroup` "Search in": `radio` "This page" / "All pages" | default All pages |
| Current match | context line (before **match** after) | shows the page number and the kind of target (text, table cell, notes) |
| Status | `role=status` | "Replaced N matches · K in locked elements skipped. Undo with Ctrl+Z." / "That element is locked. Unlock it to replace." |

### Interaction contract

- **Ctrl+F** opens the card in find mode and focuses Find. It works even while you are editing text (the editor blurs first). If the card is already open, Ctrl+F refocuses Find and keeps the current mode.
- **Ctrl+H** opens replace mode. It focuses "Replace with" when Find already has a query, and Find otherwise.
- **File › Find and replace** (hint Ctrl+F) does the same as Ctrl+F.
- **What is searched:**
  - Rich text elements (formatting is ignored when matching).
  - Table cells (merged-away cells are skipped).
  - Page notes (optional).
  - Order: pages in order, elements in z-order, then notes.
  - A match never spans a line break or paragraph.
- **Highlights:** the CSS Custom Highlight API paints `easel-find` (amber) on every visible match and `easel-find-current` (orange) on the current one. The document DOM is not changed.
- **Moving between matches:**
  - **Enter** or **Shift+Enter** moves to the next or previous match. The first Enter reveals the current match.
  - Revealing a match switches page (and leaves grid view), selects the element, and selects the cell for a table match. A notes match opens the Notes panel.
- **Replace** changes only the current occurrence (one history step), then moves on.
- **Replace all:**
  - Reached from the button or **Ctrl+Enter** in "Replace with".
  - Replaces every match in scope across all pages, tables and notes in **one** zundo step (`editPages`). One Ctrl+Z restores everything.
- **How text is replaced:**
  - The replacement text is literal (`$&` is not expanded).
  - It takes the formatting of the node where the match starts.
  - The resulting HTML goes through the DOMPurify text profile.
- **Locked elements** are found but not replaced, and the status line reports how many were skipped.
- **Esc** closes the card and clears the highlights. Undo and redo shortcuts pass through to the editor while the card has focus.

## 2. Stock photo and icon search

### Control inventory

- **Elements → browse:**
  - A **Photos** section, listed first, with 4 instant curated tiles and "See all".
  - The **Photos** category tile.
  - Search results add a **Photos** tab: `All, Photos, Shapes, Lines, Icons, Frames`.
- **Photos view:**
  - Search box "Search photos".
  - `group` "Photo topics" with 8 chips.
  - `list` "Photo results", 2 columns.
  - Each tile is a `button` "Add photo {title}" and can be dragged.
  - Each tile shows a credit line (`creator · licence`, or "Curated · works offline") and a "Source and licence for …" link.
  - A "Load more" button.
  - A footer note when Openverse results are shown: "Photos from Openverse under their creators' open licences. Credits are saved with each image; check the licence before commercial use."
- **Icons:**
  - The built-in Lucide set first.
  - Then a section "More icons (Iconify)" with buttons "Add {name} icon from {set}".
- **Status notes:**
  - offline: "You're offline, so photo search is paused. Showing curated items that work offline."
  - rate-limited: "The free photo service is busy. Showing curated items; try again in a minute."
  - error: a generic message. Icons: "Offline: only the built-in icons are available."

### Interaction contract

- An empty query is **instant and offline**: 16 original, procedurally drawn SVG artworks (data URLs) and no network request.
- **Search:**
  - Debounced by 350 ms.
  - Curated matches come first, then Openverse (`page_size=20`, `mature=false`).
  - Results are validated with zod and cached per query and page.
  - HTTPS only. Thumbnails come from Openverse's own thumb endpoint.
- **Fallbacks:**
  - Offline (`navigator.onLine` or a network error) shows curated results with the offline note.
  - HTTP 429 starts a 60-second cooldown with the rate-limited note and sends no further requests.
  - Requests time out after 10 s.
- **Click to insert:**
  - The image is fetched (full size, falling back to the thumbnail), SVG is rejected, and files over 20 MB are refused.
  - It is downscaled to at most 1600 px and embedded as a JPEG data URL, so exports and autosave never depend on the provider.
  - Placement follows the selection:
    - a selected **frame**: fill the frame;
    - a selected **photo grid**: the selected slot, or the first empty slot;
    - otherwise: insert at the canvas centre.
  - Each placement is one undo step.
- **Drag:** a CORS-clean canvas snapshot of the thumbnail can be dropped on the canvas, a frame or a grid slot.
- **Attribution:**
  - The optional `credit` (`provider, title, creator, license, licenseUrl?, sourceUrl?`) is stored on the image element or image fill.
  - The Download dialog lists "Media credits (n)" for every non-curated asset in the design.
- **Iconify icons:**
  - The SVG is fetched only from `api.iconify.design` (≤ 200 KB), sanitised with DOMPurify (SVG profile) and inserted as a recolourable SVG element.
  - SVGs are prefetched when the pointer enters an icon.

## 3. Presenter view

### Layout geometry (smoke K1 at 1600 × 900)

- **Shape:** a full-screen dark overlay (`data-presenter-view`) inside the Presentation dialog.
- **Header:**
  - "Presenter view" and the slide position.
  - Elapsed timer group: `timer` "Elapsed", pause/resume and reset.
  - Countdown group: `timer` "Countdown", start/pause and reset (the shared Batch 4A timer).
  - "Audience view (P)" and "Exit presentation".
- **Body:**
  - On the left, `region` "Current slide" (≈ 977 px wide): the live slide player with animations.
  - In the right column (≈ 575 px): `region` "Next slide", either a clickable preview ("Go to slide N") or "End of presentation"; below it `region` "Slide notes", an editable textarea "Slide notes" with smaller and larger text buttons.
- **Footer:** `toolbar` "Presenter controls" with Previous slide · Slide counter (`n / N`) · Next slide.

### Interaction contract

- **Opening:**
  - Present menu › **Presenter view**.
  - Or press **P** during a presentation.
  - The audience toolbar also has "Presenter view (P)".
  - P switches back to the audience view.
- **Slide navigation:** arrow keys, Space and PageUp/PageDown change slides. Clicking the left third of the current slide goes back, and clicking anywhere else goes forward.
- **Notes editing:**
  - Slide keys are ignored while typing in notes, and Esc in notes only blurs the field.
  - Edits are saved straight to the page and coalesced into one undo step per burst (`coalesce: "presenter-notes"`).
- **Exiting:** Esc (outside notes) or "Exit presentation" leaves Present. Leaving Present always resets presenter view, which is editor state and never stored in the document.
- **Not built:** a separate synced pop-out window. We chose the overlay because it works with a single display and in kiosk or locked-down browsers.

## 4. SVG and animated GIF export

### Control inventory (Download dialog)

- **File types:** `PDF, PPTX, PNG, JPG, SVG, GIF, JSON`.
- **SVG:**
  - Description: "Vector graphics: sharp at any size, editable text".
  - Switch "Transparent background".
  - A note explaining that effects without a vector equivalent are embedded as images.
  - The page picker. One page downloads as `.svg`; several pages download as `-svg.zip`.
- **GIF:**
  - `radiogroup` "Width": 320 / 480 / 640 / 800 px (default 640; never larger than the page).
  - `radiogroup` "Frame rate": 8 / 12 / 15 fps (default 12).
  - slider "Seconds on each page": 0.5–5 s (default 2).
  - switch "Loop forever".
  - A live summary ("N frames · W × H px · S s per loop …"); it notes when the frame rate was lowered to fit the cap.

### Contracts

- **SVG:**
  - Each element becomes a `<g data-element>` carrying its rotation and opacity.
  - Shapes, lines, icons, charts, tables and text become real vectors. Text becomes `<text>`/`<tspan>` positioned from the browser's own line boxes, with embedded `@font-face` data fonts.
  - Images are embedded as data URLs, with crop, fit, radius and flip.
  - Effects with no faithful vector form are embedded as PNG for that element only: shadows, text effects, curved text, lists, image adjustments, filters, borders and adjusted fills.
  - The output passes through DOMPurify (export profile). It removes `foreignObject`, scripts, event handlers, `<a>`, SMIL and every non-`data:image` href.
- **GIF:**
  - Each page plays its entrance animations, then holds. A static page is one frame with a long delay.
  - Frames are encoded with gifenc (`quantize` / `applyPalette` per frame) on a white matte.
  - **Memory guards:**
    - one page mounted at a time and one reused canvas;
    - at most **150 frames** (fps is lowered to 4 at the lowest, then the frame budget is shared between pages);
    - **40 MB** output cap;
    - nothing is written to disk until the browser download.
  - Page transitions are not rendered in GIFs.

## 5. Schema (backwards compatible)

- `schemaVersion` stays **1**.
- `MediaCreditSchema` is added as an optional `credit` on `ImageElement` and `ImageFill`; all fields have defaults.
- Old documents parse unchanged. `specs/document.schema.json` has been regenerated.
- Presenter view and find UI state are editor-only and are never stored in the document.
