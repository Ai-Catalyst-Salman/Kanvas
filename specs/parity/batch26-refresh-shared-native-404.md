# Batch 26: F5 keeps the session, one-click shared "Can edit", native Drive files, branded 404

Ledger: `B26-REFRESH-SESSION-SHARED-EDIT-NATIVE-DRIVE-404`. Tests: `app/tests/batch26-refresh-shared-native-404.test.ts`.

## 1. Shared "Can edit" opens in one click
- Sign-in asks for `drive.file drive openid email` (`drive` covers Shared with me): no second popup to edit.
- `openSharedDesign`:
  - Can view: `/view/<id>`, always, even when `drive` is granted.
  - Can edit with `drive`: opens in the editor as "editor" (Share read-only, no Delete; Batch 21 rules).
  - Legacy session without `drive`: the in-click GIS upgrade first. If that popup is blocked or GIS is
    missing, a same-tab Google sign-in that returns to `/?file=<id>` (state-checked).
- On `/`, the address follows the open Drive design (`/?file=<id>`, `history.replaceState`); Home drops it.

## 2. F5 keeps the session (`/api/auth/session`, `lib/server/authSession.ts`)
- **Minting (POST):**
  - `{accessToken, expiresAt, scopes}` → Google `userinfo` server-side → `isAllowedWorkspaceIdentity`
    (verified, `hd === "kahanievents.in"`, exact company address), then the cookie is minted.
  - Responses: 403 `NOT_WORKSPACE` (Gmail, unverified, missing hd); 401 when Google refuses the token.
    Body ≤ 8 KB, JSON only; 30/min per client.
- **Cookie:** `kanvas_session=v1.<b64url(iv12|tag16|AES-256-GCM ct)>; Path=/; HttpOnly; SameSite=Lax; Max-Age`,
  plus `Secure` on HTTPS / `VERCEL=1`. Max-Age is clamped to the token's lifetime, at most 1 h. AAD `kanvas_session.v1`.
- **Key:** SHA-256 of `AUTH_SESSION_SECRET` (≥ 32 chars, server-only); local dev / test without it: a random
  per-process key; Vercel without it: no cookie (`{persisted:false, mode:"hint_fallback"}`). Never `NEXT_PUBLIC_*`.
- **GET:** `{authenticated, session}` only for a valid, untampered, unexpired company session; anything else
  clears the cookie. **DELETE:** `Max-Age=0`. Every answer is `private, no-store`, `nosniff`, `Vary: Cookie`.
- **Same-origin only (403 otherwise):** `Sec-Fetch-Site`, `Origin` = host, and header `x-kanvas-session: 1`.
  No `export const runtime`.
- **Browser (`lib/drive/persist.ts`):** `connect` POSTs in the background; the token stays in memory only;
  sessionStorage holds only the hint `{email, ts}` (12 h).
- **AuthGate before /login:**
  - Shows "Restoring your session…" (`[data-auth-restoring]`, reduced-motion safe) and calls
    `restorePersistedSession()`, which re-runs every identity check. Any mismatch destroys the cookie.
  - With no cookie but a hint: one silent same-tab sign-in (`prompt=none`, `login_hint`, state-checked,
    2-minute guard), back to the same path. A silent error returns to /login with no notice and clears the hint.
- **Sign-out:** revoke plus DELETE (awaited), clears the hint, then /login. F5, Back and reopening `/` stay on /login.
- `/view/<id>` restores the same way.

## 3. Native Drive files (no more "Type: Unknown")
- The editable `application/vnd.easel.design+json` file is created in `<folder>/.easel/`:
  - for Easel Designs, that is the existing system folder `.easel`;
  - for other folders, a lazy `.easel` with `{easel:"source"}`, hidden everywhere;
  - `appProperties.kanvasFolder` names the visible folder (`visibleFolderOf`).
- Legacy files saved in the folder itself are still listed and opened. Move, trash, restore and delete follow
  the native copy.
- **The native file goes in the visible folder:** `<Title>.pptx` for presentations (16:9 ±0.05, 4:3, any deck
  preset, any page count), `<Title>.png` for a one-page social post or story, `<Title>.pdf` otherwise; never `.pptx.pptx`.
  - appProperties `{easel:"companion", kanvasCompanion:"true", kanvasSourceId, kanvasType}`; updated in place, one per design.
- **Upload:** binary `multipart/related` (Blob parts). `saveCompanion` checks the magic bytes
  (`PK\x03\x04`, `%PDF-`, `\x89PNG`) before uploading.
- **Fake Drive is stricter:** it refuses bad framing, a non-JSON metadata part, or a native file whose bytes
  are wrong (e.g. UTF-8 mangled).
- **Sync:** first save 1.5 s; every save 4 s debounce (then an idle moment); Ctrl+S / Save / Share at once; retries 10 s, 30 s.
- Share mirrors permissions onto the native file without sending an email.
- **Status (never silent):** `useDrive.native`; the TopBar tooltip reads "Saved to Easel Designs (PPTX synced)",
  "(PPTX sync retrying… why)" or "(… failed — press Ctrl+S to retry)". The line keeps its fixed 200 px width.

## 4. Branded 404 (`app/not-found.tsx`, `components/NotFoundRedirect.tsx`)
- Real HTTP 404, `noindex`.
- Look: `#f4f5f8` backdrop, a white card under a `from-violet-700 to-indigo-600` bar,
  `/brand/kanvas-logo.png`, a `404` pill, the heading "This page doesn't exist".
- "Redirecting to Kanvas Home in 3s…", then `router.replace("/")`.
- Buttons: Go to Kanvas Home, Stay here (cancels the countdown), Go back. No animation; 0 px overflow at 375 and 1440.

## Deploy
- Vercel → Settings → Environment Variables: `AUTH_SESSION_SECRET` = at least 32 random characters
  (e.g. `openssl rand -base64 48`), Production + Preview.
- Without it, F5 falls back to the silent `prompt=none` sign-in (one Google redirect, no popup).
