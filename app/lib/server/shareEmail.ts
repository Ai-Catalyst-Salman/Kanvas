/**
 * Batch 23: server half of the branded share notification (`POST /api/share/notify`).
 *
 * When the owner of a design adds a @kahanievents.in teammate in the Share
 * popover, Drive is asked NOT to send its own email (sendNotificationEmail=false,
 * which would link to the raw .easel file) and the browser calls this route.
 * Nothing here can be used as a mail relay:
 * - POST only (405), JSON only (415), body ≤ 8 KB (413), browser requests from
 *   other sites refused (403, Sec-Fetch-Site), per-client burst limit (429 +
 *   Retry-After) and an in-flight cap (503 + Retry-After) before any work;
 * - the caller proves who they are with their own Google access token
 *   (`Authorization: Bearer`, never a query string): Google's userinfo must say
 *   email_verified, an @kahanievents.in address and hd = kahanievents.in
 *   (the same rule as sign-in, lib/drive/config `isAllowedWorkspaceIdentity`);
 * - the file is read from Drive WITH that token: it must exist and be owned by
 *   the caller (ownedByMe, or the verified email among owners), and the
 *   recipient must already hold a Drive permission on it. The Drive role picks
 *   the "Can view" / "Can edit" pill, never the request;
 * - one recipient, a plain @kahanievents.in address (no lists, angle brackets,
 *   quotes, control characters or CR/LF); fileId /^[A-Za-z0-9_-]{1,128}$/;
 * - the "Open in Kanvas" link is built here from a fixed origin allow-list and
 *   the validated id. Any URL in the request body is ignored;
 * - every dynamic value is HTML-escaped in the HTML part and stripped of control
 *   characters in headers; per-sender limit of 15 emails / 10 minutes;
 * - SMTP settings come only from server env (SMTP_HOST, SMTP_PORT, SMTP_USER,
 *   SMTP_PASS, SMTP_FROM_NAME). Without SMTP_USER / SMTP_PASS the answer is
 *   503 { sent: false, code: "SMTP_NOT_CONFIGURED" } and the Drive share stands.
 *   Responses carry codes only: no stack, no SMTP or Google text, no token.
 *
 * Server-only: imported by app/api/share/notify/route.ts (runtime "nodejs") and
 * tests, never by a client component.
 */

import nodemailer from "nodemailer";
import { InFlightLimiter, RateLimiter, clientKey } from "../security";
import { DRIVE_API, KANVAS_APP_ORIGIN, USERINFO_URL, WORKSPACE_DOMAIN, isAllowedWorkspaceEmail, isAllowedWorkspaceIdentity, normalizeEmail } from "../drive/config";
import { crossSite } from "./pixabay";
import { recordAuditEvent } from "./auditLog";

export const NOTIFY_MAX_BYTES = 8 * 1024;
export const NOTIFY_FILE_ID = /^[A-Za-z0-9_-]{1,128}$/;
export const NOTIFY_TITLE_MAX = 140;
export const NOTIFY_TIMEOUT_MS = 8_000;
export const DEFAULT_SHARE_ORIGIN = KANVAS_APP_ORIGIN;
export const DEFAULT_FROM_NAME = "Kanvas · Kahani Events";
export const NOTIFY_FOOTER = "Sent via Kanvas · Kahani Events Workspace";

/** 15 emails per sender per 10 minutes; 30 calls per client per minute; 8 in flight per instance. */
export const senderLimiter = new RateLimiter(15, 10 * 60_000);
export const notifyIpLimiter = new RateLimiter(30, 60_000);
export const notifyInFlight = new InFlightLimiter(8);

export type NotifyRole = "viewer" | "editor";
export type NotifyCode =
  | "METHOD_NOT_ALLOWED" | "UNSUPPORTED_MEDIA_TYPE" | "PAYLOAD_TOO_LARGE" | "CROSS_SITE" | "INVALID_JSON" | "INVALID_FILE_ID" | "INVALID_RECIPIENT" | "INVALID_ROLE"
  | "UNAUTHENTICATED" | "NOT_WORKSPACE" | "NOT_OWNER" | "NOT_SHARED" | "RATE_LIMITED" | "BUSY" | "SMTP_NOT_CONFIGURED" | "SEND_FAILED" | "UPSTREAM_ERROR" | "INTERNAL";
export type NotifyResult = { status: number; body: string; headers: Record<string, string> };

const BASE_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow", "cross-origin-resource-policy": "same-origin" };
const reply = (status: number, body: Record<string, unknown>, extra: Record<string, string> = {}): NotifyResult => ({ status, body: JSON.stringify(body), headers: { ...BASE_HEADERS, ...extra } });
export const notifyError = (status: number, code: NotifyCode, extra: Record<string, string> = {}) => reply(status, { sent: false, code }, extra);

// ---------------------------------------------------------------- pure helpers

/** Every control character (C0, DEL, C1), line / paragraph separators and bidi / zero-width marks. */
const CONTROLS = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;

/** One line of plain text: control characters (CR / LF included) become spaces, runs of space collapse, clamped. */
export function headerSafe(v: unknown, max = 200): string {
  return Array.from(String(v ?? "").normalize("NFC").replace(CONTROLS, " ").replace(/\s+/g, " ").trim()).slice(0, max).join("").trim();
}

/** HTML entity escaping for text and attribute values (& < > " ' and the backtick). */
export function escapeHtml(v: unknown): string {
  return String(v ?? "").replace(/[&<>"'`]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" })[c]!);
}

/** A design title for the email: one line, `.easel` / `.json` dropped, ≤ 140 characters, "Untitled design" when empty. */
export function cleanDesignTitle(v: unknown): string {
  const t = headerSafe(v, 400).replace(/\.(easel|kanvas|json)$/i, "").trim();
  const clamped = Array.from(t).slice(0, NOTIFY_TITLE_MAX).join("").trim();
  return clamped || "Untitled design";
}

/** A single bare @kahanievents.in address (lower-cased), or null: no lists, display names, brackets, quotes or line breaks. */
export function validateRecipient(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 254) return null;
  if (new RegExp(CONTROLS.source).test(v)) return null; // CR / LF / NUL anywhere (even trailing) is an injection attempt, not whitespace
  const raw = v.replace(/^ +| +$/g, "");
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+$/i.test(raw)) return null; // rejects , ; < > " ' ( ) : spaces, CR / LF and other controls
  if (/^\.|\.\.|\.@/.test(raw)) return null;
  const e = normalizeEmail(raw);
  return e && isAllowedWorkspaceEmail(e) ? e : null;
}

export type ShareNotifyInput = { fileId: string; recipientEmail: string; role: NotifyRole; designTitle: string };
export type InputCheck = { ok: true; value: ShareNotifyInput } | { ok: false; code: NotifyCode };

/** The request body, strictly: known fields only are read; `linkUrl`, `origin` or any other field is ignored. */
export function validateShareNotifyInput(body: unknown): InputCheck {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { ok: false, code: "INVALID_JSON" };
  const b = body as Record<string, unknown>;
  if (typeof b.fileId !== "string" || !NOTIFY_FILE_ID.test(b.fileId)) return { ok: false, code: "INVALID_FILE_ID" };
  const recipientEmail = validateRecipient(b.recipientEmail);
  if (!recipientEmail) return { ok: false, code: "INVALID_RECIPIENT" };
  if (b.role !== "viewer" && b.role !== "editor") return { ok: false, code: "INVALID_ROLE" };
  return { ok: true, value: { fileId: b.fileId, recipientEmail, role: b.role, designTitle: cleanDesignTitle(b.designTitle) } };
}

/** The local test server (plain http on loopback, port 3101 only), parsed rather than spelled out. */
const isLocalTestOrigin = (u: URL) => u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1") && u.port === "3101";

/**
 * The origin every "Open in Kanvas" link uses: NEXT_PUBLIC_APP_URL only when it
 * is exactly https://kanvas-kahani.vercel.app, an https *.kahanievents.in origin
 * (no port, path, query or credentials) or the local test server; otherwise the
 * production default. Never anything from the request.
 */
export function resolveTrustedShareOrigin(configured: unknown): string {
  if (typeof configured !== "string" || !configured.trim() || configured.length > 200) return DEFAULT_SHARE_ORIGIN;
  let u: URL;
  try {
    u = new URL(configured.trim());
  } catch {
    return DEFAULT_SHARE_ORIGIN;
  }
  if (u.username || u.password || u.search || u.hash || (u.pathname !== "/" && u.pathname !== "")) return DEFAULT_SHARE_ORIGIN;
  if (isLocalTestOrigin(u)) return u.origin;
  if (u.protocol !== "https:" || u.port) return DEFAULT_SHARE_ORIGIN;
  const h = u.hostname.toLowerCase();
  if (h === "kanvas-kahani.vercel.app" || h === WORKSPACE_DOMAIN || (h.endsWith(`.${WORKSPACE_DOMAIN}`) && /^[a-z0-9.-]+$/.test(h))) return u.origin;
  return DEFAULT_SHARE_ORIGIN;
}

/** `${trusted origin}/view/<id>`: the only link the email carries. */
export const buildShareUrl = (origin: string, fileId: string) => `${resolveTrustedShareOrigin(origin)}/view/${encodeURIComponent(fileId)}`;

export type ShareEmailContent = { designTitle: string; sharerName: string; sharerEmail: string; role: NotifyRole; shareUrl: string };
export type RenderedEmail = { subject: string; html: string; text: string };

const roleLabel = (r: NotifyRole) => (r === "editor" ? "Can edit" : "Can view");

/** The branded email: table layout with inline styles (Gmail web / mobile, Apple Mail, Outlook), plus a plain-text part. */
export function renderShareEmail(c: ShareEmailContent): RenderedEmail {
  const title = cleanDesignTitle(c.designTitle);
  const name = headerSafe(c.sharerName, 80) || headerSafe(c.sharerEmail, 254) || "A teammate";
  const email = headerSafe(c.sharerEmail, 254);
  const role = roleLabel(c.role);
  const url = c.shareUrl;
  const subject = headerSafe(`${name} shared "${title}" with you`, 200);
  const e = escapeHtml;
  const pill = c.role === "editor" ? "background:#7c3aed;color:#ffffff;border:1px solid #a78bfa" : "background:#1c1d2b;color:#e5e7eb;border:1px solid #3a3b52";
  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="dark light"><meta name="supported-color-schemes" content="dark light"><title>${e(subject)}</title></head>
<body style="margin:0;padding:0;background:#0d0e17;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:#0d0e17;">${e(name)} shared a Kanvas design with you: ${e(title)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#0d0e17;">
<tr><td align="center" style="padding:32px 12px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px;background:#131522;border:1px solid #262838;border-radius:16px;">
<tr><td style="height:4px;line-height:4px;font-size:0;background:#7c3aed;background-image:linear-gradient(90deg,#7c3aed,#d4af37);border-radius:16px 16px 0 0;">&nbsp;</td></tr>
<tr><td style="padding:28px 32px 8px 32px;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
<span style="font-size:18px;font-weight:700;color:#ffffff;letter-spacing:0.2px;">Kanvas</span><span style="font-size:18px;color:#d4af37;"> &middot; </span><span style="font-size:14px;font-weight:600;color:#d4af37;">Kahani Events</span>
</td></tr>
<tr><td style="padding:16px 32px 0 32px;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
<h1 style="margin:0;font-size:22px;line-height:30px;font-weight:700;color:#ffffff;">${e(name)} shared &lsquo;${e(title)}&rsquo; with you</h1>
</td></tr>
<tr><td style="padding:14px 32px 0 32px;font-family:Segoe UI,Helvetica,Arial,sans-serif;">
<span style="display:inline-block;padding:4px 12px;border-radius:999px;font-size:12px;font-weight:600;${pill}">${e(role)}</span>
<span style="font-size:13px;color:#9ca3af;">&nbsp; from ${e(email)}</span>
</td></tr>
<tr><td style="padding:28px 32px 8px 32px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td align="center" bgcolor="#7c3aed" style="border-radius:10px;background:#7c3aed;">
<a href="${e(url)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:16px;font-weight:700;color:#ffffff;text-decoration:none;border-radius:10px;border:1px solid #d4af37;">Open in Kanvas</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:16px 32px 0 32px;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:13px;line-height:20px;color:#9ca3af;">
Or paste this link into your browser:<br><a href="${e(url)}" target="_blank" rel="noopener noreferrer" style="color:#c4b5fd;word-break:break-all;">${e(url)}</a>
</td></tr>
<tr><td style="padding:24px 32px 28px 32px;font-family:Segoe UI,Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#6b7280;border-top:1px solid #262838;">
<p style="margin:20px 0 0 0;">Sign in with your @${WORKSPACE_DOMAIN} Google account to open it. Only people the owner added can see this design.</p>
<p style="margin:8px 0 0 0;color:#d4af37;">${e(NOTIFY_FOOTER)}</p>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
  const text = [
    `Kanvas · Kahani Events`,
    ``,
    `${name} shared '${title}' with you (${role}).`,
    email ? `From: ${email}` : ``,
    ``,
    `Open in Kanvas: ${url}`,
    ``,
    `Sign in with your @${WORKSPACE_DOMAIN} Google account to open it.`,
    NOTIFY_FOOTER,
  ].filter((l, i, a) => l !== `` || a[i - 1] !== ``).join("\n");
  return { subject, html, text };
}

// ---------------------------------------------------------------- SMTP

export type SmtpEnv = { readonly [k: string]: string | undefined };
export type SmtpConfig = { host: string; port: number; secure: boolean; user: string; pass: string; fromName: string };

/** SMTP settings from server env, or null when SMTP_USER / SMTP_PASS are missing. Defaults: smtp.gmail.com:465 (TLS). */
export function smtpConfig(env: SmtpEnv = process.env): SmtpConfig | null {
  const user = headerSafe(env.SMTP_USER, 254);
  const pass = (env.SMTP_PASS ?? "").trim();
  if (!user || !pass || !normalizeEmail(user)) return null;
  const host = headerSafe(env.SMTP_HOST, 253) || "smtp.gmail.com";
  const p = Number.parseInt(env.SMTP_PORT ?? "", 10);
  const port = Number.isInteger(p) && p > 0 && p < 65536 ? p : 465;
  return { host, port, secure: port === 465, user, pass, fromName: headerSafe(env.SMTP_FROM_NAME, 80).replace(/["\\<>]/g, "") || DEFAULT_FROM_NAME };
}

/** The message the transport sends (exported for tests). */
export type OutgoingMail = { from: { name: string; address: string }; to: string; replyTo: string; subject: string; text: string; html: string };
export type MailTransport = { sendMail(m: OutgoingMail & Record<string, unknown>): Promise<unknown> };
export type TransportFactory = (cfg: SmtpConfig) => MailTransport;

const isLoopback = (h: string) => h === "127.0.0.1" || h === "localhost" || h === "::1";

/** nodemailer SMTP: implicit TLS on 465, STARTTLS required on other ports (except a loopback relay), short timeouts, no file / URL access. */
export const smtpTransport: TransportFactory = (cfg) =>
  nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure && !isLoopback(cfg.host),
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
    disableFileAccess: true,
    disableUrlAccess: true,
  }) as unknown as MailTransport;

export type SendOutcome = { sent: true } | { sent: false; code: "SMTP_NOT_CONFIGURED" | "SEND_FAILED" };

/**
 * Render and send one notification. `to` and `replyTo` must already be
 * validated company addresses. Returns SMTP_NOT_CONFIGURED without
 * SMTP_USER / SMTP_PASS; SEND_FAILED on any transport error (never its text).
 */
export async function sendShareNotificationEmail(
  msg: { to: string; replyTo: string } & ShareEmailContent,
  deps: { env?: SmtpEnv; transport?: TransportFactory } = {},
): Promise<SendOutcome> {
  const cfg = smtpConfig(deps.env ?? process.env);
  if (!cfg) return { sent: false, code: "SMTP_NOT_CONFIGURED" };
  const to = validateRecipient(msg.to);
  const replyTo = normalizeEmail(headerSafe(msg.replyTo, 254));
  if (!to || !replyTo || !isAllowedWorkspaceEmail(replyTo)) return { sent: false, code: "SEND_FAILED" };
  const { subject, html, text } = renderShareEmail(msg);
  try {
    await (deps.transport ?? smtpTransport)(cfg).sendMail({ from: { name: cfg.fromName, address: cfg.user }, to, replyTo, subject, text, html, disableFileAccess: true, disableUrlAccess: true });
    return { sent: true };
  } catch {
    return { sent: false, code: "SEND_FAILED" };
  }
}

// ---------------------------------------------------------------- route

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
export type NotifyDeps = {
  fetch?: FetchLike;
  env?: SmtpEnv;
  transport?: TransportFactory;
  senderLimiter?: RateLimiter;
  ipLimiter?: RateLimiter;
  inFlight?: InFlightLimiter;
  timeoutMs?: number;
};

const BEARER = /^Bearer ([A-Za-z0-9._~+/-]{8,4096}=*)$/;

/** The body as text, refusing more than `max` bytes even without (or with a lying) Content-Length. */
export async function readCapped(request: Request, max: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const c of chunks) {
    all.set(c, o);
    o += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(all);
}

export async function googleJson(f: FetchLike, url: string, token: string, timeoutMs: number): Promise<{ status: number; json: Record<string, unknown> | null }> {
  let res: Response;
  try {
    res = await f(url, { method: "GET", headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    return { status: 502, json: null }; // network error, timeout or a redirect: nothing of it reaches the caller
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return { status: res.status, json: null };
  }
  const text = await res.text();
  if (text.length > 256 * 1024) return { status: 502, json: null };
  try {
    const v = JSON.parse(text) as unknown;
    return { status: res.status, json: v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null };
  } catch {
    return { status: 502, json: null };
  }
}

/** Drive fields read for the ownership and recipient checks. */
export const NOTIFY_FILE_FIELDS = "id,name,ownedByMe,owners(emailAddress),permissions(type,role,emailAddress)";

/** The whole route. Gate order: method, site, burst, type, size, JSON, input, token, in-flight, identity, sender limit, Drive owner + recipient, SMTP. */
/**
 * Batch 25: GET /api/share/notify — can this server send the branded email?
 * The Share popover asks before adding a person: with SMTP it turns Drive's own
 * email off and sends the Kanvas one; without it Drive sends its email (with
 * the Kanvas link), so a teammate is always notified. The answer is only
 * `{ "smtpConfigured": boolean }`: no host, user, password or other env value,
 * no external call. Cross-site browser requests are refused (403); rate limited
 * like the POST.
 */
export function handleShareNotifyStatus(request: Request, deps: Pick<NotifyDeps, "env" | "ipLimiter"> = {}): NotifyResult {
  try {
    if (request.method !== "GET") return notifyError(405, "METHOD_NOT_ALLOWED", { allow: "GET, POST" });
    if (crossSite(request.headers)) return notifyError(403, "CROSS_SITE");
    const burst = (deps.ipLimiter ?? notifyIpLimiter).check(clientKey(request.headers));
    if (!burst.ok) return notifyError(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    return reply(200, { smtpConfigured: smtpConfig(deps.env ?? process.env) !== null });
  } catch {
    return notifyError(500, "INTERNAL");
  }
}

export async function handleShareNotifyRequest(request: Request, deps: NotifyDeps = {}): Promise<NotifyResult> {
  try {
    if (request.method !== "POST") return notifyError(405, "METHOD_NOT_ALLOWED", { allow: "POST" });
    if (crossSite(request.headers)) return notifyError(403, "CROSS_SITE");
    const burst = (deps.ipLimiter ?? notifyIpLimiter).check(clientKey(request.headers));
    if (!burst.ok) return notifyError(429, "RATE_LIMITED", { "retry-after": String(burst.retryAfter) });
    const type = (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return notifyError(415, "UNSUPPORTED_MEDIA_TYPE");
    const text = await readCapped(request, NOTIFY_MAX_BYTES);
    if (text === null) return notifyError(413, "PAYLOAD_TOO_LARGE");
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      return notifyError(400, "INVALID_JSON");
    }
    const input = validateShareNotifyInput(body);
    if (!input.ok) return notifyError(400, input.code);
    const m = BEARER.exec(request.headers.get("authorization") ?? "");
    if (!m) return notifyError(401, "UNAUTHENTICATED", { "www-authenticate": "Bearer" });
    const token = m[1];

    const release = (deps.inFlight ?? notifyInFlight).acquire();
    if (!release) return notifyError(503, "BUSY", { "retry-after": "2" });
    try {
      const f = deps.fetch ?? (fetch as FetchLike);
      const timeoutMs = deps.timeoutMs ?? NOTIFY_TIMEOUT_MS;
      const who = await googleJson(f, USERINFO_URL, token, timeoutMs);
      if (who.status === 401 || who.status === 403) return notifyError(401, "UNAUTHENTICATED", { "www-authenticate": "Bearer" });
      if (!who.json) return notifyError(502, "UPSTREAM_ERROR");
      const id = isAllowedWorkspaceIdentity({ email: who.json.email, emailVerified: who.json.email_verified, hd: who.json.hd, driveEmail: who.json.email });
      if (!id.ok) return notifyError(403, "NOT_WORKSPACE");
      const sender = id.email;

      const quota = (deps.senderLimiter ?? senderLimiter).check(`sender:${sender}`);
      if (!quota.ok) return notifyError(429, "RATE_LIMITED", { "retry-after": String(quota.retryAfter) });

      const { fileId, recipientEmail } = input.value;
      const file = await googleJson(f, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(NOTIFY_FILE_FIELDS)}&supportsAllDrives=true`, token, timeoutMs);
      if (file.status === 401) return notifyError(401, "UNAUTHENTICATED", { "www-authenticate": "Bearer" });
      if (file.status === 403 || file.status === 404) return notifyError(403, "NOT_OWNER");
      if (!file.json || file.json.id !== fileId) return notifyError(502, "UPSTREAM_ERROR");
      const owners = Array.isArray(file.json.owners) ? file.json.owners : [];
      const owned = file.json.ownedByMe === true || owners.some((o) => normalizeEmail((o as { emailAddress?: unknown })?.emailAddress) === sender);
      if (!owned) {
        // Batch 37: a refused or failed share is activity too (the title only, never the recipient).
        recordAuditEvent({ actorEmail: sender, actorName: headerSafe(who.json.name, 80), category: "security", action: "blocked_access", status: "blocked", summary: "Was blocked from sharing a design they don't own", targetId: fileId });
        return notifyError(403, "NOT_OWNER");
      }
      if (recipientEmail === sender) return notifyError(400, "INVALID_RECIPIENT");
      const perms = Array.isArray(file.json.permissions) ? (file.json.permissions as { type?: unknown; role?: unknown; emailAddress?: unknown }[]) : [];
      const grant = perms.find((p) => (p?.type === "user" || p?.type === "group") && normalizeEmail(p?.emailAddress) === recipientEmail);
      if (!grant || !["reader", "commenter", "writer"].includes(String(grant.role))) return notifyError(403, "NOT_SHARED");
      const role: NotifyRole = grant.role === "writer" ? "editor" : "viewer";

      const env = deps.env ?? process.env;
      const shareUrl = buildShareUrl(env.NEXT_PUBLIC_APP_URL ?? "", fileId);
      const designTitle = cleanDesignTitle(typeof file.json.name === "string" && file.json.name.trim() ? file.json.name : input.value.designTitle);
      const sharerName = headerSafe(who.json.name, 80) || sender;
      const out = await sendShareNotificationEmail({ to: recipientEmail, replyTo: sender, designTitle, sharerName, sharerEmail: sender, role, shareUrl }, { env, transport: deps.transport });
      if (out.sent) {
        // Batch 33: admin activity log (design title + recipient count + role; never the email body or an address).
        recordAuditEvent({ actorEmail: sender, actorName: sharerName, category: "share", action: "share_email", summary: `Shared "${designTitle}" with 1 teammate by email (${role})`, targetName: designTitle, targetId: fileId, meta: { recipients: 1, role } });
        return reply(200, { sent: true });
      }

      recordAuditEvent({ actorEmail: sender, actorName: sharerName, category: "share", action: "share_email", status: "error", summary: `The share email for "${designTitle}" couldn't be sent`, targetName: designTitle, targetId: fileId, meta: { code: out.code } });
      return out.code === "SMTP_NOT_CONFIGURED" ? notifyError(503, "SMTP_NOT_CONFIGURED") : notifyError(502, "SEND_FAILED");
    } finally {
      release();
    }
  } catch {
    return notifyError(500, "INTERNAL");
  }
}
