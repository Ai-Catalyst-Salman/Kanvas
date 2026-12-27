# Batch 20: fail-closed @kahanievents.in lock (B20-IRONCLAD-WORKSPACE-DOMAIN-LOCK)

## Incident
- A personal `shaikhsalman742292@gmail.com` account got into the sign-in / share flow of `kanvas-kahani.vercel.app`.
- Share also accepted that address as a collaborator.

## Forensic findings (B19 code)
1. **Share accepted any address.** B19's `addPerson` / `createPermission` only checked the email *format*. An outside address was added (Google emailed them) with an informational note. This is the confirmed root cause of the collaborator incident.
2. **The domain could be configured away.** `googleConfig()` accepted any syntactically valid `NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN` or `window.__EASEL_GOOGLE__.domain` (e.g. `gmail.com`). Such a value turned the lock off, and every check then compared against it.
3. **A missing `hd` claim was accepted.** `verifyIdentity` checked `hd` only when present.
   - Personal Gmail accounts have no `hd`.
   - Neither does a consumer Google account registered with a company address. That account passed every check (verified, `@kahanievents.in`, same Drive email).
4. **The token was stored before the identity check.** `connect()` called `saveSession(s)` before the identity check. For the length of the check, `readSession()` (used by the /view helpers) returned an unverified token.
5. **The "Edit in Kanvas" upgrade skipped the Drive check.** `grantScopes` verified userinfo against the previous Drive email, not the new token's own Drive account.
- **Google side:** a Gmail account reaching the consent screen means the OAuth client's Audience is "External". With Audience = Internal (Google Auth Platform → Audience), Google itself blocks non-Workspace accounts (`org_internal`) before Kanvas sees a token. Recommended. The checks below are fail-closed either way.

## Fixes
- **`lib/drive/config.ts`:**
  - `WORKSPACE_DOMAIN = "kahanievents.in"` is a constant. The env value and the runtime `domain` are no longer read (`""`, `*`, `any`, `gmail.com` → kahanievents.in).
  - `normalizeEmail` and `isAllowedWorkspaceEmail` require an exact `@kahanievents.in` (no lookalikes, subdomains, whitespace or 2×`@`).
  - `isAllowedWorkspaceIdentity({ email, emailVerified, hd, driveEmail })` requires all four:
    - `email_verified === true` (the boolean);
    - a company email;
    - `hd` present and equal (case-insensitive);
    - a Drive account equal to that email.
  - `verifyIdentity` delegates to it. `inAllowedDomain` can only narrow.
  - `ACCESS_DENIED_MESSAGE` and `COMPANY_EMAIL_ONLY_MESSAGE` are the fixed texts.
- **`lib/drive/session.ts`:**
  - `saveSession(s, email)` (alias `setSession`) throws `ACCESS_DENIED_MESSAGE` and wipes the store for any non-company email or empty token.
  - `readSession()` drops a stored non-company session (defence in depth).
- **`driveRuntime.ts`:**
  - `connect()` keeps the token pending and stores it only after all four checks.
  - `grantScopes` checks the upgraded token's own userinfo and Drive `about`.
  - `sessionClient` / `hasSessionScope` use only the verified stored session.
  - `refuseAccount` revokes (GIS `revoke`, else the revoke endpoint), tears down, and shows the fixed access-denied message.
  - `addPerson` refuses non-company addresses.
- **`lib/drive/client.ts`:** `createPermission` refuses, before any request:
  - a user or group outside `@kahanievents.in`;
  - a domain grant for any other domain;
  - an anyone-permission carrying an email.
- **`AuthGate.tsx`:** the gate opens only if the stored session email equals the signed-in Drive user's company email. A lost session keeps the editor only for a company account.
- **`SharePopover.tsx`:** an inline `role="alert"` reads "Only @kahanievents.in company emails can be added." The Share button is disabled and submit sends nothing.
- **Covered paths:** every token path goes through these checks — GIS popup, same-tab redirect (`signInWithSession` → `connect`), /view sign-in, Edit in Kanvas, Use another account.

## Tests
- **Fixtures:** the shared harness account is now `test.user@kahanievents.in` (was `example.com`, a domain the lock now refuses).
- **Updated B5/B17 expectations:** the B17 matrix had accepted a missing `hd` / missing Drive email (finding 3). B5 had read a configurable domain (finding 2). Both now assert the stricter rule.
- **New file:** `tests/batch20-workspace-domain-lock.test.ts` (59).
- **Mutations:** M1 `hd` optional, M2 `setSession` guard, M3 `createPermission` guard, M4 AuthGate invariant, M5 Gmail allowed → all caught.
