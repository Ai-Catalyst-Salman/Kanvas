# Batch 18: laptop sign-in fallback, 3D /login, responsive Kanvas (B18-LAPTOP-OAUTH-FALLBACK-3D-LOGIN-RESPONSIVE)

## Laptop sign-in: why the popup still fails, and the fix
- GIS's token client (`initTokenClient`) can only open a popup. B17 already calls `requestAccessToken` on the click's own tick, which is why mobile and stock desktop Chrome work.
- Desktop profiles with blocking extensions, enterprise pop-up policy or blockers still refuse `window.open`. GIS then reports `popup_failed_to_open`; the auth code has no further trigger to fix.
- Primary path unchanged: the 1-click GIS popup.
- Fallback (`lib/drive/redirect.ts`): same-tab OAuth 2.0 implicit grant to `https://accounts.google.com/o/oauth2/v2/auth`, with:
  - `response_type=token`, `redirect_uri=${origin}/login`;
  - the same scopes (`drive.file openid email`), `include_granted_scopes=true`, `hd`, `prompt=select_account`;
  - a 32-byte `crypto.getRandomValues` base64url `state`.
- Only `{ state, next, ts }` goes to `sessionStorage` for the hop. It has a 10-minute TTL and is deleted on first read.
- The fallback starts automatically after `popup_failed_to_open`, or from the link "Pop-up blocked on laptop? Sign in in this tab". It needs no GIS script, so it also covers a GIS load failure.
- Return: `OAUTH_RETURN_SCRIPT` is an inline `<script>` in the root layout `<head>`.
  - It runs during HTML parse, before Next.js seeds its router from `location.href`. That ordering matters: Next copies the URL, fragment included, into `canonicalUrl` and writes it back with `replaceState`.
  - It moves the fragment to a non-enumerable in-memory slot and calls `history.replaceState(null, "", "/login")`.
- `takeRedirectCallback()` (module load of `ClientLogin.tsx`) then checks the response:
  - the state is read and deleted, then compared in constant time;
  - missing, mismatched, short, expired or future records are rejected without using the token (OAuth login CSRF);
  - error responses, odd token characters, a non-Bearer `token_type` and a missing `drive.file` grant are rejected;
  - `expires_in` is capped at 24 h, and `next` is re-sanitised.
- `signInWithSession()` sends the token through the same `connect()` as the popup:
  - Drive `about`, then verified userinfo: `email_verified`, exact `@domain`, `hd`, same Drive account;
  - revoke on any mismatch;
  - memory-only token, then `router.replace(next)`.
- Google Cloud Console needs both entries:
  - Authorised JavaScript origins: `https://kanvas-kahani.vercel.app`;
  - Authorised redirect URIs: `https://kanvas-kahani.vercel.app/login`.
  - `/login` diagnostics print both and explain `redirect_uri_mismatch`.

## 3D /login ("Floating 3D Design Studio")
- Obsidian base (`#09090f` to `#111022`), a breathing violet, gold and indigo aurora (transform-only), and a perspective dot-grid floor.
- From 1024 px: a 54/46 split. Left is a `perspective: 1200px` / `preserve-3d` scene with layers at `translateZ` 20–75 px:
  - artboard with gold frame and shimmer, palette pill, `Aa` tile, "Drive Sync · 87 Studio Templates" pill, gliding cursor.
- Right is a frosted card (`backdrop-filter: blur(20px)`): Google-mark primary button with sheen, the same-tab link, the alert slot, and "Memory-only session · Drive files private to your Workspace".
- Pointer tilt: ±8°, writes two CSS variables once per rAF; off for `prefers-reduced-motion`, coarse pointers and widths under 1024 px. The CSS reduced-motion block stops every animation.
- 0 packages added. Classes `.kv-*` in `app/globals.css`. Under 1024 px the scene becomes a scaled header strip above the full-width card.
- No offline or guest path. Offline banner unchanged; both sign-in actions are disabled offline.

## Responsive editor (desktop >= 1280 px unchanged)
- Hooks are `data-kv-*` attributes. Every rule sits in `max-width` media queries under 1280 px; a test parses `globals.css` to enforce this.
- Present and Share got `aria-label`s equal to their visible text (same accessible names).
- 1024–1279 px: save status shows its icon only; title is `min-w-0` and at most 160 px; the wide Brand panel is capped at `max(340px, 34vw)`.
- 768–1023 px:
  - 64 px rail; the panel floats over the canvas (absolute, shadow), and a tap outside closes it;
  - Present shows its icon only; the account badge is compact;
  - popovers capped at `calc(100vw - 24px)` / `85dvh`.
- Under 768 px:
  - the rail becomes a fixed, scrollable bottom dock (56–60 px targets, `env(safe-area-inset-bottom)`, `viewport-fit=cover`);
  - the panel becomes a 60dvh slide-up sheet with a handle and a × button, closed on first load and on a tap outside;
  - the header keeps the Kanvas mark, Home, File, Undo/Redo, Share (icon) and Account;
  - File menu and Share/Account popovers are pinned inside 8 px gutters; modals are capped at `calc(100vw - 24px)` / `85dvh`.
- `Stage` re-fits on window resize or rotation only under 1280 px.

## Verification (127.0.0.1:3101)
- `tsc` 0; `eslint` 0/0; vitest 848/849 (+32 in `tests/batch18-oauth-fallback-3d-login-responsive.test.ts`).
  - The 1 failure is the pre-existing batch10 race "3D catalogue items insert as images": whether a lazy 3D-pack chunk loaded first. It passes 42/42 in isolation; the code is untouched.
- Mutations M1 to M5 (scrub, CSRF state check, pre-hydration scrub, tablet rules leaking to desktop, token in the state record) turn 3, 3, 1, 1 and 2 tests red.
- Build: 0 `.map` in `.next/static`, 0 secrets, 0 Supabase. `/` is 568.4 / 176.4 KB (flat); `/login` is 571.1 / 177.7 KB (was 564.9 / 175.0).
- Jitter 261 STABLE, CLS 0. Smoke 586/586 (new B18-1..8): 0 console, 0 CSP, 0 unhandled.
  - B18-2 shows the first history write is `replaceState:/login` before DOMContentLoaded, and none ever contains the token.
- 4-viewport audit (375×812, 768×1024, 1024×768, 1440×900): `scrollWidth == innerWidth` on `/login`, the editor, Home and `/view`. Share fits at 375 (8–359 px).
  - 1440: page box 427/960 and panel 72/340, identical to before.

## Harness (no app bypass)
- `harness-auth.mjs`: `routeFakeOAuthRedirect`, a local 302 with `#access_token` plus `oauth2.googleapis.com/revoke`.
- `fake-drive.mjs`: GIS `popupBlocked` gives `popup_failed_to_open`.
- `lib/drive/redirect.ts` `redirectNav` lets jsdom observe the hop.
