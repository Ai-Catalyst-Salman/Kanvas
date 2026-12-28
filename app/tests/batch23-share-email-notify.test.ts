import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 23 (B23-BRANDED-SHARE-EMAIL-NOTIFICATIONS): POST /api/share/notify, the
 * branded email and the Share popover wiring. No email is ever sent and no
 * request reaches Google: nodemailer is mocked, Google is a local fake.
 */

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search), usePathname: () => window.location.pathname }));
const mailer = vi.hoisted(() => ({ sendMail: vi.fn(async () => ({ messageId: "x" })), createTransport: vi.fn() }));
vi.mock("nodemailer", () => {
  mailer.createTransport.mockImplementation(() => ({ sendMail: mailer.sendMail }));
  return { default: { createTransport: mailer.createTransport }, createTransport: mailer.createTransport };
});

import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import {
  DEFAULT_SHARE_ORIGIN,
  NOTIFY_FOOTER,
  buildShareUrl,
  cleanDesignTitle,
  escapeHtml,
  handleShareNotifyRequest,
  handleShareNotifyStatus,
  renderShareEmail,
  resolveTrustedShareOrigin,
  sendShareNotificationEmail,
  smtpConfig,
  smtpTransport,
  validateShareNotifyInput,
  type NotifyDeps,
  type OutgoingMail,
} from "@/lib/server/shareEmail";
import { useDrive } from "@/store/drive";
import { useEditor } from "@/store/editor";
import { WORKSPACE_DOMAIN } from "@/lib/drive/config";
import type { GoogleOAuth2 } from "@/lib/drive/auth";
import * as rt from "@/components/editor/drive/driveRuntime";
import { ShareButton, shareEmailStatus } from "@/components/editor/SharePopover";
import { createShape } from "@/lib/factory";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

// ------------------------------------------------------------------ a local stand-in for Google (server side)

const OWNER = "owner@kahanievents.in";
const MATE = "teammate@kahanievents.in";
const FILE = "FILE_b23_0001";
const SMTP_ENV = { SMTP_USER: "kanvas.bot@kahanievents.in", SMTP_PASS: "abcd efgh ijkl mnop" };
type Ident = { email?: unknown; email_verified?: unknown; hd?: unknown; name?: unknown };
const IDENTS: Record<string, Ident> = {
  "tok-owner-0001": { email: OWNER, email_verified: true, hd: WORKSPACE_DOMAIN, name: "Owner Person" },
  "tok-other-0001": { email: "other@kahanievents.in", email_verified: true, hd: WORKSPACE_DOMAIN, name: "Other" },
  "tok-gmail-0001": { email: "someone@gmail.com", email_verified: true, name: "Gmail" },
  "tok-nohd-00001": { email: "nohd@kahanievents.in", email_verified: true, name: "No hd" },
  "tok-unver-0001": { email: "unverified@kahanievents.in", email_verified: false, hd: WORKSPACE_DOMAIN },
  "tok-crlf-00001": { email: OWNER, email_verified: true, hd: WORKSPACE_DOMAIN, name: "Evil\r\nBcc: victim@gmail.com" },
};
let fileName = "Wedding deck.easel";
let upstream: string[];
const googleFetch = vi.fn(async (url: string, init?: RequestInit) => {
  upstream.push(url);
  const auth = new Headers(init?.headers).get("authorization") ?? "";
  const who = IDENTS[auth.replace(/^Bearer /, "")];
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  if (url === "https://www.googleapis.com/oauth2/v3/userinfo") return who ? json(200, { sub: "1", ...who }) : json(401, { error: "invalid_token" });
  const m = /^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/([^/?]+)\?/.exec(url);
  if (m) {
    if (!who) return json(401, {});
    if (decodeURIComponent(m[1]) !== FILE) return json(404, {});
    return json(200, { id: FILE, name: fileName, ownedByMe: who.email === OWNER, owners: [{ emailAddress: OWNER }], permissions: [{ type: "user", role: "owner", emailAddress: OWNER }, { type: "user", role: "reader", emailAddress: MATE }, { type: "user", role: "writer", emailAddress: "editor.mate@kahanievents.in" }] });
  }
  throw new TypeError(`unexpected upstream ${url}`);
});

let sent: OutgoingMail[];
let deps: NotifyDeps;
const transport = vi.fn(() => ({ sendMail: async (m: OutgoingMail) => void sent.push(m) }));
function freshDeps(extra: Partial<NotifyDeps> = {}): NotifyDeps {
  return { fetch: googleFetch as never, env: { ...SMTP_ENV }, transport, senderLimiter: new RateLimiter(15, 600_000), ipLimiter: new RateLimiter(1000, 60_000), inFlight: new InFlightLimiter(8), ...extra };
}
const BODY = { fileId: FILE, recipientEmail: MATE, role: "viewer", designTitle: "Wedding deck" };
type CallOpts = { token?: string | null; headers?: Record<string, string>; raw?: string; method?: string };
async function call(body: unknown = BODY, o: CallOpts = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "sec-fetch-site": "same-origin", ...o.headers };
  if (o.token !== null) headers.authorization = `Bearer ${o.token ?? "tok-owner-0001"}`;
  const method = o.method ?? "POST";
  const req = new Request("http://127.0.0.1:3101/api/share/notify", { method, headers, body: method === "GET" ? undefined : (o.raw ?? JSON.stringify(body)) });
  const r = await handleShareNotifyRequest(req, deps);
  return { ...r, json: JSON.parse(r.body) as { sent: boolean; code?: string } };
}

beforeEach(() => {
  upstream = [];
  sent = [];
  fileName = "Wedding deck.easel";
  deps = freshDeps();
  transport.mockClear();
  googleFetch.mockClear();
});

// ------------------------------------------------------------------ 1. valid owner delivery

describe("valid owner delivery (mocked transport)", () => {
  it("200 { sent: true }: one email to the teammate, trusted /view link, Reply-To the verified sharer, Drive name and role", async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.json).toEqual({ sent: true });
    expect(r.headers["cache-control"]).toBe("private, no-store");
    expect(r.headers["x-content-type-options"]).toBe("nosniff");
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.to).toBe(MATE);
    expect(m.replyTo).toBe(OWNER);
    expect(m.from).toEqual({ name: "Kanvas · Kahani Events", address: SMTP_ENV.SMTP_USER });
    expect(m.subject).toBe('Owner Person shared "Wedding deck" with you');
    const url = `https://kanvas-kahani.vercel.app/view/${FILE}`;
    expect(m.html).toContain(`href="${url}"`);
    expect(m.html).toContain(">Open in Kanvas</a>");
    expect(m.html).toContain("Owner Person shared &lsquo;Wedding deck&rsquo; with you");
    expect(m.html).toContain(">Can view</span>");
    expect(m.html).toContain("#0d0e17");
    expect(m.html).toContain("#7c3aed");
    expect(m.html).toContain("#d4af37");
    expect(m.html).toContain(NOTIFY_FOOTER);
    expect(m.text).toContain(`Open in Kanvas: ${url}`);
    expect(m.text).toContain("Owner Person shared 'Wedding deck' with you (Can view).");
    expect(m.text).toContain(NOTIFY_FOOTER);
    // the token went to Google in the Authorization header only, to the two fixed endpoints
    expect(upstream).toEqual(["https://www.googleapis.com/oauth2/v3/userinfo", expect.stringMatching(/^https:\/\/www\.googleapis\.com\/drive\/v3\/files\/FILE_b23_0001\?fields=id%2Cname%2CownedByMe%2Cowners/)]);
    expect(upstream.join(" ")).not.toContain("tok-owner");
  });

  it("the pill follows the recipient's Drive role (Can edit for a writer), not the request", async () => {
    const r = await call({ ...BODY, recipientEmail: "Editor.Mate@KahaniEvents.in", role: "viewer" });
    expect(r.status).toBe(200);
    expect(sent[0].to).toBe("editor.mate@kahanievents.in");
    expect(sent[0].html).toContain(">Can edit</span>");
    expect(sent[0].text).toContain("(Can edit)");
  });

  it("recipient not shared on the file (403 NOT_SHARED), sender emailing themselves (400): nothing sent", async () => {
    expect((await call({ ...BODY, recipientEmail: "stranger@kahanievents.in" })).json.code).toBe("NOT_SHARED");
    expect((await call({ ...BODY, recipientEmail: OWNER })).status).toBe(400);
    expect(sent).toEqual([]);
  });
});

// ------------------------------------------------------------------ 2. the 11 attack vectors

describe("attack vectors on POST /api/share/notify", () => {
  it("1. missing / malformed / rejected Bearer token → 401, Google not asked for the file", async () => {
    expect((await call(BODY, { token: null })).status).toBe(401);
    expect((await call(BODY, { token: null, headers: { authorization: "Basic abc" } })).status).toBe(401);
    expect((await call(BODY, { token: "bad token with spaces" })).status).toBe(401);
    const r = await call(BODY, { token: "tok-revoked-01" });
    expect(r.status).toBe(401);
    expect(r.headers["www-authenticate"]).toBe("Bearer");
    expect(upstream.filter((u) => u.includes("/drive/"))).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("2. personal @gmail.com, missing hd or unverified email caller → 403 NOT_WORKSPACE", async () => {
    for (const t of ["tok-gmail-0001", "tok-nohd-00001", "tok-unver-0001"]) {
      const r = await call(BODY, { token: t });
      expect([t, r.status, r.json.code]).toEqual([t, 403, "NOT_WORKSPACE"]);
    }
    expect(sent).toEqual([]);
  });

  it("3. a @kahanievents.in caller who does not own the file (ownedByMe false, not in owners) → 403 NOT_OWNER; unknown file → 403", async () => {
    const r = await call(BODY, { token: "tok-other-0001" });
    expect([r.status, r.json.code]).toEqual([403, "NOT_OWNER"]);
    expect((await call({ ...BODY, fileId: "NOT_MINE_123" })).json.code).toBe("NOT_OWNER");
    expect(sent).toEqual([]);
  });

  it("4. external recipient victim@gmail.com → 400, zero emails, zero Google calls", async () => {
    for (const e of ["victim@gmail.com", "x@kahanievents.in.evil.com", "x@evil-kahanievents.in", "x@sub.kahanievents.in"]) {
      const r = await call({ ...BODY, recipientEmail: e });
      expect([e, r.status, r.json.code]).toEqual([e, 400, "INVALID_RECIPIENT"]);
    }
    expect(upstream).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("5. lists and display names: comma, semicolon, angle brackets, quotes, arrays → 400", async () => {
    for (const e of ["a@kahanievents.in,evil@gmail.com", "a@kahanievents.in;evil@gmail.com", "A <a@kahanievents.in>", "<a@kahanievents.in>", '"a"@kahanievents.in', "a@kahanievents.in evil@gmail.com", ["a@kahanievents.in"], "(c)a@kahanievents.in"]) {
      expect((await call({ ...BODY, recipientEmail: e })).status, JSON.stringify(e)).toBe(400);
    }
    expect(sent).toEqual([]);
  });

  it("6. CR / LF header injection in the recipient → 400; in the sharer's Google name → stripped from Subject", async () => {
    for (const e of ["a@kahanievents.in\r\nBcc:evil@x.com", "a@kahanievents.in\nBcc:evil@x.com", "a@kahanievents.in\r", "a@kahanievents.in\u0000", "a@kahanievents.in\u2028x"]) {
      expect((await call({ ...BODY, recipientEmail: e })).status, JSON.stringify(e)).toBe(400);
    }
    expect(sent).toEqual([]);
    const r = await call(BODY, { token: "tok-crlf-00001" });
    expect(r.status).toBe(200);
    expect(sent[0].subject).toBe('Evil Bcc: victim@gmail.com shared "Wedding deck" with you');
    expect(sent[0].subject).not.toMatch(/[\r\n]/);
    expect(sent[0].to).toBe(MATE);
  });

  it("7. phishing: linkUrl / url / origin in the body are ignored; only the trusted /view/<id> link is sent", async () => {
    const r = await call({ ...BODY, linkUrl: "https://evil.com/phish", url: "https://evil.com", origin: "https://evil.com", shareUrl: "javascript:alert(1)" }, { headers: { origin: "https://evil.com", host: "evil.com" } });
    expect(r.status).toBe(200);
    const all = `${sent[0].html}\n${sent[0].text}`;
    expect(all).not.toContain("evil.com");
    expect(all).not.toContain("javascript:");
    expect([...sent[0].html.matchAll(/href="([^"]+)"/g)].map((x) => x[1])).toEqual([`${DEFAULT_SHARE_ORIGIN}/view/${FILE}`, `${DEFAULT_SHARE_ORIGIN}/view/${FILE}`]);
  });

  it("8. XSS in the design title (Drive name and request) is HTML-escaped; header copy is one line", async () => {
    fileName = `<img src=x onerror=alert(1)> "deck" & 'co'`;
    const r = await call({ ...BODY, designTitle: "<script>alert(2)</script>" });
    expect(r.status).toBe(200);
    const { html, text, subject } = sent[0];
    expect(html).not.toMatch(/<img|<script|onerror=alert\(1\)>/i);
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt; &quot;deck&quot; &amp; &#39;co&#39;");
    expect(text).toContain(`<img src=x onerror=alert(1)> "deck" & 'co'`); // plain text is not HTML
    expect(subject).not.toMatch(/[\r\n]/);
    // with no Drive name the request title is the fallback, escaped too
    fileName = "";
    await call({ ...BODY, designTitle: "<script>alert(2)</script>" });
    expect(sent[1].html).toContain("&lt;script&gt;alert(2)&lt;/script&gt;");
    expect(sent[1].html).not.toContain("<script>");
  });

  it("9. > 8 KB body → 413, non-JSON → 415, cross-site → 403, non-POST → 405, bad JSON → 400", async () => {
    const big = JSON.stringify({ ...BODY, designTitle: "x".repeat(9000) });
    expect((await call(BODY, { raw: big })).status).toBe(413);
    expect((await call(BODY, { raw: big, headers: { "content-length": "100" } })).status).toBe(413);
    expect((await call(BODY, { headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect((await call(BODY, { headers: { "content-type": "application/x-www-form-urlencoded" } })).status).toBe(415);
    for (const site of ["cross-site", "same-site"]) expect((await call(BODY, { headers: { "sec-fetch-site": site } })).json.code).toBe("CROSS_SITE");
    const g = await call(BODY, { method: "GET" });
    expect([g.status, g.headers.allow]).toEqual([405, "POST"]);
    expect((await call(BODY, { raw: "{not json" })).json.code).toBe("INVALID_JSON");
    expect((await call({ ...BODY, fileId: "../etc/passwd" })).json.code).toBe("INVALID_FILE_ID");
    expect((await call({ ...BODY, role: "owner" })).json.code).toBe("INVALID_ROLE");
    expect(upstream).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("10. more than 15 emails per sender in 10 minutes → 429 + Retry-After; IP burst → 429; in-flight cap → 503", async () => {
    for (let i = 0; i < 15; i++) expect((await call()).status).toBe(200);
    const r = await call();
    expect(r.status).toBe(429);
    expect(Number(r.headers["retry-after"])).toBeGreaterThan(500);
    expect(sent).toHaveLength(15);
    deps = freshDeps({ ipLimiter: new RateLimiter(2, 60_000) });
    await call();
    await call();
    const b = await call();
    expect([b.status, Number(b.headers["retry-after"]) > 0]).toEqual([429, true]);
    const full = new InFlightLimiter(1);
    full.acquire();
    deps = freshDeps({ inFlight: full });
    const busy = await call();
    expect([busy.status, busy.json.code, busy.headers["retry-after"]]).toEqual([503, "BUSY", "2"]);
  });

  it("11. no SMTP_USER / SMTP_PASS → 503 { sent: false, code: SMTP_NOT_CONFIGURED }, transport never created", async () => {
    for (const env of [{}, { SMTP_USER: SMTP_ENV.SMTP_USER }, { SMTP_PASS: "x" }]) {
      deps = freshDeps({ env });
      const r = await call();
      expect([r.status, r.json]).toEqual([503, { sent: false, code: "SMTP_NOT_CONFIGURED" }]);
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("no secrets or internals in any answer: SMTP errors, Google failures and timeouts become bare codes", async () => {
    deps = freshDeps({ transport: () => ({ sendMail: async () => Promise.reject(new Error(`535 auth failed for ${SMTP_ENV.SMTP_PASS} at smtp.gmail.com`)) }) });
    const r = await call();
    expect([r.status, r.body]).toEqual([502, '{"sent":false,"code":"SEND_FAILED"}']);
    deps = freshDeps({ fetch: (async () => Promise.reject(new DOMException("The operation timed out.", "TimeoutError"))) as never });
    const t = await call();
    expect([t.status, t.body]).toEqual([502, '{"sent":false,"code":"UPSTREAM_ERROR"}']);
    for (const x of [r, t]) expect(x.body).not.toMatch(/abcd|smtp\.|535|tok-|stack|TimeoutError|operation timed out/i);
  });
});

// ------------------------------------------------------------------ 3. pure helpers

describe("validation, trusted origin, template and SMTP settings", () => {
  it("validateShareNotifyInput reads known fields only and clamps the title", () => {
    const v = validateShareNotifyInput({ ...BODY, recipientEmail: " TeamMate@KahaniEvents.in ", designTitle: `a\r\nb${"x".repeat(300)}`, extra: 1 });
    expect(v.ok && v.value.recipientEmail).toBe(MATE);
    expect(v.ok && Array.from(v.value.designTitle).length).toBe(140);
    expect(v.ok && v.value.designTitle.startsWith("a b")).toBe(true);
    expect(v.ok && Object.keys(v.value).sort()).toEqual(["designTitle", "fileId", "recipientEmail", "role"]);
    expect(validateShareNotifyInput(null)).toEqual({ ok: false, code: "INVALID_JSON" });
    expect(validateShareNotifyInput([BODY])).toEqual({ ok: false, code: "INVALID_JSON" });
    expect(cleanDesignTitle("   ")).toBe("Untitled design");
    expect(cleanDesignTitle("Deck.easel")).toBe("Deck");
  });

  it("resolveTrustedShareOrigin allows only the production app, https *.kahanievents.in and the local test server", () => {
    const ok = ["https://kanvas-kahani.vercel.app", "https://kanvas.kahanievents.in", "https://kahanievents.in", "http://localhost:3101", "http://127.0.0.1:3101", "https://kanvas-kahani.vercel.app/"];
    for (const o of ok) expect(resolveTrustedShareOrigin(o), o).toBe(o.replace(/\/$/, ""));
    const bad = ["https://evil.com", "http://kanvas-kahani.vercel.app", "https://kanvas-kahani.vercel.app.evil.com", "https://evilkahanievents.in", "https://x.kahanievents.in:8443", "https://u:p@kanvas.kahanievents.in", "https://kanvas.kahanievents.in/path", "https://kanvas.kahanievents.in?q=1", "http://localhost:3000", "javascript:alert(1)", "", undefined, 42];
    for (const o of bad) expect(resolveTrustedShareOrigin(o), String(o)).toBe(DEFAULT_SHARE_ORIGIN);
    expect(buildShareUrl("https://evil.com", "a_B-1")).toBe(`${DEFAULT_SHARE_ORIGIN}/view/a_B-1`);
  });

  it("NEXT_PUBLIC_APP_URL picks the link origin only when trusted", async () => {
    deps = freshDeps({ env: { ...SMTP_ENV, NEXT_PUBLIC_APP_URL: "https://kanvas.kahanievents.in" } });
    await call();
    deps = freshDeps({ env: { ...SMTP_ENV, NEXT_PUBLIC_APP_URL: "https://evil.com" } });
    await call();
    expect(sent.map((m) => m.text.match(/Open in Kanvas: (\S+)/)?.[1])).toEqual([`https://kanvas.kahanievents.in/view/${FILE}`, `${DEFAULT_SHARE_ORIGIN}/view/${FILE}`]);
  });

  it("escapeHtml covers & < > \" ' and `; renderShareEmail escapes every dynamic field", () => {
    expect(escapeHtml(`&<>"'\``)).toBe("&amp;&lt;&gt;&quot;&#39;&#96;");
    const { html } = renderShareEmail({ designTitle: "T", sharerName: "<b>N</b>", sharerEmail: "o<x>@kahanievents.in", role: "editor", shareUrl: `${DEFAULT_SHARE_ORIGIN}/view/a"b` });
    expect(html).not.toMatch(/<b>N|<x>|a"b/);
    expect(html).toContain("&lt;b&gt;N&lt;/b&gt;");
    expect(html).toContain('/view/a&quot;b"');
    expect(html).toMatch(/<table role="presentation"/);
  });

  it("smtpConfig: server env only, Gmail 465 TLS defaults; transport uses timeouts and no file / URL access", async () => {
    expect(smtpConfig({})).toBeNull();
    expect(smtpConfig({ SMTP_USER: "not-an-email", SMTP_PASS: "x" })).toBeNull();
    const c = smtpConfig({ ...SMTP_ENV, SMTP_FROM_NAME: 'Team "<x>"\r\nBcc: e@x' })!;
    expect(c).toMatchObject({ host: "smtp.gmail.com", port: 465, secure: true, fromName: "Team x Bcc: e@x" });
    expect(smtpConfig({ ...SMTP_ENV, SMTP_PORT: "587", SMTP_HOST: "smtp.example.com" })).toMatchObject({ port: 587, secure: false });
    smtpTransport(c);
    expect(mailer.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: SMTP_ENV.SMTP_USER, pass: SMTP_ENV.SMTP_PASS }, connectionTimeout: 8000, greetingTimeout: 8000, socketTimeout: 10000, disableFileAccess: true, disableUrlAccess: true }));
    smtpTransport(smtpConfig({ ...SMTP_ENV, SMTP_PORT: "587", SMTP_HOST: "smtp.example.com" })!);
    expect(mailer.createTransport).toHaveBeenLastCalledWith(expect.objectContaining({ secure: false, requireTLS: true }));
    // the default transport goes through (mocked) nodemailer: one sendMail with the validated envelope
    mailer.sendMail.mockClear();
    const out = await sendShareNotificationEmail({ to: MATE, replyTo: OWNER, designTitle: "D", sharerName: "O", sharerEmail: OWNER, role: "viewer", shareUrl: `${DEFAULT_SHARE_ORIGIN}/view/x` }, { env: SMTP_ENV });
    expect(out).toEqual({ sent: true });
    expect(mailer.sendMail).toHaveBeenCalledWith(expect.objectContaining({ to: MATE, replyTo: OWNER, from: { name: "Kanvas · Kahani Events", address: SMTP_ENV.SMTP_USER } }));
    expect(await sendShareNotificationEmail({ to: "x@gmail.com", replyTo: OWNER, designTitle: "D", sharerName: "O", sharerEmail: OWNER, role: "viewer", shareUrl: "u" }, { env: SMTP_ENV })).toEqual({ sent: false, code: "SEND_FAILED" });
  });
});

// ------------------------------------------------------------------ 4. the Share popover (browser side)

const MIS = { displayName: "MIS", emailAddress: "mis@kahanievents.in" };
let fake: ReturnType<typeof createFakeDrive>;
let notifyCalls: { url: string; auth: string | null; body: Record<string, unknown> }[];
let driveCalls: string[];
let browserDeps: () => NotifyDeps;
/** Batch 25: the server env the GET /api/share/notify probe sees (SMTP configured unless a test clears it). */
let probeEnv: Record<string, string>;
let probes: number;
let root: Root | null = null;
let host: HTMLDivElement;

function installGis() {
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return { requestAccessToken: () => void setTimeout(() => cfg.callback({ access_token: FAKE_TOKEN, expires_in: 3599, scope: cfg.scope }), 0) };
    },
    revoke(_t, done) {
      done?.();
    },
  };
  window.google = { accounts: { oauth2 } };
}
const flush = async (ms = 120) => {
  for (let i = 0; i < 10; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 10))));
};
const btn = (re: RegExp) => [...document.querySelectorAll("button")].find((b) => re.test(b.textContent ?? "") || re.test(b.getAttribute("aria-label") ?? ""));
/** The server's view of Google for the browser tests: the fake Drive's own file and permissions, MIS as the caller. */
function serverGoogle(): NotifyDeps["fetch"] {
  return (async (url: string) => {
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { "content-type": "application/json" } });
    if (url.endsWith("/oauth2/v3/userinfo")) return json({ email: MIS.emailAddress, email_verified: true, hd: WORKSPACE_DOMAIN, name: "MIS Team" });
    const id = decodeURIComponent(/\/files\/([^/?]+)\?/.exec(url)![1]);
    const f = fake.files.get(id)!;
    return json({ id, name: f.name, ownedByMe: true, owners: [{ emailAddress: MIS.emailAddress }], permissions: f.permissions });
  }) as never;
}

async function shareWith(email: string, role: "reader" | "writer") {
  await rt.signIn({});
  expect(useDrive.getState().status).toBe("signedIn");
  useEditor.getState().addElement(createShape("rect", 1, 1));
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(ShareButton)));
  await act(async () => btn(/^Share$/)!.click());
  await flush(600);
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Add people by email"]')!;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  await act(async () => {
    setter.call(input, email);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const sel = document.querySelector<HTMLSelectElement>('select[aria-label="Permission for new people"]')!;
  await act(async () => {
    sel.value = role;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
  const share = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Share" && b.type === "submit")!;
  await act(async () => share.click());
  await flush(600);
  return document.querySelector("[data-share-done]")?.textContent ?? "";
}

describe("Share popover: Drive's raw email off, branded email after the share", () => {
  beforeEach(async () => {
    fake = createFakeDrive({ user: { ...MIS } });
    notifyCalls = [];
    driveCalls = [];
    probes = 0;
    probeEnv = { ...SMTP_ENV };
    browserDeps = () => freshDeps({ fetch: serverGoogle() });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url === "/api/share/notify" && (init?.method ?? "GET").toUpperCase() === "GET") {
          probes++;
          const h = new Headers(init?.headers);
          h.set("sec-fetch-site", "same-origin");
          const r = handleShareNotifyStatus(new Request("http://127.0.0.1:3101/api/share/notify", { method: "GET", headers: h }), { env: probeEnv, ipLimiter: new RateLimiter(1000, 60_000) });
          return new Response(r.body, { status: r.status, headers: r.headers });
        }
        if (url === "/api/share/notify") {
          const h = new Headers(init?.headers);
          notifyCalls.push({ url, auth: h.get("authorization"), body: JSON.parse(String(init?.body)) });
          h.set("sec-fetch-site", "same-origin");
          const r = await handleShareNotifyRequest(new Request("http://127.0.0.1:3101/api/share/notify", { method: init?.method, headers: h, body: init?.body }), browserDeps());
          return new Response(r.body, { status: r.status, headers: r.headers });
        }
        driveCalls.push(`${(init?.method ?? "GET").toUpperCase()} ${url}`);
        return fake.fetch(url, init);
      }),
    );
    installGis();
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: WORKSPACE_DOMAIN };
    rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
    await rt.signOut();
    useEditor.getState().newDocument();
    localStorage.clear();
  });
  afterEach(async () => {
    if (root) act(() => root!.unmount());
    root = null;
    host?.remove();
    await rt.signOut();
    vi.unstubAllGlobals();
    delete window.__EASEL_GOOGLE__;
    delete window.google;
    document.body.innerHTML = "";
  });

  it("owner adds a teammate (Can view): sendNotificationEmail=false, notify with the Bearer header, 'Email sent', one branded email", async () => {
    const done = await shareWith("TeamMate@KahaniEvents.in", "reader");
    // Batch 26: the design's own share; the mirror onto its native .pptx copy never emails anyone.
    const perms = driveCalls.filter((c) => /^POST .*\/permissions\?/.test(c));
    const create = perms.filter((c) => c.includes(`/files/${useDrive.getState().fileId}/permissions`));
    expect(perms.filter((c) => !create.includes(c)).every((c) => new URL(c.slice(5)).searchParams.get("sendNotificationEmail") === "false")).toBe(true);
    expect(create).toHaveLength(1);
    expect(new URL(create[0].slice(5)).searchParams.get("sendNotificationEmail")).toBe("false");
    expect(probes).toBe(1); // Batch 25: one { smtpConfigured } probe before the share
    expect(notifyCalls).toHaveLength(1);
    expect(notifyCalls[0].auth).toBe(`Bearer ${FAKE_TOKEN}`);
    expect(notifyCalls[0].url).not.toContain(FAKE_TOKEN);
    expect(notifyCalls[0].body).toMatchObject({ recipientEmail: MATE, role: "viewer" });
    expect(done).toBe("Added as Can view · Email sent.");
    expect(done).not.toContain(MATE); // the address is shown once, in the people list
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(MATE);
    expect(sent[0].replyTo).toBe(MIS.emailAddress);
    expect(sent[0].text).toContain(`Open in Kanvas: ${DEFAULT_SHARE_ORIGIN}/view/${notifyCalls[0].body.fileId}`);
  });

  it("11 (UI). SMTP not configured (Batch 25): Drive sends its own email with the Kanvas link, never a silent share; no Kanvas email, no error", async () => {
    probeEnv = {};
    browserDeps = () => freshDeps({ fetch: serverGoogle(), env: {} });
    const done = await shareWith(MATE, "writer");
    expect(done).toBe("Added as Can edit · Notification email sent via Google Drive.");
    expect(done).not.toContain(MATE);
    // Batch 26: the design's own share; the mirror onto its native .pptx copy never emails anyone.
    const perms = driveCalls.filter((c) => /^POST .*\/permissions\?/.test(c));
    const create = perms.filter((c) => c.includes(`/files/${useDrive.getState().fileId}/permissions`));
    expect(perms.filter((c) => !create.includes(c)).every((c) => new URL(c.slice(5)).searchParams.get("sendNotificationEmail") === "false")).toBe(true);
    expect(create).toHaveLength(1);
    const q = new URL(create[0].slice(5)).searchParams;
    expect(q.get("sendNotificationEmail")).toBe("true");
    const fid = /\/files\/([^/]+)\/permissions/.exec(create[0])![1];
    expect(q.get("emailMessage")).toBe(`Shared a Kanvas design with you.\n\nOpen directly in Kanvas:\nhttps://kanvas-kahani.vercel.app/view/${fid}`);
    expect(notifyCalls).toEqual([]); // no second (branded) email attempt
    expect(document.querySelector('[aria-label="People with access"]')!.textContent).toContain(MATE);
    expect([...fake.files.values()].some((f) => f.permissions.some((p: { emailAddress?: string; role: string; notified?: boolean }) => p.emailAddress === MATE && p.role === "writer" && p.notified === true))).toBe(true);
    expect(document.querySelector('[role="alert"].text-red-600')?.textContent ?? "").toBe("");
    expect(sent).toEqual([]);
  });

  it("SMTP configured but the branded send fails (network): the share stands, Drive's email stays off (no duplicate later), honest status", async () => {
    browserDeps = () => {
      throw new TypeError("Failed to fetch");
    };
    const done = await shareWith(MATE, "reader");
    expect(done).toBe("Added as Can view (Kanvas email failed — copy the link above).");
    expect(new URL(driveCalls.filter((c) => /^POST .*\/permissions\?/.test(c))[0].slice(5)).searchParams.get("sendNotificationEmail")).toBe("false");
    expect(document.querySelector('[aria-label="People with access"]')!.textContent).toContain(MATE);
  });

  it("shareEmailStatus wording", () => {
    expect(shareEmailStatus("Added as Can view", "sent")).toBe("Added as Can view · Email sent.");
    expect(shareEmailStatus("Added as Can view", "not_configured")).toBe("Added as Can view (email not configured yet — copy the link above).");
    expect(shareEmailStatus("Added as Can edit", "drive")).toBe("Added as Can edit · Notification email sent via Google Drive.");
    expect(shareEmailStatus("Added as Can view", "failed")).toBe("Added as Can view (Kanvas email failed — copy the link above).");
  });
});

// ------------------------------------------------------------------ 5. server-only discipline

describe("nodemailer and SMTP settings stay on the server", () => {
  const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
  const code = ["app", "components", "lib", "store"].flatMap((d) => walk(join(ROOT, d))).filter((f) => /\.(ts|tsx)$/.test(f));
  it("only lib/server/shareEmail imports nodemailer; only the notify route imports it; no client code reads SMTP_*", () => {
    const rel = (f: string) => relative(ROOT, f).replace(/\\/g, "/");
    expect(code.filter((f) => /from "nodemailer"|require\("nodemailer"\)/.test(readFileSync(f, "utf8"))).map(rel)).toEqual(["lib/server/shareEmail.ts"]);
    expect(code.filter((f) => /server\/shareEmail"/.test(readFileSync(f, "utf8"))).map(rel)).toEqual(["app/api/share/notify/route.ts"]);
    expect(code.filter((f) => /SMTP_(PASS|USER|HOST|PORT)/.test(readFileSync(f, "utf8"))).map(rel)).toEqual(["lib/server/shareEmail.ts"]);
    expect(code.some((f) => /NEXT_PUBLIC_SMTP/.test(readFileSync(f, "utf8")))).toBe(false);
  });
  it("the route runs on Node.js (Cache Components: no runtime export, never edge); POST and every other write method go through the guarded handler, GET is the Batch 25 status probe", () => {
    const r = src("app/api/share/notify/route.ts");
    expect(src("next.config.ts")).toMatch(/cacheComponents:\s*true/);
    expect(r).not.toMatch(/export const (runtime|dynamic)\b|edge/);
    for (const m of ["POST", "PUT", "PATCH", "DELETE"]) expect(r).toContain(`export const ${m} = send;`);
    expect(r).toContain("export const GET = status;");
    expect(r).toMatch(/const status = \(request: Request\) => \{\s*const r = handleShareNotifyStatus\(request\);/);
  });
  it("shareEmail never logs (no token or SMTP password can reach a log)", () => {
    expect(src("lib/server/shareEmail.ts")).not.toMatch(/console\.|logger:\s*true|debug:\s*true/);
  });
});
