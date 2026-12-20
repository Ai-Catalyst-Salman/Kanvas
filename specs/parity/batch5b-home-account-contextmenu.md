# Batch 5B: dev badge, Home dashboard + account popover, element context menu

Status: done (2026-12-20). Ledger: milestone `B5B`, obligations `ui.no_dev_badge`, `home.dashboard`,
`home.account_popover`, `ui.element_context_menu`.

## 0. Evidence and guardrails

- **Read-only inspection.** REA was attached to the one Canva tab on loopback port 9222 ("Home - Canva"). It only read the accessibility tree and layout, plus one scratch screenshot. Nothing was clicked or navigated, and no cookies, storage, tokens or script bundles were read. The screenshot and REA result files were kept outside `specs/` and deleted afterwards.
- **No editor tab.** No Canva editor tab with an open context menu existed, so the context menu (§3) is built from the request's spec.
- **Copied:** structure and UX patterns only. All wording, icons (lucide, no brand marks), colours and assets are Easel's own.
- **Guardrails kept:**
  - Zero Supabase (the unit scan still passes).
  - `schemaVersion` stays 1, with additive optional fields only.
  - `app/.env.local` untouched and git-ignored; no OAuth client secret anywhere.
  - `scripts/fake-drive.mjs` and the `@kahanievents.in` domain checks are unchanged.
  - Every canvas change is one zundo step; UI, Drive and navigation actions add none.

Observed Canva Home layout, reproduced in Easel's own terms:

| Canva Home (observed) | Easel |
| --- | --- |
| Narrow left rail: Create (+), Home, Projects, Templates, Brand, … , avatar at the bottom (`navigation "Main menu"`) | Same order: Create, Home, Projects, Templates, Brand; account avatar at the bottom. No Cora / Print Shop / Dream Lab equivalents |
| Large rounded hero, teal→violet pastel gradient, centred "What will you … today?" heading | `rounded-3xl` teal→sky→violet gradient, heading "What will you design today?" (adds the first name when signed in) |
| Home / Templates pills; wide rounded search box ("Search anything") | Home / Templates pills; `searchbox "Search your designs and templates"`, filters live |
| Horizontal strip of round icon tiles with labels and a next arrow | Quick-create strip with tinted round icons, scroll arrows (xl), snap scrolling |
| "Continue designing" + "See all"; cards: grey rounded thumbnail, title, type icon + "Presentation • Edited 22 hours ago"; hover buttons (Make a copy, More, Rename) | Same card anatomy: thumbnail, title, "Presentation • Edited 2 hours ago"; hover/focus quick actions Rename, Make a copy, Move to trash; click opens; "See all" opens Projects |
| "Templates for you" + "See all templates" | Same, with category chips and a hover/focus "Use template" button |

## 1. No dev-tools "N" badge

- `next.config.ts`: `devIndicators: false`. This is the documented option (`node_modules/next/dist/docs/.../devIndicators.md`) and hides only the idle indicator; build and runtime errors still surface in `next dev`.
- The badge is never part of `next build` / `next start`, so production output is unaffected either way.
- Smoke S0 resizes the editor to 1280, 1440 and 1600 px. At each width it asserts:
  - no `nextjs-portal` / badge root;
  - no two top-level header controls overlap (by more than 1 px);
  - nothing sits outside the viewport or overflows the header;
  - the account slot at the far right is not covered by anything (`elementFromPoint` at its centre).

## 2. Home dashboard

**Where it lives**
- `components/home/HomeDashboard.tsx`: a fixed `z-[70]` layer rendered by `Editor`.
- While Home is shown, the editor stays mounted underneath with `inert` + `aria-hidden`, so switching back is instant and nothing reloads.
- Dialogs (`z-[80]`), popovers (`z-[85]`) and the toaster (`z-[95]`) sit above it.
- View state lives in `store/app.ts`: `view`, `homeMode`, `ctxMenu`, `toast`. It is not part of the document and not tracked by zundo.
- Editor shortcuts and clipboard handlers are ignored while Home is shown (`editorKeysBlocked()`).

**Navigation**
- Editor top-bar Home button → `goHome()`. It ends crop / draw / text editing / armed copy-style, flushes the Drive save when signed in, and shows Home. The browser copy is always current: the local autosave now also flushes on `pagehide`.
- Opening or creating anything returns to the editor.
- Rail Projects / Brand open the editor with that drawer.
- Landing:
  - `?view=home` or `?view=templates` opens Home;
  - `?view=editor` forces the editor;
  - otherwise Home is the landing view only when this tab's stored Google session reconnects on load (`initDrive()` → `"restored"`) and the user hasn't started editing.
- Signed-out visitors and the existing direct editor and `/view` routes behave exactly as before.

### 2.1 Quick create and Create

| Preset | Size (px) |
| --- | --- |
| Presentation | 1920 × 1080 |
| Instagram Post | 1080 × 1080 |
| Instagram Story | 1080 × 1920 |
| Reel / Mobile Video | 1080 × 1920 |
| Document A4 | 794 × 1123 |
| Logo | 500 × 500 |
| YouTube Thumbnail | 1280 × 720 |

- **Custom size:** whole px, 16–10 000 (`parseCustomSize`), in the strip and in the rail's Create popover.
- **Upload:** images go to the media store (Drive › Easel Designs › Uploads when signed in), then the editor opens with the Uploads drawer.
- **Creating a design:**
  - Signed in: `newDesign(folderId, w, h, from?)` creates the Drive file straight away.
  - Signed out: it replaces the browser's single design, after the usual confirm when it has content.
  - Either way the editor opens with a fresh undo history.

### 2.2 Continue designing (`lib/home.ts` `homeDesigns`)

- **Signed in:**
  - `DriveRepo.listRecentDesigns(24)` lists Easel designs in any folder: untrashed, `modifiedTime desc`.
  - The design type comes from the new `w` / `h` / `pages` appProperties, written on every save (metadata only, not part of the document).
  - If the open design has no Drive file (e.g. just trashed), a "This browser" card is offered first.
- **Fallbacks:** the browser design with a reason:
  - signed out: "Sign in with Google…";
  - unconfigured: "isn't set up";
  - expired: "Reconnect…";
  - connecting;
  - offline / listing failed: "Couldn't load…".
- **Card actions:**
  - Open; Rename (Drive rename, or a browser-design rename, which is one title undo step like the title field); Make a copy (`Copy of …`); Move to trash.
  - Copy and Trash are disabled on the browser card, with a tooltip explaining why.
- Search matches every word against the title + type.

### 2.3 Account popover (`components/editor/drive/AccountPopover.tsx`)

Shared by the Home avatar and the editor's account badge. The badge keeps its "Google account" dialog with Open Projects / Use another account / Sign out.

**Content**
- Initials avatar, name, and email (or "Use your @domain Google account").
- Status line (`accountStatus`):

| State | Text |
| --- | --- |
| Signed in, saved | `Easel Designs/ ready in Google Drive` |
| Offline | Offline · changes are kept in this browser |
| Save failed | Not saved to Drive · Easel will retry |
| Connecting | Connecting… |
| Expired | Session expired · reconnect to sync |
| Signed out | Signed out · … |
| Unconfigured | Google Drive isn't set up · … |

**Actions**
- **Copy email** → toast "Email copied".
- **Copy view-only link:** copies `…/view/<fileId>` and toasts "View-only link copied". If the design has no Drive file yet, it is saved first (`ensureSavedForSharing`). A blocked clipboard gives a "Couldn't copy" toast.
- **Reconnect / Sign in with Google**, **Use another account**.
- **Sign out:** revokes the token and clears the sessionStorage session and the binding.

Toasts: one at a time, `role="status"` `aria-live="polite"`, 2.6 s.

## 3. Element context menu (`components/editor/ContextMenu.tsx`, model in `lib/contextMenu.ts`)

**Opening**
- Stage `onContextMenu` hit-tests with `elementsFromPoint` (the selection overlay can cover elements), selects the element if needed and opens the menu at the pointer.
- The browser's native menu is kept on empty canvas and while editing text / table cells (spell check, paste as plain text).

**Placement**
- `placeMenu` opens below-right of the pointer and flips left/up when it would overflow, then clamps 8 px inside the viewport.
- Position is set imperatively after measuring, so there's no extra render and no layout shift.

**Closing**
- Outside pointer-down, Escape (selection kept), wheel or scroll outside the menu, zoom change, resize, window blur, page switch, empty selection, or after running an action.

**Accessibility**
- `role="menu" "Element actions"` with a `role="group"` per section and `menuitem`s named by their label; `aria-keyshortcuts` carries the shortcut.
- Focus starts on the first item; ↑ ↓ Home End move it; Enter / Space run it.

| Group | Item | Behaviour | Undo |
| --- | --- | --- | --- |
| Clipboard and edit | Copy (Ctrl+C) | in-app clipboard + system clipboard (`easel-elements:` text), toast | 0 |
| | Copy style (Ctrl+Alt+C) | arms the existing copy-style mode | 0 (paste = 1) |
| | Paste (Ctrl+V) | pastes the in-app clipboard (disabled when empty) | 1 |
| | Duplicate (Ctrl+D) | | 1 |
| | Delete | disabled when everything selected is locked | 1 |
| Layer | Bring forward / Send backward (Ctrl+] / Ctrl+[) and Bring to front / Send to back (Ctrl+Shift+] / [) | `reorderSelected` | 1 |
| Element | Lock / Unlock | label follows the state | 1 |
| | Link / Edit link | dialog. Accepts https/http, mailto:, tel:; a bare domain gets https://; any other scheme (javascript:, data:…) is refused with a message; "Remove link" | 1 per save |
| | Comment (Ctrl+Alt+N) | opens the comment composer | 0 |
| | Alternative text | dialog (≤ 1000 chars) | 1 per save |
| | Show element timing | opens Animate on the Element tab | 0 |
| Image (single image only) | Set image as background | covers the page, unrotated, `fit: cover`, moved to the back and locked | 1 |
| | Apply colours to page | dominant colours of the image (`extractPalette`): page background = most common; text = the best-contrast palette colour (≥ 4.5:1) or near-black/white; shapes cycle through the rest; images, graphics, locked elements and the source image keep their colours | 1 |
| | Download selection | PNG at 2× via `renderElementToCanvas` | 0 |
| | Info | name, original size, size on the page, source (host or "Uploaded to this design"), credit, alt text | 0 |

**Schema (additive):** `alt?: string ≤ 1000` and `link?: string ≤ 2048` (must start with http(s)://, mailto: or tel:) on every element.
- `specs/document.schema.json` is regenerated and `schemaVersion` stays 1. Documents without the fields parse unchanged.
- `alt` names non-text elements for screen readers (`role="img"`) and becomes the PPTX alt text.
- `link` opens in a new tab (`noopener,noreferrer`) from Present and `/view` only: never from the editor or thumbnails.

## 4. Verification

| Step | Result |
| --- | --- |
| `npm run typecheck`, `npm run lint` | clean |
| `npm test` | 350/350, including 22 new in `tests/batch5b.test.ts`: devIndicators, schema compatibility, quick-create sizes / custom sizes / type labels, Continue designing in every Drive state, `listRecentDesigns`, Home ↔ editor with 0 undo steps, quick create and Use template, account status / copy email / copy link / sign out / toasts, menu model / placement / links / palette / page transforms, and each menu action's undo-step count |
| `npm run build` | TEMP/TMP on `D:\rea-tmp`; no `GOCSPX-` in `.next` |
| `scripts/drawer-jitter.mjs` | all transitions STABLE, CLS 0 |
| `scripts/smoke.mjs`, two consecutive runs on 3101 | 449/449 both (413 earlier + S0–S12 + M1–M7) against `fake-drive.mjs`; no real Google calls |

Smoke additions:
- **S0:** header at 3 widths.
- **S1–S4:** Home shell, signed-out fallback, live search, Templates mode and categories.
- **S5–S6:** account popover signed out → sign in from Home → Drive cards newest first; name / email / status; Copy email and Copy view-only link with clipboard + toast; Escape.
- **S7–S11:** Instagram Post 1080×1080 (fresh history); card Rename / Make a copy / Move to trash; Create › Custom 1200×628; Use template; open a card; no undo steps.
- **S12:** a restored session lands on Home; `?view=editor` stays in the editor.
- **M1–M7:**
  - right-click selects and opens the 3 groups at the pointer; focus and arrow keys;
  - Escape / outside / scroll close;
  - corner flip + clamp;
  - Duplicate / Copy+Paste / Bring to front / Lock / Delete, one undo step each;
  - Link (javascript: refused) and Alt text, one step each; Comment; Show element timing;
  - the Image group: Info, Download PNG, Apply colours (one step), Set as background (one step);
  - empty canvas keeps the native menu.

**Found and fixed while verifying**
- Reloading within 600 ms of opening another design reopened the previous one, because the browser autosave was still debounced. It now flushes on `pagehide`.

## 5. Not done

- Brand opens the editor's Brand drawer; there is no separate Brand page.
- Home lists the 24 most recent Drive designs; "See all" opens Projects.
- No Align / Position / Flip submenus in the context menu, and no multi-select-specific items.
