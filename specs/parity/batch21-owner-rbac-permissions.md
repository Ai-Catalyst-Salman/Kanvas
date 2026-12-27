# Batch 21: strict Owner / Editor / Viewer RBAC (B21-STRICT-OWNER-RBAC-SHARING-PERMISSIONS)

## Rule (fail-closed)
- `lib/drive/rbac.ts` `resolveFileAccessRole(meta, sessionEmail)`:
  - **owner**: `ownedByMe === true`, or the verified company session email is in `owners[].emailAddress` (case-insensitive);
  - **editor**: otherwise `capabilities.canEdit === true`;
  - **viewer**: everything else (null, missing, malformed or wrongly typed metadata).
- Every Drive file request (`FILE_FIELDS`) asks for `ownedByMe,owners(emailAddress,displayName),capabilities(canEdit,canCopy,canShare,canDelete)`.
- `activeRoleOf(store)`: a local draft = owner; while `?file=<id>` loads (`opening`) = viewer; a bound file with an unknown role = viewer.

| Role | Edit canvas and save | Add / Remove / General access | Delete file | Direct `/?file=<id>` |
|---|---|---|---|---|
| Owner | Yes | Yes (company emails only, B20) | Yes | Opens in the editor |
| Editor | Yes (autosave to the shared file) | No: read-only list and note | No | Opens in the editor |
| Viewer | Never (0 PATCH) | No | No | `router.replace("/view/<id>")`, 0 writes |

## Service-layer guards (`components/editor/drive/driveRuntime.ts`)
- `requireOwner(fileId)` runs before any mutating request in `addPerson`, `removePermission`, `setLinkAccess`, `trashFile` and `deleteForever`.
  - A non-owner gets `DriveError("notOwner", "Only the design owner can manage sharing or delete this file.")`.
  - The open design uses its known role (no request); any other file (Home / Projects) costs one metadata GET; while a design is opening, it is always refused.
- `runSave`:
  - writes nothing while `opening`;
  - for the bound design, `ensureActiveRole()` resolves an unknown role with one GET (e.g. after a reload restored the binding);
  - a viewer aborts with 0 requests and `syncError` "You can view this design but not edit it…".
- `openDesign(fileId)` sets `opening`, then resolves the role:
  - **viewer**: never loads into the editor, never binds, sets `viewOnly`;
  - **owner / editor**: binds and stores `access`.
- `ensureSavedForSharing`, `saveAs` and new files are noted as owner. Sign-out, refusal and account switch reset `access`, `opening` and `viewOnly`.

## UI
- **`SharePopover.tsx` (`DriveShare`):** `owner = activeRoleOf(...) === "owner"`.
  - The owner gets Add people, the role select, Remove on non-owner rows only, and the General access dropdown.
  - Everyone else gets a plain "People with access" list, a read-only access label (`data-share-access-readonly`) and the note (`data-share-owner-only`) "Only the design owner can manage sharing and remove people."
  - Copy view-only link, Download, Present, PowerPoint and Backup JSON are unchanged.
- **`Editor.tsx`:** a `viewOnly` id → `router.replace("/view/" + encodeURIComponent(id))`.
  - A `?file=` link this account can't open with the editor's access (notFound / permission) also goes to `/view/<id>`, which has its own read-only sign-in.
- **Delete is disabled for non-owned files** (and refused by the runtime anyway): Home cards (`owned` from `ownedByMe`), Projects "Move to trash" / "Delete forever" (`canDeleteListed`), File menu "Move to trash".
- `/view/[id]`, `/login`, editor layout, BG Remover and templates are untouched (the `/view` redesign is reserved for B22).

## Harness
- `scripts/fake-drive.mjs` `view(f, fields)` honours the requested `fields` on get, list, create, update and copy. It returns `ownedByMe`, `owners`, `capabilities.canShare` (owner / writer) and `capabilities.canDelete` (owner only).
- Files the harness user creates are `ownedByMe: true`, so existing smoke owner flows resolve `test.user@kahanievents.in` as owner.

## Tests
- `tests/batch21-owner-rbac-permissions.test.ts` (26) covers:
  - the resolver matrix and malformed metadata, `activeRoleOf`, and the request fields;
  - owner add / remove / General access / trash, and the role GET after a reload;
  - editor open and autosave; editor (and non-open) admin and delete refused with 0 writes;
  - viewer open (not loaded, not bound) and viewer save with 0 requests; fail-closed while loading;
  - the Share popover per role, Home ownership, and UI wiring.
- Mutations caught (5/5): Share owner gate; `removePermission` check; viewer redirect guard; resolver `canEdit` truthy; viewer save guard.
- Smoke:
  - B21-0: owner gets full admin;
  - B21-1: editor autosaves;
  - B21-2: editor Share is read-only, with 0 permission writes;
  - B21-3: viewer `/?file=` → `/view/<id>` with 0 writes.
