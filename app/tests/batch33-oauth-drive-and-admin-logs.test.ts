/* eslint-disable @typescript-eslint/no-explicit-any -- route answers are read as loose JSON in assertions */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import {
  AUDIT_FILE_NAME,
  GoogleTeamDriver,
  IdentityCache,
  LocalTeamDriver,
  OAuthRefreshTokens,
  SYSTEM_FOLDER_NAME,
  TeamDriveService,
  getOAuthRefreshAccessToken,
  handleTeamDrive,
  oauthTeamConfig,
  teamAdmins,
  teamDriveConfig,
  teamDriveMode,
  teamDriveService,
  type TeamDeps,
  type TeamRoute,
} from "@/lib/server/teamDrive";
import {
  AUDIT_MAX,
  configureAuditForTests,
  csvCell,
  flushAuditLog,
  formatAuditCsv,
  loadAuditEvents,
  mergeEvents,
  normalizeAuditEvent,
  parseStoredLog,

  queryAuditEvents,
  recordAuditEvent,
  scrubText,
  serializeLog,
  startOfIstDay,
  type AuditEvent,
} from "@/lib/server/auditLog";
import { handleAdminLogs, handleAdminStatus, type AdminDeps } from "@/lib/server/adminLogs";
import { handleImageAiRequest } from "@/lib/server/imageAi";
import { handleAuthSession } from "@/lib/server/authSession";

// ---------------------------------------------------------------- fixtures

function png(w = 4, h = 3): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const IDS: Record<string, Record<string, unknown>> = {
  "tok-admin-1234567": { email: "salman.shaikh@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Salman Shaikh" },
  "tok-designer-1234": { email: "designer@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Designer" },
  "tok-gmail-1234567": { email: "x@gmail.com", email_verified: true, name: "X" },
  "tok-unver-1234567": { email: "u@kahanievents.in", email_verified: false, hd: "kahanievents.in" },
};
const ADMIN = "tok-admin-1234567";
const DESIGNER = "tok-designer-1234";
const userinfoFetch = vi.fn(async (_url: string, init?: RequestInit) => {
  const t = (new Headers(init?.headers).get("authorization") ?? "").slice(7);
  return IDS[t] ? new Response(JSON.stringify({ sub: "1", ...IDS[t] }), { status: 200 }) : new Response("{}", { status: 401 });
});

const dirs: string[] = [];
afterAll(() => {
  configureAuditForTests({ store: undefined, reset: true });
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const URL0 = "http://127.0.0.1:3101";
const ADMINS = "Salman.Shaikh@KahaniEvents.in , ,boss@gmail.com";
let svc: TeamDriveService;
let dir: string;
let teamDeps: TeamDeps;

function fresh() {
  dir = mkdtempSync(join(tmpdir(), "kanvas-b33-"));
  dirs.push(dir);
  svc = new TeamDriveService(new LocalTeamDriver(dir));
  configureAuditForTests({ store: svc, reset: true });
  teamDeps = {
    env: { KANVAS_TEAM_DRIVE_LOCAL_DIR: dir, KANVAS_TEAM_ADMIN_EMAILS: ADMINS, AUTH_SESSION_SECRET: "s".repeat(40) },
    fetch: userinfoFetch as unknown as TeamDeps["fetch"],
    service: svc,
    ipLimiter: new RateLimiter(100000, 60_000),
    fileLimiter: new RateLimiter(100000, 60_000),
    writeLimiter: new RateLimiter(100000, 60_000),
    inFlight: new InFlightLimiter(16),
    identityCache: new IdentityCache(),
  };
}
const adminDeps = (extra: Partial<AdminDeps> = {}): AdminDeps => ({ env: teamDeps.env, fetch: teamDeps.fetch, identityCache: new IdentityCache(), limiter: new RateLimiter(100000, 60_000), ...extra });

type Opt = { token?: string; json?: unknown; bytes?: Uint8Array; type?: string; headers?: Record<string, string>; site?: string };
function req(method: string, path: string, o: Opt = {}): Request {
  const h: Record<string, string> = { "sec-fetch-site": o.site ?? "same-origin", host: "127.0.0.1:3101", ...(o.headers ?? {}) };
  if (o.token) h.authorization = `Bearer ${o.token}`;
  let body: BodyInit | undefined;
  if (o.json !== undefined) {
    h["content-type"] = "application/json";
    body = JSON.stringify(o.json);
  } else if (o.bytes) {
    h["content-type"] = o.type ?? "image/png";
    body = o.bytes as BodyInit;
  }
  if (method !== "GET") h.origin ??= URL0;
  return new Request(`${URL0}${path}`, { method, headers: h, body });
}
async function team(route: TeamRoute, method: string, path: string, o: Opt = {}, id: string | null = null) {
  const r = await handleTeamDrive(req(method, path, o), route, id, teamDeps);
  const text = typeof r.body === "string" ? r.body : "";
  return { status: r.status, body: r.body, json: text ? (JSON.parse(text) as Record<string, any>) : null };
}
async function logs(path = "/api/admin/logs", o: Opt = {}, d: AdminDeps = adminDeps()) {
  const r = await handleAdminLogs(req("GET", path, o), d);
  let json: any = null;
  try {
    json = JSON.parse(r.body);
  } catch {
    /* csv */
  }
  return { ...r, json };
}

// ---------------------------------------------------------------- OAuth refresh-token driver

const OAUTH_ENV = {
  KANVAS_DRIVE_ROOT_FOLDER_ID: "0AKanvasSharedDrive01",
  KANVAS_DRIVE_REFRESH_TOKEN: "1//0gREFRESHtokenSECRETvalue-abcdefghijklmnop",
  KANVAS_DRIVE_OAUTH_CLIENT_ID: "1234-kanvas.apps.googleusercontent.com",
  KANVAS_DRIVE_OAUTH_CLIENT_SECRET: "GOCSPX-clientSECRETvalue",
};
const SA_ENV = { KANVAS_DRIVE_ROOT_FOLDER_ID: "0AKanvasSharedDrive01", KANVAS_DRIVE_SA_EMAIL: "kanvas@proj.iam.gserviceaccount.com", KANVAS_DRIVE_SA_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----" };

function tokenEndpoint(answer: () => Response) {
  const calls: { url: string; body: string; init: RequestInit }[] = [];
  const f = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: String(init?.body ?? ""), init: init ?? {} });
    return answer();
  });
  return { f, calls };
}

describe("Batch 33 · OAuth refresh-token Universal Drive driver", () => {
  it("exchanges the refresh token once (grant_type=refresh_token), caches it, refreshes 5 min before expiry", async () => {
    let now = 1_000_000;
    let n = 0;
    const { f, calls } = tokenEndpoint(() => new Response(JSON.stringify({ access_token: `ya29.ACCESS-${++n}`, expires_in: 3600 }), { status: 200 }));
    const t = new OAuthRefreshTokens(oauthTeamConfig(OAUTH_ENV)!, f as never, () => now);
    expect(await t.get()).toBe("ya29.ACCESS-1");
    expect(await t.get()).toBe("ya29.ACCESS-1");
    now += 54 * 60_000; // 6 min left: still cached
    expect(await t.get()).toBe("ya29.ACCESS-1");
    expect(calls).toHaveLength(1);
    const p = new URLSearchParams(calls[0].body);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(Object.fromEntries(p)).toEqual({ grant_type: "refresh_token", refresh_token: OAUTH_ENV.KANVAS_DRIVE_REFRESH_TOKEN, client_id: OAUTH_ENV.KANVAS_DRIVE_OAUTH_CLIENT_ID, client_secret: OAUTH_ENV.KANVAS_DRIVE_OAUTH_CLIENT_SECRET });
    expect(calls[0].init.redirect).toBe("error");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    now += 2 * 60_000; // 4 min left: refreshed
    expect(await t.get()).toBe("ya29.ACCESS-2");
    expect(calls).toHaveLength(2);
  });

  it("concurrent callers share one in-flight exchange", async () => {
    const { f, calls } = tokenEndpoint(() => new Response(JSON.stringify({ access_token: "ya29.ONE", expires_in: 3600 }), { status: 200 }));
    const t = new OAuthRefreshTokens(oauthTeamConfig(OAUTH_ENV)!, f as never);
    const all = await Promise.all([t.get(), t.get(), t.get(), t.get(), t.get()]);
    expect(new Set(all)).toEqual(new Set(["ya29.ONE"]));
    expect(calls).toHaveLength(1);
  });

  it("invalid_grant → bare OAUTH_REFRESH_FAILED (no token / secret / Google text), not retried for 30 s", async () => {
    let now = 5_000_000;
    const echo = JSON.stringify({ error: "invalid_grant", error_description: `Token ${OAUTH_ENV.KANVAS_DRIVE_REFRESH_TOKEN} expired for ${OAUTH_ENV.KANVAS_DRIVE_OAUTH_CLIENT_SECRET}` });
    const { f, calls } = tokenEndpoint(() => new Response(echo, { status: 400 }));
    const t = new OAuthRefreshTokens(oauthTeamConfig(OAUTH_ENV)!, f as never, () => now);
    const e1 = await t.get().catch((e) => e);
    expect(e1).toMatchObject({ code: "OAUTH_REFRESH_FAILED", status: 503 });
    expect(`${e1.message} ${JSON.stringify(e1)}`).not.toMatch(/REFRESHtoken|SECRETvalue|GOCSPX|invalid_grant|expired|1\/\//);

    await expect(t.get()).rejects.toMatchObject({ code: "OAUTH_REFRESH_FAILED" });
    expect(calls).toHaveLength(1);
    now += 31_000;
    await expect(t.get()).rejects.toMatchObject({ code: "OAUTH_REFRESH_FAILED" });
    expect(calls).toHaveLength(2);
  });

  it("driver order: local (never on Vercel) → OAuth → Service Account; client-id / secret fallbacks; secrets never from NEXT_PUBLIC_", () => {
    expect(teamDriveConfig({ ...OAUTH_ENV, ...SA_ENV, KANVAS_TEAM_DRIVE_LOCAL_DIR: "D:/x" })).toEqual({ driver: "local", dir: "D:/x" });
    expect(teamDriveConfig({ ...OAUTH_ENV, ...SA_ENV, KANVAS_TEAM_DRIVE_LOCAL_DIR: "D:/x", VERCEL: "1" })).toMatchObject({ driver: "google", auth: "oauth" });
    expect(teamDriveConfig({ ...OAUTH_ENV, ...SA_ENV })).toMatchObject({ driver: "google", auth: "oauth" });
    expect(teamDriveConfig(SA_ENV)).toMatchObject({ driver: "google", auth: "service-account" });
    expect(teamDriveConfig({ KANVAS_TEAM_DRIVE_LOCAL_DIR: "D:/x", VERCEL: "1" })).toBeNull();
    const base = { KANVAS_DRIVE_ROOT_FOLDER_ID: OAUTH_ENV.KANVAS_DRIVE_ROOT_FOLDER_ID, KANVAS_DRIVE_REFRESH_TOKEN: OAUTH_ENV.KANVAS_DRIVE_REFRESH_TOKEN };
    expect(oauthTeamConfig({ ...base, GOOGLE_CLIENT_ID: "99-web.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "GOCSPX-fallback1" })).toMatchObject({ clientId: "99-web.apps.googleusercontent.com", clientSecret: "GOCSPX-fallback1" });
    expect(oauthTeamConfig({ ...base, NEXT_PUBLIC_GOOGLE_CLIENT_ID: "77-pub.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "GOCSPX-fallback1" })?.clientId).toBe("77-pub.apps.googleusercontent.com");
    expect(oauthTeamConfig({ ...base, KANVAS_DRIVE_OAUTH_CLIENT_ID: OAUTH_ENV.KANVAS_DRIVE_OAUTH_CLIENT_ID, NEXT_PUBLIC_KANVAS_DRIVE_OAUTH_CLIENT_SECRET: "GOCSPX-public!!" })).toBeNull();
    expect(oauthTeamConfig({ ...OAUTH_ENV, NEXT_PUBLIC_KANVAS_DRIVE_REFRESH_TOKEN: "x", KANVAS_DRIVE_REFRESH_TOKEN: "" })).toBeNull();
    expect(oauthTeamConfig({ ...OAUTH_ENV, KANVAS_DRIVE_ROOT_FOLDER_ID: "../x" })).toBeNull();
    expect([teamDriveMode(OAUTH_ENV), teamDriveMode(SA_ENV), teamDriveMode({ KANVAS_TEAM_DRIVE_LOCAL_DIR: "D:/x" }), teamDriveMode({})]).toEqual(["oauth", "service-account", "local", "none"]);
  });

  it("end to end through /api/team-drive/folders on a Shared Drive with OAuth only (no Service Account env): 1 token exchange, supportsAllDrives", async () => {
    const ROOT = OAUTH_ENV.KANVAS_DRIVE_ROOT_FOLDER_ID;
    const files: Record<string, any> = {};
    let seq = 0;
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.OAUTH-ACCESS", expires_in: 3600 }), { status: 200 });
      if (url.startsWith("https://www.googleapis.com/oauth2/v3/userinfo")) return userinfoFetch(url, init);
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer ya29.OAUTH-ACCESS");
      const u = new URL(url);
      const m = /\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
      if (m) return files[m[1]] ? new Response(JSON.stringify(files[m[1]])) : new Response("{}", { status: 404 });
      if (u.pathname.endsWith("/drive/v3/files") && init?.method === "POST") {
        const b = JSON.parse(String(init.body));
        const id = `newFolder${String(++seq).padStart(6, "0")}`;
        files[id] = { id, ...b, createdTime: new Date(seq * 1000).toISOString(), modifiedTime: new Date(seq * 1000).toISOString() };
        return new Response(JSON.stringify(files[id]));
      }
      if (u.pathname.endsWith("/drive/v3/files")) {
        const q = u.searchParams.get("q")!;
        const name = /and name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
        return new Response(JSON.stringify({ files: Object.values(files).filter((x) => q.startsWith(`'${x.parents[0]}' in parents`) && (name === undefined || x.name === name)) }));
      }
      return new Response("{}", { status: 500 });
    });
    const env = { ...OAUTH_ENV, KANVAS_TEAM_ADMIN_EMAILS: ADMINS };
    const s = teamDriveService(env, f as never)!;
    expect(s.driver).toBeInstanceOf(GoogleTeamDriver);
    expect((s.driver as GoogleTeamDriver).auth).toBe("oauth");
    const r = await handleTeamDrive(req("GET", "/api/team-drive/folders", { token: DESIGNER }), "folders", null, { env, fetch: f as never, service: s, identityCache: new IdentityCache(), ipLimiter: new RateLimiter(1000, 60_000) });
    expect(r.status).toBe(200);
    expect(JSON.parse(String(r.body))).toMatchObject({ configured: true, driver: "google", folder: { id: ROOT, name: "Kanvas" } });
    const r2 = await handleTeamDrive(req("GET", "/api/team-drive/uploads", { token: DESIGNER }), "uploads", null, { env, fetch: f as never, service: s, identityCache: new IdentityCache(), ipLimiter: new RateLimiter(1000, 60_000) });
    expect(r2.status).toBe(200);
    expect(calls.filter((c) => c.url === "https://oauth2.googleapis.com/token")).toHaveLength(1);
    const drive = calls.filter((c) => c.url.includes("/drive/v3/"));
    expect(drive.length).toBeGreaterThan(0);
    for (const c of drive) expect(c.url).toContain("supportsAllDrives=true");
    for (const c of drive.filter((x) => x.url.includes("q="))) expect(c.url).toContain("includeItemsFromAllDrives=true");
    for (const b of [r.body, r2.body]) expect(String(b)).not.toMatch(/ya29|REFRESH|SECRET|GOCSPX|0AKanvas.*token/);
    expect(await getOAuthRefreshAccessToken(env, async () => new Response(JSON.stringify({ access_token: "ya29.X", expires_in: 3600 })))).toBe("ya29.X");
    await expect(getOAuthRefreshAccessToken(SA_ENV)).rejects.toMatchObject({ code: "TEAM_DRIVE_NOT_CONFIGURED" });
  });
});

// ---------------------------------------------------------------- audit log + admin API

describe("Batch 33 · audit capture, hidden system store, admin API", () => {
  beforeEach(() => fresh());

  async function activity() {
    const up = await team("uploads", "POST", "/api/team-drive/uploads", { token: DESIGNER, bytes: png(64, 32), headers: { "x-kanvas-filename": "banner-mandap.png" } });
    expect(up.status).toBe(200);
    const folder = await team("folders", "POST", "/api/team-drive/folders", { token: DESIGNER, json: { name: "Udaipur Gala" } });
    expect(folder.status).toBe(200);
    const adminDel = await team("item", "DELETE", `/api/team-drive/item/${folder.json!.folder.id}`, { token: ADMIN }, folder.json!.folder.id);
    expect(adminDel.status).toBe(200); // an admin may delete a teammate's folder

    const del = await team("item", "DELETE", `/api/team-drive/item/${up.json!.upload.id}`, { token: DESIGNER }, up.json!.upload.id);
    expect(del.status).toBe(200);
    await flushAuditLog();
    return { up, folder };
  }

  it("records uploads / folders / deletes in plain English into the hidden _kanvas_system log (local test store)", async () => {
    await activity();
    const events = await loadAuditEvents(teamDeps.env);
    expect(events.map((e) => e.action)).toEqual(["upload_image", "create_folder", "delete_item", "delete_item"]);
    expect(events[0]).toMatchObject({ actorEmail: "designer@kahanievents.in", actorName: "Designer", category: "upload", summary: 'Uploaded "banner-mandap.png" to Kahani Team', status: "ok", meta: { format: "PNG", width: 64, height: 32 } });
    expect(events[1].summary).toBe('Created team folder "Udaipur Gala"');
    expect(events[2]).toMatchObject({ actorEmail: "salman.shaikh@kahanievents.in", summary: 'Deleted folder "Udaipur Gala"', category: "folder" });
    expect(events[3].summary).toBe('Deleted upload "banner-mandap.png"');
    // Stored as one system item under the root, in a system folder.
    const metas = readdirSync(join(dir, "items")).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(dir, "items", n), "utf8")));
    const sysFolder = metas.find((m) => m.name === SYSTEM_FOLDER_NAME);
    const logFile = metas.find((m) => m.name === AUDIT_FILE_NAME);
    expect(sysFolder).toMatchObject({ kind: "system" });
    expect(logFile).toMatchObject({ kind: "system", parentId: sysFolder.id });
    const stored = JSON.parse(readFileSync(join(dir, "items", `${logFile.id}.bin`), "utf8"));
    expect(stored).toMatchObject({ version: 2, actors: [["designer@kahanievents.in", "Designer"], ["salman.shaikh@kahanievents.in", "Salman Shaikh"]] });
    expect(stored.rows).toHaveLength(4);
  });

  it("the system folder / log file are hidden from listings and refused (403) by every team-drive route", async () => {
    await activity();
    const metas = readdirSync(join(dir, "items")).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(dir, "items", n), "utf8")));
    const sysId = metas.find((m) => m.name === SYSTEM_FOLDER_NAME).id;
    const logId = metas.find((m) => m.name === AUDIT_FILE_NAME).id;
    for (const token of [DESIGNER, ADMIN]) {
      const root = await team("folders", "GET", "/api/team-drive/folders", { token });
      expect(JSON.stringify(root.json)).not.toMatch(/_kanvas_system|_kanvas_audit_log/);
      const uploads = await team("uploads", "GET", "/api/team-drive/uploads", { token });
      expect(JSON.stringify(uploads.json)).not.toMatch(/_kanvas_system|_kanvas_audit_log/);
      for (const id of [sysId, logId]) {
        expect((await team("item", "DELETE", `/api/team-drive/item/${id}`, { token }, id)).json).toEqual({ ok: false, code: "FORBIDDEN" });
        expect((await team("design", "GET", `/api/team-drive/designs/${id}`, { token }, id)).status).toBe(403);
        expect((await team("design", "PUT", `/api/team-drive/designs/${id}`, { token, json: { title: "x", doc: {} } }, id)).status).toBe(403);
        expect((await team("file", "GET", `/api/team-drive/file/${id}`, { token }, id)).status).toBe(403);
        expect((await team("folders", "GET", `/api/team-drive/folders?parentId=${id}`, { token })).status).toBe(403);
        expect((await team("folders", "POST", "/api/team-drive/folders", { token, json: { parentId: id, name: "inside" } })).status).toBe(403);
      }
    }
    // Reserved names can't be created by people (no look-alike system folder).
    expect((await team("folders", "POST", "/api/team-drive/folders", { token: ADMIN, json: { name: "_kanvas_system" } })).json).toEqual({ ok: false, code: "INVALID_FOLDER_NAME" });
    // The log survived and recorded the refused attempts.
    await flushAuditLog();
    const ev = await loadAuditEvents(teamDeps.env);
    expect(ev.filter((e) => e.action === "blocked_access" && e.status === "blocked").length).toBeGreaterThanOrEqual(8);
    expect(readdirSync(join(dir, "items")).some((n) => n === `${logId}.bin`)).toBe(true);
  });

  it("security matrix on /api/admin/logs and /api/admin/status", async () => {
    await activity();
    expect((await logs()).status).toBe(401); // 1 unauthenticated
    expect((await logs("/api/admin/logs", { token: "tok-gmail-1234567" })).json).toEqual({ ok: false, code: "NOT_WORKSPACE" }); // 2 gmail
    expect((await logs("/api/admin/logs", { token: "tok-unver-1234567" })).status).toBe(403); // 2 unverified
    const designer = await logs("/api/admin/logs", { token: DESIGNER }); // 3 regular employee
    expect([designer.status, designer.json]).toEqual([403, { ok: false, code: "ADMIN_ONLY" }]);
    expect(designer.body).not.toMatch(/designer@|Udaipur|salman/i);
    const st = await handleAdminStatus(req("GET", "/api/admin/status", { token: DESIGNER }), adminDeps());
    expect([st.status, JSON.parse(st.body)]).toEqual([200, { isAdmin: false }]);
    expect(st.body).not.toMatch(/salman|@/);
    const stA = await handleAdminStatus(req("GET", "/api/admin/status", { token: ADMIN }), adminDeps());
    expect(JSON.parse(stA.body)).toEqual({ isAdmin: true });
    // 4 fail closed: empty / unset / non-company admin list → nobody
    for (const list of [undefined, "", " , ", "boss@gmail.com", "salman.shaikh@kahanievents.in.evil.com"]) {
      const env = { ...teamDeps.env, KANVAS_TEAM_ADMIN_EMAILS: list };
      expect(teamAdmins(env).size).toBe(0);
      expect((await logs("/api/admin/logs", { token: ADMIN }, adminDeps({ env }))).json).toEqual({ ok: false, code: "ADMIN_ONLY" });
    }
    // 5 cross-site
    expect((await logs("/api/admin/logs", { token: ADMIN, site: "cross-site" })).json).toEqual({ ok: false, code: "CROSS_SITE" });
    expect((await logs("/api/admin/logs", { token: ADMIN, headers: { origin: "https://evil.example" } })).status).toBe(403);
    expect((await handleAdminStatus(req("GET", "/api/admin/status", { token: ADMIN, site: "cross-site" }), adminDeps())).status).toBe(403);
    // 6 admin: 200 with stats / people / events / boolean-only health
    const ok = await logs("/api/admin/logs?range=all", { token: ADMIN }, adminDeps({ env: { ...teamDeps.env, GEMINI_API_KEY: "AIzaSECRETgeminiKEY000000000", CLOUDFLARE_API_TOKEN: "cf-secret" } }));
    expect(ok.status).toBe(200);
    expect(ok.headers["cache-control"]).toBe("private, no-store");
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
    expect(ok.json.health).toEqual({ teamDriveDriver: "local", gemini: true, cloudflare: false, modal: false, ocrSpace: false });
    expect(ok.json.storageMode).toBe("local");
    expect(ok.json.stats).toMatchObject({ activeUsersToday: 2, actionsToday: 4, uploadsTotal: 1, foldersAndDesignsTotal: 1, aiRunsTotal: 0, deletesTotal: 2 });
    expect(ok.json.people.map((p: any) => [p.email, p.count])).toEqual(expect.arrayContaining([["designer@kahanievents.in", 3], ["salman.shaikh@kahanievents.in", 1]]));
    expect(ok.json.events[0].action).toBe("delete_item"); // newest first
    expect(ok.body).not.toMatch(/AIza|SECRET|cf-secret|kanvasroot|Bearer|tok-/);
    // filters
    const byPerson = await logs("/api/admin/logs?actor=designer%40kahanievents.in&category=uploads", { token: ADMIN });
    expect(byPerson.json.events.map((e: any) => e.action)).toEqual(["delete_item", "upload_image"]);
    const del = await logs("/api/admin/logs?category=deletes", { token: ADMIN });
    expect(del.json.events).toHaveLength(2);
    const search = await logs("/api/admin/logs?search=udaipur", { token: ADMIN });
    expect(search.json.events).toHaveLength(2);
    // CSV attachment
    const csv = await logs("/api/admin/logs?format=csv", { token: ADMIN });
    expect(csv.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(csv.headers["content-disposition"]).toBe('attachment; filename="kanvas-activity-logs.csv"');
    expect(csv.body.split("\r\n").filter(Boolean)).toHaveLength(5);
    // 10 rate limit
    const lim = new RateLimiter(3, 10 * 60_000);
    const burst = [];
    for (let i = 0; i < 4; i++) burst.push(await logs("/api/admin/logs", { token: ADMIN }, adminDeps({ limiter: lim })));
    expect(burst.map((b) => b.status)).toEqual([200, 200, 200, 429]);
    expect(Number(burst[3].headers["retry-after"])).toBeGreaterThan(0);
    // wrong method
    expect((await handleAdminLogs(req("POST", "/api/admin/logs", { token: ADMIN, json: {} }), adminDeps())).status).toBe(405);
  });

  it("cookie session works for the admin (HttpOnly kanvas_session), and the default limiter is 60 / 10 min", async () => {
    const { sealSession, sessionKey, SESSION_COOKIE } = await import("@/lib/server/authSession");
    const key = sessionKey({ AUTH_SESSION_SECRET: "s".repeat(40) })!;
    const cookie = `${SESSION_COOKIE}=${sealSession({ accessToken: "tok-cookie-12345", expiresAt: Date.now() + 3_000_000, email: "salman.shaikh@kahanievents.in", name: "Salman", picture: null, scopes: "" }, key)}`;
    const r = await logs("/api/admin/logs", { headers: { cookie } });
    expect(r.status).toBe(200);
    const { adminLogsLimiter, adminStatusLimiter } = await import("@/lib/server/adminLogs");
    for (const l of [adminLogsLimiter, adminStatusLimiter]) {
      const k = `probe-${Math.random()}`;
      const seen = Array.from({ length: 61 }, () => l.check(k).ok);
      expect(seen.filter(Boolean)).toHaveLength(60);
    }
  });
});

// ---------------------------------------------------------------- CSV, scrubbing, cap, hooks

describe("Batch 33 · CSV safety, secret scrubbing, cap, non-blocking hooks", () => {
  beforeEach(() => fresh());

  const ev = (o: Partial<AuditEvent>): AuditEvent => normalizeAuditEvent({ actorEmail: "designer@kahanievents.in", actorName: "Designer", category: "upload", action: "upload_image", summary: "Uploaded x", ...o } as AuditEvent)!;

  it("CSV neutralizes formula cells (= + - @ TAB CR) and doubles quotes", () => {
    for (const bad of ['=HYPERLINK("http://evil","x")', "+cmd|' /C calc'!A0", "-1+1", "@SUM(A1:A9)", "\t=1", "\r=1"]) expect(csvCell(bad).startsWith(`"'`)).toBe(true);
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell("Sharma Wedding")).toBe('"Sharma Wedding"');
    const csv = formatAuditCsv([ev({ summary: '=HYPERLINK("http://evil","x")', actorName: "@SUM(1)", targetName: "-1+1" })]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"",""x"")"`);
    expect(csv).toContain(`"'@SUM(1)"`);
    expect(csv).toContain(`"'-1+1"`);
    for (const line of csv.replace(/^\uFEFF/, "").split("\r\n").filter(Boolean)) for (const cell of line.split('","')) expect(cell.replace(/^"/, "")).not.toMatch(/^[=+\-@\t\r]/);
  });

  it("never stores tokens, keys, cookies or base64 payloads; unknown fields and meta keys are dropped", () => {
    const e = normalizeAuditEvent({
      actorEmail: "Designer@KahaniEvents.in",
      actorName: "Designer\u0000\n",
      category: "ai",
      action: "ai_remove_bg",
      summary: "Used BG Remover Bearer ya29.a0AfB_secretTOKEN refresh_token=1//0gREFRESHsecret data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB",
      targetName: "AIzaSyD-1234567890abcdefghijklmnopqrs.png",
      meta: { engine: "cloud", provider: "Modal GPU", image: "data:image/png;base64,AAAA", authorization: "Bearer x", sizeKb: 12 } as never,
      cookie: "kanvas_session=v1.abc",
    } as never)!;
    const s = JSON.stringify(e);
    expect(s).not.toMatch(/ya29|1\/\/0g|base64|AIza|Bearer|kanvas_session|authorization|cookie/i);
    expect(e.meta).toEqual({ engine: "cloud", provider: "Modal GPU", sizeKb: 12 });
    expect(e.actorEmail).toBe("designer@kahanievents.in");
    expect(scrubText("kahani-sharma-wedding-mandap-decoration-final.png", 100)).toBe("kahani-sharma-wedding-mandap-decoration-final.png");
    expect(scrubText("x".repeat(500), 160)).toHaveLength(160);
    expect(normalizeAuditEvent({ actorEmail: "a@b.co", category: "nope", action: "login", summary: "x" } as never)).toBeNull();
    expect(normalizeAuditEvent({ actorEmail: "a@b.co", category: "auth", action: "drop_tables", summary: "x" } as never)).toBeNull();
  });

  it("caps at 2,000 (FIFO) and stays under 500 KB", () => {
    const many = Array.from({ length: 2600 }, (_, i) => ev({ ts: new Date(1_700_000_000_000 + i * 1000).toISOString(), summary: `Uploaded "kahani-event-photo-${i}.png" to Kahani Team`, targetName: `kahani-event-photo-${i}.png`, targetId: `id${String(i).padStart(10, "0")}`, meta: { sizeKb: 420, format: "PNG", width: 1920, height: 1080 } }));
    const merged = mergeEvents(many);
    expect(merged).toHaveLength(AUDIT_MAX);
    expect(merged[0].targetName).toBe("kahani-event-photo-600.png");
    expect(serializeLog(merged).byteLength).toBeLessThan(500 * 1024);
    expect(parseStoredLog(serializeLog(merged))).toEqual(merged); // lossless round trip
    expect(parseStoredLog(new TextEncoder().encode(JSON.stringify({ version: 1, events: merged.slice(0, 3) })))).toEqual(merged.slice(0, 3)); // v1 still read
  });

  it("queries: ranges in India time, person / category / status / search filters, limit ≤ 500", () => {
    const now = Date.parse("2026-12-30T09:00:00Z"); // 14:30 IST
    const istMidnight = startOfIstDay(now);
    expect(new Date(istMidnight).toISOString()).toBe("2026-12-29T18:30:00.000Z");
    const list = [
      ev({ ts: "2026-12-29T18:31:00Z" }),
      ev({ ts: "2026-12-29T18:29:00Z", actorEmail: "b@kahanievents.in", category: "ai", action: "ai_grab_text", summary: "Used Grab Text (Cloud AI · Gemini)" }),
      ev({ ts: "2026-12-01T10:00:00Z", category: "security", action: "blocked_access", status: "blocked", summary: "Was blocked" }),
    ];
    expect(queryAuditEvents(list, { range: "today" }, now).events).toHaveLength(1);
    expect(queryAuditEvents(list, { range: "7d" }, now).events).toHaveLength(2);
    expect(queryAuditEvents(list, { range: "all", status: "blocked" }, now).events).toHaveLength(1);
    expect(queryAuditEvents(list, { category: "ai" }, now).events[0].action).toBe("ai_grab_text");
    expect(queryAuditEvents(list, { search: "GEMINI" }, now).events).toHaveLength(1);
    expect(queryAuditEvents(list, { actorEmail: "B@kahanievents.in" }, now).events).toHaveLength(1);
    expect(queryAuditEvents(list, {}, now).stats).toMatchObject({ activeUsersToday: 1, actionsToday: 1, aiRunsTotal: 1 });
    const big = Array.from({ length: 900 }, (_, i) => ev({ ts: new Date(now - i * 1000).toISOString() }));
    expect(queryAuditEvents(big, { limit: 9999 }, now).events).toHaveLength(500);
    expect(queryAuditEvents(big, {}, now).events).toHaveLength(100);
  });

  it("an audit store failure never fails or delays the user's request; the events are retried later", async () => {
    const broken = new TeamDriveService(new LocalTeamDriver(join(dir, "nope\u0000bad")));
    configureAuditForTests({ store: broken, reset: true });
    const t0 = Date.now();
    const up = await team("uploads", "POST", "/api/team-drive/uploads", { token: DESIGNER, bytes: png(), headers: { "x-kanvas-filename": "a.png" } });
    expect(up.status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(() => recordAuditEvent({ actorEmail: "x", category: "auth", action: "login", summary: "" } as never)).not.toThrow();
    await flushAuditLog(); // fails quietly
    configureAuditForTests({ store: svc }); // storage back: the queued event is written
    await flushAuditLog();
    const evs = await loadAuditEvents(teamDeps.env);
    expect(evs.some((e) => e.action === "upload_image")).toBe(true);
  });

  it("memory-only mode (no team library) still serves the dashboard", async () => {
    configureAuditForTests({ store: null, reset: true });
    recordAuditEvent({ actorEmail: "designer@kahanievents.in", actorName: "Designer", category: "auth", action: "login", summary: "Signed in to Kanvas" });
    const r = await logs("/api/admin/logs", { token: ADMIN }, adminDeps({ env: { KANVAS_TEAM_ADMIN_EMAILS: ADMINS } }));
    expect(r.json).toMatchObject({ storageMode: "memory", health: { teamDriveDriver: "none" } });
    expect(r.json.events).toHaveLength(1);
  });

  it("AI runs are audited with engine / provider only (never the image or prompt); login once per 30 min", async () => {
    const img = `data:image/png;base64,${png(8, 8).toString("base64")}`;
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.startsWith("https://www.googleapis.com/oauth2/v3/userinfo")) return userinfoFetch(url, init);
      return new Response("{}", { status: 500 });
    });
    const r = await handleImageAiRequest(req("POST", "/api/image-ai", { token: DESIGNER, json: { action: "generate-bg", prompt: "secret prompt refresh_token=abc", width: 512, height: 512 } }), { fetch: f as never, env: {} });
    expect(JSON.parse(r.body)).toMatchObject({ ok: false, fallback: true });
    const r2 = await handleImageAiRequest(req("POST", "/api/image-ai", { token: DESIGNER, json: { action: "remove-bg", image: img } }), { fetch: f as never, env: {} });
    expect(r2.status).toBe(200);
    for (let i = 0; i < 2; i++) {
      const s = await handleAuthSession(req("POST", "/api/auth/session", { json: { accessToken: DESIGNER, expiresAt: Date.now() + 3_000_000, scopes: "" }, headers: { "x-kanvas-session": "1" } }), { env: { AUTH_SESSION_SECRET: "s".repeat(40) }, fetch: f as never, limiter: new RateLimiter(100, 60_000) });
      expect(JSON.parse(s.body)).toMatchObject({ persisted: true });
    }
    await flushAuditLog();
    const evs = await loadAuditEvents();
    const ai = evs.filter((e) => e.category === "ai");
    expect(ai.map((e) => [e.action, e.status, e.meta?.engine])).toEqual([
      ["ai_bg_generate", "error", "local-fallback"],
      ["ai_remove_bg", "error", "local-fallback"],
    ]);
    expect(JSON.stringify(evs)).not.toMatch(/secret prompt|base64|tok-designer|kanvas_session/);
    expect(evs.filter((e) => e.action === "login")).toHaveLength(1);
  });
});
