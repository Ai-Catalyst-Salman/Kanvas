# Batch 5: Google Drive storage, sign-in, file management, Brand Kits and sharing

Status: done (2026-12-19). Easel has **no backend database and no third-party BaaS**. Every piece of signed-in user data lives in the user's own Google Drive and is reached directly from the browser through the Drive v3 REST API. Signed out, everything keeps working from browser storage, as before Batch 5.

## 1. Architecture

```
TopBar / ProjectsPanel / SharePopover / UploadsPanel / DriveDialogHost      (React UI)
        │ actions                         ▲ state (useDrive, zustand, no undo history)
        ▼                                 │
components/editor/drive/driveRuntime.ts   session, binding, save queue, sync, media store
        │
        ├── lib/drive/auth.ts     Google Identity Services token model (popup), session storage
        ├── lib/drive/repo.ts     Easel's Drive layout: folders, designs, settings, media
        │      └── lib/drive/client.ts   typed fetch client: auth header, retries, error kinds
        └── lib/drive/sync.ts     pull/merge/push for brand kits, recents and font recents
lib/viewSource.ts → driveViewSource(fileId)     /view/<fileId> (session token or public API key)
```

| Module | Responsibility |
|---|---|
| `lib/drive/config.ts` | Scope (`drive.file` only), endpoints, MIME types, folder names, `googleConfig()` (client id / API key from `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_API_KEY` or runtime `window.__EASEL_GOOGLE__`, each format-checked), `viewUrl()`, `isDriveId()`. |
| `lib/drive/auth.ts` | Loads `https://accounts.google.com/gsi/client` once (15 s timeout), requests tokens with `initTokenClient`, refuses a grant without `drive.file`, stores the session in **sessionStorage only**, keeps a non-secret account hint (email and name) in localStorage for "Reconnect", and revokes on sign-out. |
| `lib/drive/client.ts` | `DriveClient`: Bearer token or `key=` (public reads only). Retries 429 and 5xx with backoff. On 401 it refreshes once and retries. Errors are classified as `offline / auth / permission / notFound / rateLimit / server / invalid` with user-facing text (`describeDriveError`). Uploads are `multipart/related` with no third-party SDK. |
| `lib/drive/repo.ts` | `DriveRepo`: finds or provisions the folders, design CRUD, trash and restore, move, copy, settings files, media. Design content is validated with `parseDocument` (zod) on every open. |
| `lib/drive/sync.ts` | Brand kits, recents and font recents through the merge hooks from Batches 2 and 4E. |
| `store/drive.ts` | `useDrive`: `status`, `user`, `hint`, `authError`, `fileId`, `folderId`, `rootId`, `sync`, `syncError`, `lastSavedAt`, `media`, `dialog`, `listVersion`. Not tracked by zundo. |
| `components/editor/drive/driveRuntime.ts` | Session lifecycle, binding of the open design to its Drive file, the debounced save queue, file actions, sharing, Drive media store, user-data sync. |
| `components/editor/drive/DriveUI.tsx` | Account badge, save status, File-menu items, Rename / Make a copy / New folder / Move dialogs, Drive thumbnails. |
| `components/editor/panels/ProjectsPanel.tsx` | Projects drawer: Designs and Trash tabs, breadcrumbs, folders, designs, row menus. |
| `app/view/[fileId]/page.tsx` | View-only route for a Drive design (`noindex`, `referrer: no-referrer`). |

## 2. Drive folder and file layout

All files are created by Easel, so the `drive.file` scope (per-file access to files this app created or opened) is enough. Easel finds its files by `appProperties`, not by name, so renaming or moving the root in Drive doesn't create a duplicate.

```
My Drive/
└── Easel Designs/                      folder        appProperties.easel = "root"
    ├── <Design title>                  application/vnd.easel.design+json
    │                                   appProperties: easel=design, schemaVersion=1, docId=<doc.id>
    │                                   contentHints.thumbnail: page 1 as PNG, 320 px
    ├── <Folder>/                       folder        easel=folder (nesting allowed)
    │   └── <Design title> …
    ├── Uploads/                        folder        easel=uploads
    │   └── <image file>                image/*       easel=media, w, h
    └── .easel/                         folder        easel=system
        ├── brand-kits.json             application/json  easel=settings, key=brand
        ├── recents.json                application/json  easel=settings, key=recents
        └── font-recents.json           application/json  easel=settings, key=fontRecents
```

- **Design file content**: the `EditorDocument` JSON exactly as `lib/schema.ts` defines it (`schemaVersion: 1`, no new fields), so it validates against `specs/document.schema.json` (unchanged in Batch 5). Images stay embedded as data URLs, so one file is the whole design and a shared link only needs that file.
- **Drive name and title**: the Drive name is the design title (control characters stripped, at most 200 characters, "Untitled design" if empty). Renaming in Drive wins on the next open.
- **Thumbnails**: sent as `contentHints.thumbnail` on the first save, on Ctrl+S, and at most every 30 s otherwise. Projects shows `thumbnailLink` (`referrerPolicy=no-referrer`) with an icon fallback. Rendering is limited to 8 s and never blocks a save.

## 3. Session and token handling

| State | Meaning | UI |
|---|---|---|
| `unconfigured` | No valid OAuth client id | "Sign in" disabled, with a tooltip. Projects says designs stay in this browser. No request goes to Google. |
| `signedOut` | No session or hint | "Sign in" button. File menu: "Sign in to save to Google Drive…" |
| `connecting` | Popup open, or `about` / root provisioning in flight | Disabled "Connecting" (same width) |
| `signedIn` | Valid token | Initials avatar opens the account card (Open Projects, Use another account, Sign out) |
| `expired` | Hint present but no usable token | Amber "Reconnect" ("Reconnect Google Drive as …"). Status: "Saved in this browser · reconnect" |

- Access token: `sessionStorage["easel:drive:session:v1"] = {accessToken, expiresAt, scope}`. It is treated as expired 60 s early and is **never** written to localStorage, the document, Drive, logs or URLs.
- Account hint: `localStorage["easel:drive:account:v1"] = {email, name}`, used only as `login_hint` and for the Reconnect label.
- Binding: `localStorage["easel:drive:binding:v1"] = {docId, fileId, folderId, email}` restores "this tab's design is that Drive file" after a reload. It is dropped when the account differs or the doc id changes.
- Refresh: a 401 triggers one silent `requestAccessToken({prompt: ""})`. If that fails, the state becomes `expired` and the media store falls back to local.
- Sign-out flushes the pending save (up to 4 s), revokes the token through GIS, clears the session, binding and hint, and switches the media store back to local. The open design stays in this browser.
- Configuration (`app/.env.local`, git-ignored; template in `app/.env.example`):
  - `NEXT_PUBLIC_GOOGLE_CLIENT_ID` is a Web OAuth client. Every origin used (e.g. `http://localhost:3000`, `http://localhost:3101`) must be listed as an authorised JavaScript origin. The client **secret** is never used: the GIS token model is browser-only.
  - `NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN` (optional, e.g. `kahanievents.in`) is sent as the GIS `hd` hint, so the chooser offers that domain's accounts. After sign-in, `about.user.emailAddress` is checked: another account gets "Easel is for @<domain> accounts…". Its token is revoked, and nothing is read or written in its Drive. Sign in, the Projects card and the tooltip name the domain. **This is UX only.** The real enforcement is the OAuth consent screen's *Internal* user type in Google Cloud, which lets only that Workspace organisation's accounts sign in.
  - `NEXT_PUBLIC_GOOGLE_API_KEY` is optional, restricted to the Drive API and the site's referrer, and is used only to read files shared as "Anyone with the link".
  - Runtime `window.__EASEL_GOOGLE__ = {clientId, apiKey, domain}` replaces the build-time values as a whole (`{}` = not configured). The smoke test uses this to stay hermetic when a real client id is built in.
- GIS options are the documented ones: `login_hint` preselects the remembered account on Reconnect and silent refresh, and `hd` limits the chooser to the domain.

## 4. Interaction contracts

### 4.1 Sign-in and root
1. Sign in opens the GIS popup (`select_account`, or `login_hint` when reconnecting) and calls `about.get(user)`.
2. `ensureRoot()` finds the folder with `easel=root`, or creates `Easel Designs`. `Uploads/` and `.easel/` are created lazily.
3. The open design is saved at once if it is bound or has content. Brand kits, recents and font recents are pulled and merged. The Uploads list loads.
4. Nothing here creates an undo step (`useDrive` is outside zundo, and `loadDocument` resets history only when a file is opened).

### 4.2 Save and autosave
- Every `doc` change while signed in schedules a save 1.5 s later. Saves are serialised: a change during a save triggers exactly one more. An unchanged document sends no request.
- An empty, unbound design is not uploaded, except by Ctrl+S or New design, which force a save.
- `Ctrl/Cmd+S` saves immediately with a thumbnail (it also works from text fields and prevents the browser dialog).
- Status (fixed 200 px slot, no top-bar shift): "Saving to Drive…" → "Saved to Drive". "Offline · saved in this browser" retries on the `online` event. "Not saved to Drive" shows the error in the tooltip.
- A 404 on update (file deleted elsewhere) creates a new file and rebinds to it.
- `beforeunload` warns only while a Drive save is pending. `useLocalAutosave` keeps writing the browser copy in every state.

### 4.3 File menu (signed in)
Save to Drive (Ctrl+S) · Make a copy… · Rename… · Move to folder… · Open from Drive… (opens Projects) · Move to trash.
Signed out, the File menu shows a single "Sign in to save to Google Drive…" / "Reconnect Google Drive" / "Save to Google Drive (not configured)" item. New, Import and Export are unchanged.

### 4.4 Projects drawer
- The Home button and "Open from Drive…" open the Projects tab. Breadcrumbs start at `Easel Designs`. Folders are listed first (by name), then designs (most recently modified first). Rows are a fixed 56 px tall.
- **New design** saves the current design, starts a blank one and creates it in the current folder. **New folder** asks for a name.
- Row menus:
  - Design: Open · Rename… · Make a copy · Move to folder… · Move to trash.
  - Folder: Open · Rename… · Move to folder… · Move to trash (asks to confirm).
- **Open** saves the current design first, then loads the Drive file (validated; the Drive name wins) with a fresh undo history.
- **Rename** of the open design is `setTitle`, so it is **one undo step**, and the autosave renames the file. Other files are renamed with a metadata PATCH.
- **Make a copy** (row) uses `files.copy` in the same folder as "Copy of …". **Make a copy…** (File) is Save As: a new document id, saved as a new file in the current folder, and the editor switches to it.
- **Move to folder…** shows a radio tree from the root (excluding the folder itself), can create a subfolder in the selected folder, and moves with `addParents` / `removeParents` (single parent kept). Moving a folder into itself is refused.
- **Trash** sets `trashed: true`; children of a trashed folder are trashed implicitly. Trashing the open design unbinds it, and editing continues in this browser. Further edits save it as a new Drive file.
- **Trash tab** lists explicitly trashed designs and folders with **Restore** and **Delete forever** (asks to confirm; `files.delete`).

### 4.5 Uploads and media
- With a Drive session, the media store uploads each picked or dropped image (after the local validation and SVG sanitising) to `Uploads/` with `w`/`h` app properties. If the upload fails, the image stays local and the error is shown.
- "In your Drive" lists `Uploads/`. A tile downloads the file, re-validates it through the local store and inserts it like any upload (frame or grid fill rules apply).
- The canvas keeps data URLs, so designs stay self-contained for export, `/view` and offline use.

### 4.6 Brand Kits, recents and font recents
- Pull (sign-in, and tab focus at most every 60 s): read `.easel/*.json`, merge with local data, apply locally without an undo step, and write back if the merge differs or the file is missing.
  - Brand kits: per-kit last writer wins by `updatedAt`, and the active kit is kept. A fresh browser's untouched starter kit is dropped, so kits don't pile up.
  - Recents: local order first, de-duplicated, capped.
  - Font recents: the same rule.
- Push (2 s after a local change): the local list is authoritative, so deleting a kit or clearing recents sticks.

### 4.7 Share and view links
- The Share popover, signed in, saves first and then shows **Share with people**:
  - Add by email, with "Can view" (`reader`) or "Can edit" (`writer`). Google sends the notification email.
  - "People with access" list with Remove (the owner can't be removed).
  - **General access**: "Restricted: only people added" or "Anyone with the link can view" (`anyone` / `reader` permission).
- "Copy view-only link" and the View-only tile give `/view/<fileId>`. Signed out, they still give the local preview snapshot from Batch 4.
- `/view/<fileId>`:
  - With this tab's session, the file is read with the token. Without one, it is read with the API key, which only works for "Anyone with the link".
  - Unknown or restricted files show "This design isn't shared with you…". Invalid ids show "isn't valid". With no API key and no session, the page says to sign in.
  - The page is `noindex` and `no-referrer`, and the content is zod-validated before render.

## 5. Error states

| Kind | Trigger | Behaviour |
|---|---|---|
| offline | `fetch` throws or `navigator.onLine` is false | Status shows "Offline · saved in this browser". Retries on `online`. No sign-out. |
| auth | 401 after one silent refresh, or refresh denied | `expired`, Reconnect badge, media store local, edits kept locally |
| permission | 403 (not rate limited) | Message in the panel or dialog `role="alert"`. The action is not retried. |
| notFound | 404 | On save: recreate and rebind. On open: "no longer exists or isn't shared". On view: the isn't-shared message. |
| rateLimit / server | 429, 5xx | Up to 3 retries with backoff, then "Google Drive is busy…" |
| invalid | Bad JSON or schema, bad email, illegal move | Clear message. Nothing is written. |
| scope | The user unticks Drive access in the consent screen | "Easel needs permission to see and save the files it creates in your Google Drive…". Stays signed out. |
| popup | Closed or blocked | A message next to Sign in. Stays signed out. |

## 6. Verification

- `tests/batch5.test.ts` (25 tests) runs against `scripts/fake-drive.mjs`, an in-memory Drive v3 (files, q subset, multipart, copy, trash cascade, permissions, API-key access for public files) plus a fake GIS script. It covers:
  - client retries, refresh and error kinds
  - root provisioning and reuse
  - design CRUD, folders, move, trash and restore, copy, delete
  - settings and media layout
  - brand / recents / font merges, deletions that stick, and starter-kit de-duplication
  - session expiry and scope checks, token only in sessionStorage
  - `/view` token, API-key and error paths
  - the runtime end to end: sign-in, autosave queue, open, rename as one undo step, Save As, trash unbinding, offline catch-up, silent refresh, the expired state, sharing, and brand pull with no undo step
  - schemaVersion 1, and no Supabase in dependencies or source
- `scripts/smoke.mjs` R0–R18 (43 checks) route `accounts.google.com/gsi/client` and `www.googleapis.com` to the same fake inside Playwright. They cover:
  - the unconfigured and signed-out states
  - sign-in, root, autosave and Ctrl+S
  - Projects: New folder, Move with a new subfolder, breadcrumbs, Rename (one undo step), Make a copy, Open, New design, Trash / Restore / Delete forever
  - Drive uploads, and brand sync across two browsers
  - Share (people, general access, link) and `/view/<fileId>` signed out, both public and restricted
  - offline, expired and Reconnect; Projects drawer stability; sign-out cleanup
- `drawer-jitter.mjs`: all STABLE.

## 7. Not done / limits

- **No Google Picker**: with `drive.file`, Easel can only see files it created (or that were opened with it). Designs uploaded to Drive by hand or created by other apps are invisible.
- **Collaborators**: people added with "Can edit" can open the file in Drive, but Easel can read it for them only after they open it through Easel or the Picker (a `drive.file` limit). The `/view` link works for them only when General access is "Anyone with the link" (API-key path).
- **No real-time co-editing or conflict detection**: the last writer wins per design file. There is no revision browser (Drive keeps revisions natively).
- Comments and notes are persisted inside the design file (as in Batch 4A), not as Drive comments.
- The uploaded-font library is not synced, only the recently used fonts.
- Thumbnails depend on Drive processing `contentHints`. Projects falls back to an icon.
- No shared drives (`supportsAllDrives` isn't set), and there is no folder-level sharing UI.
- Real Google endpoints were not exercised in this environment (no OAuth client provisioned). All verification uses the in-memory fake, which follows Drive v3 semantics for the calls Easel makes.
