import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 20 (B20-IRONCLAD-WORKSPACE-DOMAIN-LOCK): only verified
 * @kahanievents.in Workspace accounts can sign in, keep a session or be added
 * as collaborators. Every token path is attacked with a personal Gmail account
 * (incident: shaikhsalman742292@gmail.com), a consumer account registered with
 * a company address (no `hd`), lookalike domains and direct session injection.
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }));
vi.mock("@/components/viewer/Viewer", () => ({
  default: ({ source }: { source?: { id: string } }) => createElement("div", { "data-mock-viewer": source?.id ?? "" }),
}));

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import {
  ACCESS_DENIED_MESSAGE,
  COMPANY_EMAIL_ONLY_MESSAGE,
  DRIVE_FULL_SCOPE,
  DRIVE_READONLY_SCOPE,
  WORKSPACE_DOMAIN,
  googleConfig,
  inAllowedDomain,
  isAllowedWorkspaceEmail,
  isAllowedWorkspaceIdentity,
  normalizeEmail,
  verifyIdentity,
} from "@/lib/drive/config";
import { DriveClient, DriveError } from "@/lib/drive/client";
import { clearSession, readSession, saveSession, setSession } from "@/lib/drive/session";
import type { GoogleOAuth2 } from "@/lib/drive/auth";
import { REDIRECT_STATE_KEY, consumeRedirectCallback, redirectNav, startRedirectSignIn } from "@/lib/drive/redirect";
import * as rt from "@/components/editor/drive/driveRuntime";
import SharedDesignView from "@/components/viewer/SharedDesignView";
import { AuthGate } from "@/components/auth/AuthGate";
import { ShareButton } from "@/components/editor/SharePopover";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");
const GMAIL = "shaikhsalman742292@gmail.com";
const MIS = { displayName: "MIS", emailAddress: "mis@kahanievents.in" };
const ID = "1AbC_shared-Design_0042";
/** What Google's userinfo returns for a personal Gmail account: verified, and no `hd` claim at all. */
const GMAIL_INFO = { sub: "9", email: GMAIL, email_verified: true, name: "Personal" };

// ------------------------------------------------------------------ harness (fake GIS + fake Drive)

let fake: ReturnType<typeof createFakeDrive>;
let gisRevoked: string[];
let gisCalls: { scope: string; prompt?: string }[];
let nextToken: string | null;
const assigned: string[] = [];
const realAssign = redirectNav.assign;
/** Batch 26: every sign-in asks for `drive` (one-click Can edit), so the token /login gets is the "~rw" one. */
const LOGIN_TOKEN = `${FAKE_TOKEN}~rw`;

/** Batch 26: scopes unticked on Google's consent screen (granted = requested minus these), e.g. a pre-Batch-26 session without drive. */
let gisDecline: string[] = [];

function installGis() {
  gisRevoked = [];
  gisCalls = [];
  gisDecline = [];
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return {
        requestAccessToken(r) {
          gisCalls.push({ scope: cfg.scope, prompt: r?.prompt });
          const s = cfg.scope.split(" ").filter((x) => !gisDecline.includes(x));
          const tok = nextToken ?? FAKE_TOKEN + (s.includes(DRIVE_FULL_SCOPE) ? "~rw" : s.includes(DRIVE_READONLY_SCOPE) ? "~ro" : "");
          setTimeout(() => cfg.callback({ access_token: tok, expires_in: 3599, scope: s.join(" ") }), 0);
        },
      };
    },
    revoke(t, done) {
      gisRevoked.push(t);
      done?.();
    },
  };
  window.google = { accounts: { oauth2 } };
}
/** Become a personal Gmail account on the Google side (Drive profile + userinfo). */
function becomeGmail(info: object = GMAIL_INFO) {
  fake.user.emailAddress = GMAIL;
  fake.user.displayName = "Personal";
  fake.setUserInfo(info);
}
function expectRefused() {
  const d = useDrive.getState();
  expect(d.status).toBe("signedOut");
  expect(d.user).toBeNull();
  expect(d.hint).toBeNull();
  expect(d.authError).toBe(ACCESS_DENIED_MESSAGE);
  expect(readSession()).toBeNull();
  expect(rt.sessionClient()).toBeNull();
  expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(FAKE_TOKEN);
  expect(JSON.stringify({ ...localStorage })).not.toContain("gmail.com");
}
const flush = async (ms = 80) => {
  for (let i = 0; i < 10; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 10))));
};
let root: Root | null = null;
let host: HTMLDivElement;
function mount(el: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(el));
}
const btn = (re: RegExp, scope: ParentNode = document.body) => [...scope.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
function type(input: HTMLInputElement, value: string) {
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  act(() => {
    set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(async () => {
  fake = createFakeDrive({ user: { ...MIS } });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      // The /view proxy for a private design (Batch 19): Google answered with its sign-in wall.
      if (url.startsWith("/api/share/view")) return new Response(JSON.stringify({ code: "AUTH_REQUIRED", error: "AUTH_REQUIRED" }), { status: 403 });
      return fake.fetch(url, init);
    }),
  );
  nextToken = null;
  installGis();
  window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: WORKSPACE_DOMAIN };
  rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
  await rt.signOut();
  localStorage.clear();
  sessionStorage.clear();
  router.replace.mockClear();
  router.push.mockClear();
  assigned.length = 0;
  redirectNav.assign = (u: string) => void assigned.push(u);
  window.history.replaceState({}, "", "/");
  gisRevoked.length = 0;
});
afterEach(async () => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  await rt.signOut();
  redirectNav.assign = realAssign;
  vi.unstubAllGlobals();
  delete window.__EASEL_GOOGLE__;
  delete window.google;
  delete process.env.NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN;
  document.body.innerHTML = "";
});

// ------------------------------------------------------------------ 1. the rule

describe("isAllowedWorkspaceIdentity: all four checks, fail-closed", () => {
  const good = { email: "ana@kahanievents.in", emailVerified: true, hd: "kahanievents.in", driveEmail: "ana@kahanievents.in" };

  it("accepts only a verified @kahanievents.in identity with the Workspace hd claim and the same Drive account", () => {
    expect(isAllowedWorkspaceIdentity(good)).toEqual({ ok: true, email: "ana@kahanievents.in" });
    expect(isAllowedWorkspaceIdentity({ ...good, email: "Ana@KahaniEvents.IN", hd: "KAHANIEVENTS.IN", driveEmail: "ANA@kahanievents.in" })).toEqual({ ok: true, email: "ana@kahanievents.in" });
  });

  it.each([
    ["personal Gmail (incident account, no hd)", { email: GMAIL, hd: undefined, driveEmail: GMAIL }, "domain"],
    ["personal Gmail claiming the Workspace hd", { email: GMAIL, driveEmail: GMAIL }, "domain"],
    ["consumer Google account with a company address (no hd)", { hd: undefined }, "hd"],
    ["empty hd", { hd: "" }, "hd"],
    ["hd of gmail.com", { hd: "gmail.com" }, "hd"],
    ["hd of another Workspace", { hd: "evil.com" }, "hd"],
    ["hd lookalike", { hd: "kahanievents.in.evil.com" }, "hd"],
    ["hd not a string", { hd: ["kahanievents.in"] }, "hd"],
    ["email_verified false", { emailVerified: false }, "unverified"],
    ["email_verified as the string 'true'", { emailVerified: "true" }, "unverified"],
    ["email_verified missing", { emailVerified: undefined }, "unverified"],
    ["evil-kahanievents.in", { email: "user@evil-kahanievents.in", driveEmail: "user@evil-kahanievents.in" }, "domain"],
    ["kahanievents.in.evil.com", { email: "user@kahanievents.in.evil.com", driveEmail: "user@kahanievents.in.evil.com" }, "domain"],
    ["a subdomain", { email: "user@mail.kahanievents.in", driveEmail: "user@mail.kahanievents.in" }, "domain"],
    ["the domain as local part", { email: "kahanievents.in@gmail.com", driveEmail: "kahanievents.in@gmail.com" }, "domain"],
    ["empty email", { email: "" }, "no_email"],
    ["two @", { email: "a@gmail.com@kahanievents.in" }, "no_email"],
    ["trailing whitespace", { email: "ana@kahanievents.in " }, "no_email"],
    ["zero-width character", { email: "ana\u200b@kahanievents.in" }, "no_email"],
    ["Drive account differs", { driveEmail: "bob@kahanievents.in" }, "mismatch"],
    ["Drive account is Gmail", { driveEmail: GMAIL }, "mismatch"],
    ["Drive account unknown", { driveEmail: null }, "mismatch"],
  ] as const)("refuses %s", (_name, patch, reason) => {
    expect(isAllowedWorkspaceIdentity({ ...good, ...patch })).toEqual({ ok: false, reason });
  });

  it("verifyIdentity (every sign-in path) applies the same rule and ignores any domain argument", () => {
    expect(verifyIdentity({ email: GMAIL, email_verified: true }, "gmail.com", GMAIL)).toEqual({ ok: false, reason: "domain" });
    expect(verifyIdentity({ email: "ana@kahanievents.in", email_verified: true }, "kahanievents.in", "ana@kahanievents.in")).toEqual({ ok: false, reason: "hd" });
    expect(verifyIdentity({ email: "ana@kahanievents.in", email_verified: true, hd: "kahanievents.in" }, "", "ana@kahanievents.in").ok).toBe(true);
  });

  it("company email check: exact @kahanievents.in, nothing trimmed", () => {
    expect(isAllowedWorkspaceEmail("mis@kahanievents.in")).toBe(true);
    for (const e of [GMAIL, "user@evil-kahanievents.in", "user@kahanievents.in.evil.com", "", " ", "@kahanievents.in", "a@b@kahanievents.in", " mis@kahanievents.in", "mis@kahanievents.in\n", null, undefined, 7])
      expect(isAllowedWorkspaceEmail(e), String(e)).toBe(false);
    expect(normalizeEmail("Mis@KahaniEvents.in")).toBe("mis@kahanievents.in");
    expect(inAllowedDomain(GMAIL, "gmail.com")).toBe(false);
    expect(inAllowedDomain("mis@kahanievents.in", "gmail.com")).toBe(false);
  });
});

describe("the Workspace domain can't be configured away", () => {
  it.each(["", " ", "*", "any", "ANY", "gmail.com", "@gmail.com", "evil-kahanievents.in", "kahanievents.in.evil.com", "\n"])("runtime domain %j → kahanievents.in", (domain) => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain };
    expect(googleConfig().domain).toBe("kahanievents.in");
  });

  it("NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN (env) is ignored too, and is no longer read by the config", () => {
    delete window.__EASEL_GOOGLE__;
    for (const v of ["", "*", "any", "gmail.com"]) {
      process.env.NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN = v;
      expect(googleConfig().domain).toBe("kahanievents.in");
    }
    expect(src("lib/drive/config.ts")).not.toMatch(/process\.env\.NEXT_PUBLIC_GOOGLE_WORKSPACE_DOMAIN/);
    expect(src("lib/drive/config.ts")).toMatch(/export const WORKSPACE_DOMAIN = "kahanievents\.in";/);
  });

  it("the Google sign-in requests still carry hd=kahanievents.in (popup and same-tab)", async () => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "gmail.com" };
    startRedirectSignIn("/", { clientId: FAKE_CLIENT_ID, domain: googleConfig().domain, origin: "http://127.0.0.1:3101" });
    expect(new URL(assigned[0]).searchParams.get("hd")).toBe("kahanievents.in");
  });
});

// ------------------------------------------------------------------ 2. the session store

describe("setSession invariant (lib/drive/session.ts)", () => {
  const tok = (t = FAKE_TOKEN) => ({ accessToken: t, expiresAt: Date.now() + 3_600_000, scope: "x" });

  it("a direct setSession / saveSession with a non-company identity throws and wipes any session", () => {
    saveSession(tok("company-token"), "mis@kahanievents.in");
    expect(readSession()?.email).toBe("mis@kahanievents.in");
    for (const who of [GMAIL, "user@evil-kahanievents.in", "user@kahanievents.in.evil.com", "", "*"]) {
      saveSession(tok("company-token"), "mis@kahanievents.in");
      expect(() => setSession(tok("attacker"), who), who).toThrow(ACCESS_DENIED_MESSAGE);
      expect(readSession(), who).toBeNull();
    }
    expect(() => (saveSession as (s: unknown, e?: unknown) => void)(tok())).toThrow(ACCESS_DENIED_MESSAGE);
    expect(readSession()).toBeNull();
  });

  it("an empty token is refused even for a company address", () => {
    expect(() => saveSession({ accessToken: "", expiresAt: Date.now() + 3_600_000, scope: "x" }, "mis@kahanievents.in")).toThrow(ACCESS_DENIED_MESSAGE);
    clearSession();
  });
});

// ------------------------------------------------------------------ 3. every token path, attacked with Gmail

describe("GIS popup on /login", () => {
  it("personal Gmail (no hd): refused, token revoked, nothing written, never signed in", async () => {
    becomeGmail();
    await rt.signIn();
    expectRefused();
    expect(gisRevoked).toContain(LOGIN_TOKEN);
    expect(fake.files.size).toBe(0);
  });

  it("Gmail even when Google's answer claims hd=kahanievents.in: refused", async () => {
    becomeGmail({ ...GMAIL_INFO, hd: "kahanievents.in" });
    await rt.signIn();
    expectRefused();
    expect(gisRevoked).toContain(LOGIN_TOKEN);
  });

  it("a consumer Google account registered with a company address (verified, no hd): refused", async () => {
    fake.setUserInfo({ sub: "3", email: MIS.emailAddress, email_verified: true });
    await rt.signIn();
    expectRefused();
    expect(gisRevoked).toContain(LOGIN_TOKEN);
  });

  it("the store can't be tricked during the check: no session is stored before all four checks pass", async () => {
    becomeGmail();
    const pending = rt.signIn();
    for (let i = 0; i < 20; i++) {
      expect(readSession()).toBeNull();
      await new Promise((r) => setTimeout(r, 1));
    }
    await pending;
    expectRefused();
  });

  it("a real company account still signs in (session stored for that address)", async () => {
    await rt.signIn();
    expect(useDrive.getState()).toMatchObject({ status: "signedIn", authError: null });
    expect(readSession()?.email).toBe("mis@kahanievents.in");
    expect(rt.sessionClient()).not.toBeNull();
    expect(gisRevoked).toEqual([]);
  });
});

describe("same-tab OAuth redirect on /login", () => {
  async function returnFromGoogle() {
    expect(startRedirectSignIn("/?view=editor", { clientId: FAKE_CLIENT_ID, domain: googleConfig().domain, origin: "http://127.0.0.1:3101" })).toBe(true);
    const state = new URL(assigned.at(-1)!).searchParams.get("state")!;
    const frag = new URLSearchParams({ access_token: FAKE_TOKEN, token_type: "Bearer", expires_in: "3599", scope: "https://www.googleapis.com/auth/drive.file openid email", state });
    const r = consumeRedirectCallback({ hash: `#${frag}`, history: { replaceState: () => undefined } });
    expect(r.kind).toBe("token");
    expect(sessionStorage.getItem(REDIRECT_STATE_KEY)).toBeNull();
    return r as Extract<typeof r, { kind: "token" }>;
  }

  it("personal Gmail via the redirect: refused, revoked, no session, never navigates to /", async () => {
    becomeGmail();
    const r = await returnFromGoogle();
    await rt.signInWithSession(r.session);
    expectRefused();
    expect(gisRevoked).toContain(FAKE_TOKEN);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("a company account via the redirect signs in", async () => {
    const r = await returnFromGoogle();
    await rt.signInWithSession(r.session);
    expect(useDrive.getState().status).toBe("signedIn");
    expect(readSession()?.email).toBe("mis@kahanievents.in");
  });
});

describe("/view sign-in", () => {
  it("personal Gmail on 'Sign in with Google': access-denied notice, revoked, no design, no session", async () => {
    becomeGmail();
    mount(createElement(SharedDesignView, { fileId: ID }));
    await flush(200);
    const signIn = document.querySelector<HTMLButtonElement>("[data-view-signin]");
    expect(signIn?.disabled).toBe(false);
    await act(async () => signIn!.click());
    await flush(300);
    expect(host.textContent).toContain(ACCESS_DENIED_MESSAGE);
    expect(host.querySelector("[data-mock-viewer]")).toBeNull();
    expect(gisRevoked.some((t) => t.startsWith(FAKE_TOKEN))).toBe(true);
    expectRefused();
  });
});

describe("'Edit in Kanvas' scope upgrade", () => {
  // Batch 26: sign-in now includes drive; these start from a session without it (drive unticked / pre-Batch-26).
  beforeEach(() => {
    gisDecline = [DRIVE_FULL_SCOPE];
  });
  const upgrade = (scopes: string[]) => {
    gisDecline = [];
    return rt.grantScopes(scopes);
  };
  it("an upgrade answered by a Gmail account is revoked; the company session is kept unchanged", async () => {
    await rt.signIn({ scopes: [DRIVE_READONLY_SCOPE] });
    const before = readSession()!;
    becomeGmail();
    expect(await upgrade([DRIVE_FULL_SCOPE])).toBe("account");
    expect(gisRevoked).toContain(`${FAKE_TOKEN}~rw`);
    expect(readSession()).toEqual(before);
    expect(readSession()?.email).toBe("mis@kahanievents.in");
  });

  it("the upgraded token's own Drive account is checked too (userinfo OK, Drive account Gmail): revoked", async () => {
    await rt.signIn({ scopes: [DRIVE_READONLY_SCOPE] });
    fake.setUserInfo({ sub: "1", email: MIS.emailAddress, email_verified: true, hd: "kahanievents.in" });
    fake.user.emailAddress = GMAIL;
    expect(await upgrade([DRIVE_FULL_SCOPE])).toBe("account");
    expect(gisRevoked).toContain(`${FAKE_TOKEN}~rw`);
    expect(rt.hasSessionScope(DRIVE_FULL_SCOPE)).toBe(false);
  });

  it("an upgrade without the hd claim is revoked", async () => {
    await rt.signIn({ scopes: [DRIVE_READONLY_SCOPE] });
    fake.setUserInfo({ sub: "1", email: MIS.emailAddress, email_verified: true });
    expect(await upgrade([DRIVE_FULL_SCOPE])).toBe("account");
    expect(rt.hasSessionScope(DRIVE_FULL_SCOPE)).toBe(false);
  });
});

describe("'Use another account'", () => {
  it("switching to Gmail: refused and revoked, the old company session is torn down too (signed out, /login)", async () => {
    await rt.signIn();
    nextToken = "gmail-token";
    fake.addToken("gmail-token");
    becomeGmail();
    await rt.switchAccount();
    expectRefused();
    expect(gisRevoked).toEqual(expect.arrayContaining([LOGIN_TOKEN, "gmail-token"]));
  });
});

// ------------------------------------------------------------------ 4. the gate

describe("AuthGate render invariant", () => {
  const child = () => createElement("div", { "data-editor-child": "" }, "editor");

  it("a 'signedIn' store naming a Gmail user never opens the editor (no session)", async () => {
    useDrive.getState().set({ status: "signedIn", user: { displayName: "P", emailAddress: GMAIL } });
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeNull();
    expect(router.replace).toHaveBeenCalledWith("/login");
  });

  it("a company session with a Gmail user in the store does not open the gate (identity must match)", async () => {
    saveSession({ accessToken: FAKE_TOKEN, expiresAt: Date.now() + 3_600_000, scope: "x" }, "mis@kahanievents.in");
    useDrive.getState().set({ status: "signedIn", user: { displayName: "P", emailAddress: GMAIL } });
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeNull();
  });

  it("a lost session keeps the editor only for a company account", async () => {
    useDrive.getState().set({ status: "expired", sessionLost: true, user: { displayName: "P", emailAddress: GMAIL }, hint: { email: GMAIL, name: "P" } });
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeNull();
  });

  it("the verified company session opens it", async () => {
    await rt.signIn();
    mount(createElement(AuthGate, null, child()));
    await flush();
    expect(host.querySelector("[data-editor-child]")).toBeTruthy();
  });
});

// ------------------------------------------------------------------ 5. collaborators

describe("Share: company emails only", () => {
  it("DriveClient.createPermission refuses non-company people / domains before any request", async () => {
    const f = vi.fn();
    const c = new DriveClient({ token: () => "t", fetch: f as unknown as typeof fetch } as never);
    for (const perm of [
      { type: "user", role: "writer", emailAddress: GMAIL },
      { type: "user", role: "reader", emailAddress: "x@evil-kahanievents.in" },
      { type: "user", role: "reader", emailAddress: "x@kahanievents.in.evil.com" },
      { type: "user", role: "reader" },
      { type: "group", role: "reader", emailAddress: "team@gmail.com" },
      { type: "domain", role: "reader", domain: "gmail.com" },
      { type: "anyone", role: "reader", emailAddress: GMAIL },
    ] as const) {
      await expect(c.createPermission("f1", perm as never, true), JSON.stringify(perm)).rejects.toMatchObject({ kind: "invalid", message: COMPANY_EMAIL_ONLY_MESSAGE });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("addPerson refuses Gmail with the inline message; no Drive permission request is made", async () => {
    await rt.signIn();
    const id = await rt.ensureSavedForSharing();
    const permCalls = () => (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.filter(([u, i]) => String(u).includes("/permissions") && (i as RequestInit | undefined)?.method === "POST").length;
    await expect(rt.addPerson(id, GMAIL, "writer")).rejects.toEqual(new DriveError("invalid", COMPANY_EMAIL_ONLY_MESSAGE));
    expect(permCalls()).toBe(0);
    await rt.addPerson(id, "Salman.Shaikh@KahaniEvents.in", "reader");
    expect((await rt.listPermissions(id)).map((p) => p.emailAddress)).toEqual(expect.arrayContaining(["salman.shaikh@kahanievents.in"]));
    expect((await rt.listPermissions(id)).some((p) => p.emailAddress === GMAIL)).toBe(false);
  });

  it("Share popover: typing a Gmail address shows 'Only @kahanievents.in company emails can be added.' and Share stays disabled", async () => {
    await rt.signIn();
    mount(createElement(ShareButton));
    await act(async () => btn(/^Share$/, host)!.click());
    await flush(400);
    const input = document.querySelector<HTMLInputElement>('input[aria-label="Add people by email"]')!;
    expect(input).toBeTruthy();
    const submit = () => [...input.form!.querySelectorAll("button")].find((b) => b.type === "submit")!;
    type(input, GMAIL);
    await flush();
    expect(document.querySelector("[data-share-domain-error]")?.textContent).toBe(COMPANY_EMAIL_ONLY_MESSAGE);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(submit().disabled).toBe(true);
    const id = useDrive.getState().fileId!;
    await act(async () => input.form!.requestSubmit());
    await flush();
    expect(fake.files.get(id)!.permissions.some((p: { emailAddress?: string }) => p.emailAddress === GMAIL)).toBe(false);
    type(input, "mis.team@kahanievents.in");
    await flush();
    expect(document.querySelector("[data-share-domain-error]")).toBeNull();
    expect(submit().disabled).toBe(false);
  });
});

describe("source invariants", () => {
  it("connect() stores the session only after the identity check, and every path goes through verifyIdentity", () => {
    const rtSrc = src("components/editor/drive/driveRuntime.ts");
    const connect = rtSrc.slice(rtSrc.indexOf("async function connect("), rtSrc.indexOf("async function refuseAccount"));
    expect(connect.indexOf("saveSession(s, id.email)")).toBeGreaterThan(connect.indexOf("verifyIdentity("));
    expect(connect).not.toMatch(/saveSession\(s\);/);
    expect(rtSrc.match(/saveSession\(/g)!.length).toBe(3); // connect + offline (same verified account) + grantScopes
    expect(src("components/auth/AuthGate.tsx")).toMatch(/isAllowedWorkspaceEmail\(userEmail\)/);
    expect(src("lib/drive/session.ts")).toMatch(/if \(!isAllowedWorkspaceEmail\(email\)/);
  });
});
