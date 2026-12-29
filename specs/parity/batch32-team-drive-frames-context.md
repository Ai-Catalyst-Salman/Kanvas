# Batch 32: Kahani Team library (shared `Kanvas` Drive), Canva frames, no text highlight, frame delete, Page menu

Ledger: `B32-UNIVERSAL-DRIVE-KANVAS-WORKSPACE-FRAMES-CONTEXT`. Tests: `app/tests/batch32-team-drive-frames-context.test.ts`.

## 1. Kahani Team library (server: `lib/server/teamDrive.ts`, routes `app/api/team-drive/**`)
- One company folder `Kanvas` (Google Drive, shared drive or My Drive folder) owned by a Service Account; every
  verified @kahanievents.in user reads it through the server. Layout: `Kanvas/Uploads` (images, hidden in folder views),
  team folders, designs as `<title>.kanvas.json` (schemaVersion 1, unchanged). Each item records
  `appProperties.kanvasUploaderEmail` / `kanvasUploaderName` / `kanvasKind`.
- Driver: pure `node:crypto` RS256 JWT (`signGoogleServiceAccountJwt`) → oauth2 token (cached, refreshed 5 min early)
  → Drive v3 (`supportsAllDrives`, escaped `q` literals, `redirect: "error"`, 10 s timeout); delete = trash.
  Local test driver (`KANVAS_TEAM_DRIVE_LOCAL_DIR`, never when `VERCEL=1`): flat `items/<id>.json|.bin`.
- Env (server only, never `NEXT_PUBLIC_`): `KANVAS_DRIVE_ROOT_FOLDER_ID`, `KANVAS_DRIVE_SA_EMAIL`,
  `KANVAS_DRIVE_SA_PRIVATE_KEY` (real or `\n`-escaped newlines), optional `KANVAS_TEAM_ADMIN_EMAILS`.
- Routes: `uploads` GET/POST (raw body ≤ 10 MB), `folders` GET/POST, `designs` POST, `designs/[id]` GET/PUT,
  `file/[id]` GET (the `<img>` proxy), `item/[id]` DELETE. No `runtime` export.
- Gate order: method → same-origin (403 `CROSS_SITE`) → IP burst → configured (503; GET uploads answers
  `{configured:false}`) → id `^[A-Za-z0-9_-]{8,128}$` (400) → identity (Bearer → Google userinfo, `email_verified` +
  `hd === kahanievents.in`; 401 / 403; the HttpOnly session cookie only on `file/[id]`; tokens never in query strings)
  → writes 40 / 10 min / user (429 + Retry-After) → 16 in flight (503 `BUSY`).
- Anti-IDOR: every id walks its parent chain to the root (≤ 8 hops, cycle-safe) else 403 `OUTSIDE_ROOT`; root and
  Uploads are never deletable (403). Delete / overwrite: creator or admin only (403 `FORBIDDEN`); a non-empty folder
  only by an admin (409).
- Payloads: uploads streamed and byte-counted (413 even with a lying Content-Length), PNG / JPEG / WebP / GIF by magic
  bytes matching the declared type, markup / script / polyglot trailers refused (400); folder names trimmed, no `/ \`
  or control characters, ≤ 80; designs ≤ 5 MB and `parseDocument`-valid. Answers are bare codes (`{ok:false,code}`),
  `Cache-Control: private, no-store`, `nosniff`; files add `CSP: default-src 'none'; sandbox` and CORP same-origin.
- Multi-instance safety: route bundles / lambdas don't share memory; the local root is created with `wx`, and
  `Uploads` resolves to the oldest same-named folder (a losing duplicate is trashed).
- UI (lazy `components/editor/drive/TeamDrive.tsx`, client `lib/teamDrive/client.ts`):
  Uploads › `Kahani Team` (default) | `My Drive` (remembered); Projects › Designs | Shared | Team | Trash;
  Home › `Kahani Team`. Team uploads show the uploader, delete only when allowed, insert as data URLs (exports and
  `/view` never taint). Team designs open as a local copy; Save to Kahani Team updates your own team design in place.

## 2. Canva frames (`store/editor.ts`, `Stage.tsx`)
- Dragging one canvas image over an unlocked frame: violet ring + "Drop into frame" badge, live clipped preview, the
  image dims; drop = `dropImageIntoFrame` (cover fit, image removed, frame selected) as ONE undo step (the gesture is
  cancelled, not recorded). Leaving the frame restores it.
- Panel drags (Uploads, Kahani Team, Elements images, Photos) show the same ring and fill the frame on drop; clicking an
  upload / photo with one unlocked frame selected fills it (unchanged `placeMedia`).

## 3. No blue text highlight
- The stage scroll area is `select-none`; only `[contenteditable=true]`, inputs and textareas (the edited text) are
  `select-text`; pointerdown outside editable targets and on the backdrop clears `getSelection()`.

## 4. Deleting a filled frame
- Toolbar Trash on a filled, unlocked frame opens "Delete options" (Delete image / Delete frame), clamped below the top
  bar and inside the viewport; other elements still delete at once.
- Delete / Backspace: `deleteKey()` clears the picture first (frame stays selected), the next press deletes the frame;
  one undo step each. Right-click: "Detach image" (picture becomes an image right above the frame, 1 step),
  "Delete image", "Delete frame".

## 5. Page menu (`lib/contextMenu.ts` `pageContextMenuModel`, `components/editor/ContextMenu.tsx`)
- Right-click on the empty page or grey pasteboard prevents Chrome's menu and opens "Page actions": Paste, Select all,
  Add page, Duplicate page, Delete page (disabled with one page), Page colour, Detach background image (only when the
  bottom element is a locked full-page image), Show rulers & guides (checkbox). Inputs, textareas, contenteditable,
  crop / draw / present keep the native menu.
- Every menu is clamped: top ≥ top bar + 8, bottom ≤ innerHeight − 8, left ≥ 8, right ≤ innerWidth − 8.

## 6. Harness notes
- `scripts/fake-share-upstream.mjs`: `__userinfo_by_token__` (User A / User B identities). `scripts/smoke.mjs`: pre-B32
  contexts remember the `My Drive` uploads tab (they test the personal library); M7 now expects the Page menu
  (requirement change); B32-0..6 run two real browsers as two teammates against `KANVAS_TEAM_DRIVE_LOCAL_DIR`.
