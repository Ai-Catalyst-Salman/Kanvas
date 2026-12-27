# Batch 22: Kanvas Studio Viewer for /view/[id] (B22-PRO-STUDIO-VIEWER-REDESIGN)

## Scope
- Visual redesign of `/view` and `/view/<id>` only: `app/view/**`, `components/viewer/**`, the viewer section of `app/globals.css`, tests, smoke and specs.
- Unchanged: the editor, `/login`, AuthGate, SharePopover, `lib/drive/*`, `/api/share/view`, BG Remover and templates. No new packages.
- Every Batch 19–21 state, handler, label and test hook is kept:
  - Present, Download PDF, Copy link;
  - Previous page / Next page, Zoom level, Page thumbnails, Go to page N;
  - Edit in Kanvas, Make a copy to my Drive, Switch account, Open Kanvas;
  - `data-view-gate` / `-signin` / `-redirect` / `-edit` / `-copy`.

## Studio chrome (`components/viewer/Viewer.tsx`)
- **Header** (`kv-view-bar`: `#0d0e17` glass, `#ffffff18` hairline):
  - left: `/brand/kanvas-logo.png` (28 px), the "Kanvas" wordmark (≥ 1024 px), a divider, the truncated title (with `title` tooltip) and a role pill (`View only` muted glass, `Can edit` violet/gold);
  - center: segmented `‹ Page 1 / N ›`, plus a zoom pill (− / Fit (XX%) select / +) from 768 px;
  - right: Copy link ("Copied!" + `role=status`), role actions, Present, and Download PDF. PDF is the violet gradient primary when view-only, secondary when Edit in Kanvas is primary (`kv-view-edit`). Labels show from 1280 px; below that the buttons are icons with `aria-label`s.
- **Phones (< 768 px):**
  - the same Pages nav becomes a floating bottom dock (`kv-view-pages`, one DOM node, so smoke's single "Page N / M" text holds);
  - the header has no backdrop-filter there (a filtered ancestor would trap the fixed dock).
- **Stage** (`kv-view-stage`): matte `#131522`, radial vignette, faint 22 px dot grid, violet top glow. All static, with no animation.
- **Artboard** (`kv-view-artboard`):
  - 1 px `rgba(255,255,255,.08)` ring;
  - `0 24px 64px rgba(0,0,0,.45)` elevation;
  - 6 px radius.
  - The ring is a box-shadow, so the element screenshot still matches the PNG export (smoke D8).
- **Filmstrip** (multi-page, ≥ 768 px):
  - a frosted dock floating inside the stage, with numbered `ScaledPage` tiles and a violet + gold active ring;
  - a `Pages (N)` collapse toggle (`aria-expanded`);
  - the stage reserves bottom padding so the fitted artboard never sits under it.
- **Stage arrows:** hover-only, `aria-hidden`, out of the tab order.
- **Keys:**
  - ← / → / PageUp / PageDown / Home / End move between pages;
  - `+` / `−` zoom, `0` resets to Fit, `F` presents;
  - ignored in input / select / textarea and with Ctrl / Meta / Alt.

## Cinema Present (`components/viewer/CinemaPresent.tsx`)
- `role=dialog` "Presentation" with an edge-to-edge `#07070c` backdrop and a window-fitted slide (SlidePlayer, animations kept).
- Floating HUD (`role=toolbar` "Presentation controls"): Prev, "Page X of Y", Next, Exit (Esc). It fades after 2.5 s of pointer idle and stays visible while focused.
- Esc or F exits (leaving browser full screen exits too). The viewer resumes on the presented page.
- Fade and zoom-in are CSS only, and off with reduced motion.

## Branded states (`components/viewer/ViewerChrome.tsx`)
- `ViewerSkeleton` (route Suspense fallback, dynamic-import loading, Viewer and SharedDesignView loading): obsidian header and a shimmering artboard, so there is no white flash.
- `ViewerCard` (sign-in, scope, no access, errors): the `/login` look (`kv-login` + `kv-aurora` + `kv-card`, logo, gold "Shared design" chip).
  - The Google button is white (tick-0 popup unchanged), with a frosted secondary for "Pop-up blocked on laptop? Sign in in this tab".
- SharedDesignView passes `role="edit"` only when signed in and the design was loaded with the account's own token, with `canEdit`. Edit in Kanvas has the same rule as Batch 19.

## Motion and CSS
- Viewer CSS lives in `@layer components` (Tailwind utilities still win).
- The only animations are the loading shimmer and the cinema fade. `prefers-reduced-motion` turns both off, so a loaded view runs 0 animations of its own (smoke H9).

## Verification
- `tests/batch22-pro-studio-viewer.test.ts` (18): header, Copy link, roles, single-page, error card, filmstrip, keys, cinema, the 6 `/view/<id>` states, no new deps, CSS discipline.
  - 4/4 mutations caught: Edit-in-Kanvas token rule, cinema Esc, form-field key guard, role pill.
- Live 4-viewport audit (375×812, 768×1024, 1024×768, 1440×900): 9/9.
- Smoke B22-1 / B22-2.
