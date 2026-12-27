# Batch 24: /view/<id> as Canva-style view-only in the Kanvas studio (B24-CANVA-NATIVE-VIEW-ONLY-UI)

## Goal
A shared link opens the design inside the same light studio as the editor, with every editing tool removed (Canva's view-only mode). The Batch 22 dark "obsidian" viewer theme is gone; only Present stays dark (`#07070c` cinema).

## Tokens (copied from the editor, exported by `ViewerChrome.tsx`)
| Region | Editor source | Viewer token |
|---|---|---|
| Top bar | `TopBar.tsx` | `TOPBAR`: `h-14 bg-gradient-to-r from-violet-700 to-indigo-600 text-white`; translucent `barBtn` (`bg-white/15`), white primary `barPrimary` (`bg-white text-violet-700`) |
| Stage | `Stage.tsx` | `STAGE_BG` `bg-neutral-200/70`; white page with `shadow-[0_2px_12px_rgba(0,0,0,0.12)]` |
| Page strip | `PageStrip.tsx` | white, `border-t`, 72 px thumbs, `border-violet-600` current, `ring-neutral-200` others, number badge; no "+", duplicate or delete |
| Bottom bar | `BottomBar.tsx` | `BOTTOMBAR`: `h-11 border-t border-neutral-200 bg-white`; `iconBtn(active, display)` (`bg-violet-100 text-violet-700` when active) |
| Cards | `LoginScreen` palette | `#f4f5f8` canvas, white card, violet gradient strip, logo, violet Sign in with Google |

## Layout
- **Top bar:** Home (signed in only) · Kanvas wordmark · role badge (View only / Can edit) · centred truncated title with tooltip · Edit in Kanvas (white primary, only `canEdit`) or Make a copy to my Drive (translucent, signed-in Can view) · Present · Copy link → "Copied!" · Download PDF (white primary when view-only).
- **Stage:** light-gray, white page fitted; hover-only page arrows (`.kv-view-float`, `aria-hidden`, `tabindex=-1`, ≥ 768 px).
- **Strip:** collapsible, open by default from 768 px on multi-page designs, collapsed on phones; one page → no strip / Pages toggle / arrows.
- **Bottom bar:** Pages toggle (`aria-pressed` / `aria-expanded`) · ‹ `Page X / Y` › · Grid view · Zoom out · slider "Zoom" 25–200 % (`accent-violet-600`, ≥ 768 px) · "Zoom level" select (`Fit (NN%)`, 25–200 %) · Zoom in · Full screen (Present).
- **Grid view:** `region "All pages"` replaces the page; "Open page N" jumps and closes; Esc or ✕ closes; while open only Esc is handled.
- **Keys:** ← → PageUp PageDown Home End, + − 0, F; ignored with modifiers or in form fields.
- **Zero editing tools:** no rail, drawers, toolbar, menubar, handles, `contenteditable`, text inputs, undo / redo, Share, add page.

## Unchanged invariants (Batches 19–23)
- Edit in Kanvas only for a signed-in account whose own token loaded the file with `canEdit` (never via the public / key path).
- Sign-in is `@kahanievents.in` only: tick-0 GIS popup on the click, "Pop-up blocked on laptop? Sign in in this tab" same-tab redirect (drive.readonly, back to `/view/<id>`).
- Tokens are memory-only; rendering is sanitized; strict CSP; no new packages; `/` and `/login` startup JS flat.

## Files
- `components/viewer/ViewerChrome.tsx`, `Viewer.tsx`, `SharedDesignView.tsx`, `CinemaPresent.tsx` (HUD class), `app/globals.css` (B22 block replaced by the Batch 24 layer: float arrows, light shimmer, cinema, reduced motion).
- Tests: `tests/batch24-canva-native-viewer.test.ts` (new, 21); `tests/batch22-pro-studio-viewer.test.ts` (class / CSS checks only).
- Smoke: B22-1 / B24-1 (4 viewports: gradient 56 px bar, light stage, white 44 px bar, 0 tools, zoom, Grid, strip, Copy link, cinema) and B22-2 / B24-2 (light card at 375).
- Harness: `scripts/fake-share-upstream.mjs` SMTP-sink branches rewritten as blocks (lint 0 warnings).

## Verification
- Unit: tokens equal the editor's sources; light classes; bottom-bar controls; slider ↔ select; strip / phone collapse; Grid open / jump / Esc; dark cinema; roles; Home; light cards; tick-0 sign-in; redirect scope; `package.json` unchanged; CSS has no `#131522`.
- Mutations caught: Edit-token rule, Grid Esc, phone strip default, TopBar gradient.
- Live (127.0.0.1:3101, 375 / 768 / 1024 / 1440): 0 px overflow on public and private pages, 0 clipped controls, stage luminance 236, bars 56 / 44 px, zoom / Grid / Present + Esc, 0 CSP, 0 app console errors.
