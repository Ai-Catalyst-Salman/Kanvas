# Batch 19: end-to-end sharing, Back/Forward lock, sign-out confirmation (B19-SHARING-END-TO-END-HISTORY-GUARD-SIGNOUT-CONFIRM)

## Why /view/<id> was a dead end
- Tokens are memory-only (B17), so a link opened in a new tab always starts signed out.
- The viewer had two paths, both closed in practice:
  - the browser API key, which is optional (`NEXT_PUBLIC_GOOGLE_API_KEY`); without it, the page showed "Sign in to Kanvas…" with no button;
  - the signed-in path, which used `drive.file`. That scope only covers files Kanvas created, so a design shared *to* `mis@` by `salman.shaikh@` came back as 404.

## Fix: `/view/<id>` (`components/viewer/SharedDesignView.tsx` + `lib/sharedDesign.ts`)
- **A. Signed in (this tab).**
  - Drive `files.get` reads `capabilities(canEdit, canCopy)` and downloads with the viewer's own token.
- **B. Signed out.**
  - First the API key, if one is configured.
  - Otherwise `GET /api/share/view?id=` renders the design read-only with no login. Multi-page, zoom/fit and Present work; the header wraps at 375 px.
- **C. Not public.** A card: "Sign in to view this shared design" / "This design is private. Sign in with your @kahanievents.in Google account that has access."
  - "Sign in with Google" opens the GIS popup on the click's tick and asks for `drive.readonly`.
  - "Pop-up blocked on laptop? Sign in in this tab" uses the B18 redirect with `next=/view/<id>`. It lands back on `/view/<id>` with the design.
- **D. Signed in, no access.** "Signed in as <email> — ask the owner to share this design with you, or switch accounts", plus Switch account / Open Kanvas.
  - If only `drive.file` was granted, a one-time "Continue with Google" asks for `drive.readonly` instead.
- **E. Roles.**
  - **Can edit:** "Edit in Kanvas" asks for `drive` on that click (same verified account; anything else is revoked), then opens `/?file=<id>`. The editor opens that file and autosaves back to it.
  - **Can view:** read-only, plus "Make a copy to my Drive" (a new file of the viewer's own, covered by `drive.file`).
- **Honest scopes.**
  - The base sign-in (`/login`) still asks only for `drive.file openid email`.
  - `drive.readonly` is requested only from `/view`; `drive` only on "Edit in Kanvas".
  - `drive.readonly` can't write (tested), so "Can edit" never silently fails.
- **Google Cloud Console.** On the OAuth consent screen → Data Access, add `https://www.googleapis.com/auth/drive.readonly` and `https://www.googleapis.com/auth/drive` (both restricted).
  - Internal (Workspace) apps need no Google verification.
  - Existing users see a one-time consent prompt the first time `/view` or "Edit in Kanvas" asks.
  - Redirect URIs are unchanged (`…/login`).
- **SharePopover.**
  - "Copy view-only link" saves to Drive first, copies `${origin}/view/<id>`, and the button shows "Copied!".
  - Adding a person calls the Drive Permissions API (Google sends the email). The result shows Can view / Can edit, and the list is re-read from Drive.
  - General access shows an explicit result. An out-of-domain address gets an honest note.

## Public share proxy (`app/api/share/view/route.ts` → `lib/server/shareView.ts`)
- `id` must match `/^[A-Za-z0-9_-]{1,128}$/`, exactly once; otherwise 400.
- Upstream is only `https://drive.google.com/uc?export=download&id=<id>`.
- Redirects are followed manually, at most 3 hops. Each hop must be HTTPS on the default port, with no userinfo, on `drive.google.com`, `drive.usercontent.google.com` or `*.googleusercontent.com`.
  - Private, loopback and metadata addresses (`isBlockedHost`), other sites and `http:` get 403 before any request.
- A hop to `accounts.google.com`, a 401/403, an HTML content type, or an HTML-looking body all return 403 `{ code, error: "AUTH_REQUIRED" }`. Google's HTML is never relayed.
- Limits: streamed 4 MB cap → 413; 10 s `AbortSignal.timeout`; `RateLimiter` 60/min per client → 429 + Retry-After; `InFlightLimiter` 16 → 503; cross-site → 403; query > 512 chars → 414.
- Every response carries `Cache-Control: private, no-store`, `nosniff` and CORP `same-origin`. Errors are bare `{ code, error }`.
- Validation (an invalid document → 422):
  - `safeJsonParse` drops `__proto__`, `constructor` and `prototype`;
  - `schemaVersion: 1`, the zod `DocumentSchema`, and the image-src allow-list;
  - `lib/server/shareMarkup.ts` tokenizers scrub every `html` (editor tag/style allow-list) and `markup` (SVG allow-list; no `on*`, script, `foreignObject`, animation, external `href`, `javascript:`/`data:`/`url(` except `url(#id)`).
  - The browser runs DOMPurify again in `parseDocument`.
- The server holds no Google credentials, so a private file can never be served from here.

## Back / Forward lock (`lib/historyGuard.ts`)
- On signed-in `/`, `AuthGate` pushes a same-URL guard entry that copies Next's `__NA` state. Every `popstate` re-pushes it, so Back and Forward stay on `/` and never reach `/login` or accounts.google.com.
- The lock is released when the gate closes, before `router.replace("/login?signedOut=1")`.
- `/login?signedOut=1` holds the same lock, so Back stays on `/login`.
- `/login` when signed in never renders the form: it shows "Opening Kanvas…" and calls `router.replace(next)` on mount, `popstate` and `pageshow`.

## Sign-out confirmation (`components/editor/drive/SignOutDialog.tsx`)
- The account card's "Sign out" only opens "Sign out of Kanvas?". The dialog is centred, `max-w-[calc(100vw-24px)]`, with backdrop blur and a focus trap; focus returns on close.
- It shows the email and "All changes are saved to Google Drive." or "You have unsaved changes — signing out now will save or discard pending edits."
- Cancel, Esc and a backdrop click keep the session. Only the destructive "Sign out" releases the lock and runs `signOut()` (revoke + wipe) → `/login`.
- "Use another account" with unsaved Drive changes asks first ("Use another account?"); its confirm click opens the chooser on its own tick.

## Verification
- **Unit tests:** `tests/batch19-sharing-history-signout.test.ts` (35).
- **Mutations caught:** M1 SSRF hop check, M2 id guard, M3 confirmation gate, M4 back guard, M5 HTML wall.
- **Smoke:** B19-0..9. The proxy's Google upstream is faked in-process by the harness-only preload `scripts/fake-share-upstream.mjs` (`NODE_OPTIONS=--import`), so no request ever reaches Google.
