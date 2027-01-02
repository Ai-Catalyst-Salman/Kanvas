/* eslint-disable @typescript-eslint/no-explicit-any -- route answers are read as loose JSON in assertions */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync, crc32 } from "node:zlib";
import { RateLimiter } from "@/lib/security";
import { AUDIT_FILE_NAME, GoogleTeamDriver, IdentityCache, LocalTeamDriver, SYSTEM_FOLDER_NAME, TeamDriveError, TeamDriveService, handleTeamDrive, type TeamDeps, type TeamRoute } from "@/lib/server/teamDrive";
import {
  ARCHIVE_PREFIX,
  AUDIT_ACTIVE_MAX,
  PART_GRACE_MS,
  PART_PREFIX,
  configureAuditForTests,
  flushAuditLog,
  loadAuditSnapshot,
  normalizeAuditEvent,
  parseStoredLog,
  persistAuditBatch,
  queryAuditEvents,
  recordAuditEvent,
  serializeLog,
  type AuditEvent,
} from "@/lib/server/auditLog";
import { handleAdminLogs } from "@/lib/server/adminLogs";
import { handleActivity, type ActivityDeps } from "@/lib/server/activity";
import { SESSION_COOKIE, handleAuthSession, sealSession, sessionKey } from "@/lib/server/authSession";
import { handleShareNotifyRequest } from "@/lib/server/shareEmail";

// ---------------------------------------------------------------- fixtures

const ORIGIN = "http://127.0.0.1:3101";
const SECRET = "s".repeat(40);
const ADMIN = "salman.shaikh@kahanievents.in";
const T1 = "teammate1@kahanievents.in";
const T2 = "teammate2@kahanievents.in";
const key = sessionKey({ AUTH_SESSION_SECRET: SECRET })!;
const cookieOf = (email: string, name = email.split("@")[0], expiresAt = Date.now() + 3_000_000) => `${SESSION_COOKIE}=${sealSession({ accessToken: "tok-cookie-12345", expiresAt, email, name, picture: null, scopes: "" }, key)}`;
const tokenOf = (email: string) => `tok.${email.replace("@", ".at.")}`;
const userinfo = vi.fn(async (_u: string, init?: RequestInit) => {
  const email = (new Headers(init?.headers).get("authorization") ?? "").slice("Bearer tok.".length).replace(".at.", "@");
  return new Response(JSON.stringify({ sub: "1", email, email_verified: true, hd: "kahanievents.in", name: email.split("@")[0] }));
});

const dirs: string[] = [];
let dir: string;
let env: Record<string, string>;
afterAll(() => {
  configureAuditForTests({ store: undefined, reset: true });
  dirs.forEach((d) => rmSync(d, { recursive: true, force: true }));
});
beforeEach(() => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), "kanvas-b37-"));
  dirs.push(dir);
  env = { KANVAS_TEAM_DRIVE_LOCAL_DIR: dir, KANVAS_TEAM_ADMIN_EMAILS: ADMIN, AUTH_SESSION_SECRET: SECRET };
  newInstance();
});

/** A brand-new serverless container: no RAM state, a new driver, the same storage. */
function newInstance(): TeamDriveService {
  const svc = new TeamDriveService(new LocalTeamDriver(dir));
  configureAuditForTests({ store: svc, reset: true });
  return svc;
}
const ev = (o: Partial<AuditEvent> = {}): AuditEvent => normalizeAuditEvent({ actorEmail: T1, actorName: "T1", category: "auth", action: "login", summary: "Signed in to Kanvas", ...o } as AuditEvent)!;

const items = () => readdirSync(join(dir, "items")).filter((n) => n.endsWith(".json")).map((n) => JSON.parse(readFileSync(join(dir, "items", n), "utf8")) as { id: string; name: string; parentId: string | null; createdTime: string; kind: string });
const named = (n: string) => items().filter((i) => i.name === n);
const body = (id: string) => new Uint8Array(readFileSync(join(dir, "items", `${id}.bin`)));
const mainEvents = () => parseStoredLog(body(named(AUDIT_FILE_NAME)[0].id));

interface Opt {
  cookie?: string;
  token?: string;
  json?: unknown;
  bytes?: Uint8Array;
  headers?: Record<string, string>;
}
function req(method: string, path: string, o: Opt = {}) {
  const h: Record<string, string> = { "sec-fetch-site": "same-origin", ...(method === "GET" ? {} : { origin: ORIGIN }), ...(o.cookie ? { cookie: o.cookie } : {}), ...(o.token ? { authorization: `Bearer ${tokenOf(o.token)}` } : {}), ...(o.json !== undefined ? { "content-type": "application/json" } : o.bytes ? { "content-type": "image/png" } : {}), ...o.headers };
  return new Request(`${ORIGIN}${path}`, { method, headers: h, body: (o.json !== undefined ? JSON.stringify(o.json) : o.bytes) as BodyInit | undefined });
}
const roomy = () => new RateLimiter(100_000, 60_000);
async function logs(query = "", who: Opt = { cookie: cookieOf(ADMIN) }) {
  const r = await handleAdminLogs(req("GET", `/api/admin/audit-logs${query}`, who), { env, fetch: userinfo as never, limiter: roomy(), identityCache: new IdentityCache() });
  return { ...r, json: r.headers["content-type"].startsWith("application/json") ? (JSON.parse(r.body) as any) : null };
}
async function team(route: TeamRoute, method: string, path: string, o: Opt = {}, id: string | null = null) {
  const deps: TeamDeps = { env, fetch: userinfo as never, service: new TeamDriveService(new LocalTeamDriver(dir)), ipLimiter: roomy(), writeLimiter: roomy(), fileLimiter: roomy(), searchLimiter: roomy(), identityCache: new IdentityCache() };
  const r = await handleTeamDrive(req(method, path, o), route, id, deps);
  return { status: r.status, text: String(r.body) };
}
const signIn = (email: string) =>
  handleAuthSession(req("POST", "/api/auth/session", { json: { accessToken: tokenOf(email), expiresAt: Date.now() + 3_000_000, scopes: "" }, headers: { "x-kanvas-session": "1" } }), { env, fetch: userinfo as never, limiter: roomy() });
async function act(json: unknown, o: Opt = { cookie: cookieOf(T1) }, deps: ActivityDeps = {}) {
  const r = await handleActivity(req("POST", "/api/activity", { json, ...o }), { env, userLimiter: roomy(), ipLimiter: roomy(), ...deps });
  return { status: r.status, json: JSON.parse(r.body) as any, headers: r.headers };
}
function png(): Uint8Array {
  const chunk = (t: string, d: Buffer) => {
    const td = Buffer.concat([Buffer.from(t), d]);
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.from([0, 0, 0, 4, 0, 0, 0, 4, 8, 6, 0, 0, 0]);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(Buffer.alloc(68))), chunk("IEND", Buffer.alloc(0))]));
}

// ---------------------------------------------------------------- durability

describe("Batch 37 · durability across instances and cold starts", () => {
  it("teammate A on instance 1, teammate B on instance 2: the admin on instance 3 sees both, in order", async () => {
    expect((await signIn(T1)).status).toBe(200);
    expect((await team("uploads", "POST", "/api/team-drive/uploads", { token: T1, bytes: png(), headers: { "x-kanvas-filename": "stage.png" } })).status).toBe(200);
    await flushAuditLog();
    newInstance();
    expect((await signIn(T2)).status).toBe(200);
    await flushAuditLog();
    newInstance();
    const r = await logs("?range=today");
    expect(r.status).toBe(200);
    expect(r.json.events.map((e: any) => [e.actorEmail, e.action])).toEqual([[T2, "login"], [T1, "upload_image"], [T1, "login"]]);
    expect(r.json.people.map((p: any) => p.email).sort()).toEqual([T1, T2]);
    expect(r.json.storageHealth).toMatchObject({ mode: "local", totalStored: 3, duplicateFilesMerged: 0, lastErrorCode: null });
    expect(Date.parse(r.json.storageHealth.lastPersistedAt)).toBeGreaterThan(Date.now() - 60_000);
  });

  it("a warm admin instance reads storage on every call (another instance's new event shows at once)", async () => {
    const other = newInstance();
    newInstance(); // the admin's own, warm from here on
    await logs();
    await persistAuditBatch(other, [ev({ actorEmail: T2 })]);
    expect((await logs()).json.events.map((e: any) => e.actorEmail)).toEqual([T2]);
  });

  it("the /api/admin/audit-logs route answers private, no-store, max-age=0", async () => {
    const { GET } = await import("@/app/api/admin/audit-logs/route");
    const r = await GET(req("GET", "/api/admin/audit-logs"));
    expect([r.status, r.headers.get("cache-control"), r.headers.get("x-content-type-options")]).toEqual([401, "private, no-store, max-age=0", "nosniff"]);
  });

  it("25 racing writers on 5 instances, 5 people: no error, valid JSON, all 25 ids", async () => {
    const inst = Array.from({ length: 5 }, () => new TeamDriveService(new LocalTeamDriver(dir)));
    const all = Array.from({ length: 25 }, (_, i) => ev({ actorEmail: `user${i % 5}@kahanievents.in`, summary: `Event ${i}` }));
    const done = await Promise.allSettled(all.map((e, i) => persistAuditBatch(inst[i % 5], [e])));
    expect(done.filter((d) => d.status === "rejected")).toEqual([]);
    newInstance();
    const { events, health } = await loadAuditSnapshot(env);
    expect(new Set(events.map((e) => e.id))).toEqual(new Set(all.map((e) => e.id)));
    expect(health).toMatchObject({ mode: "local", totalStored: 25 });
    for (const f of items().filter((i) => i.name.endsWith(".json"))) expect(() => JSON.parse(new TextDecoder().decode(body(f.id)))).not.toThrow();
  }, 30_000);

  it("25 parallel recordAuditEvent calls in one instance are all stored", async () => {
    const before = Array.from({ length: 25 }, (_, i) => `Event ${i}`);
    before.forEach((summary, i) => recordAuditEvent({ actorEmail: `user${i % 5}@kahanievents.in`, actorName: "", category: "auth", action: "login", summary }));
    await flushAuditLog();
    expect(mainEvents().map((e) => e.summary).sort()).toEqual(before.sort());
  });

  it("an instance that overwrites the log from a stale read loses nothing", async () => {
    const slow = new TeamDriveService(new LocalTeamDriver(dir));
    const fast = new TeamDriveService(new LocalTeamDriver(dir));
    await persistAuditBatch(fast, [ev({ summary: "seed" })]);
    const read = slow.driver.read.bind(slow.driver);
    let once = true;
    slow.driver.read = async (id, max) => {
      const v = await read(id, max);
      if (once && ((once = false), true)) await persistAuditBatch(fast, [ev({ actorEmail: T2, summary: "in between" })]);
      return v;
    };
    await persistAuditBatch(slow, [ev({ actorEmail: ADMIN, summary: "slow" })]);
    newInstance();
    expect((await loadAuditSnapshot(env)).events.map((e) => e.summary).sort()).toEqual(["in between", "seed", "slow"]);
  });

  it("journal parts are trashed only when the stored log names them and they are past the grace period", async () => {
    const svc = newInstance();
    await persistAuditBatch(svc, [ev({ summary: "one" })]);
    await persistAuditBatch(svc, [ev({ summary: "two" })]);
    const parts = () => items().filter((i) => i.name.startsWith(PART_PREFIX));
    expect(parts()).toHaveLength(2);
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.now() + PART_GRACE_MS + 5000);
    await persistAuditBatch(svc, [ev({ summary: "three" })]);
    clock.mockRestore();
    expect(parts()).toHaveLength(1); // only the new one
    expect(mainEvents().map((e) => e.summary).sort()).toEqual(["one", "three", "two"]);
  });
});

// ---------------------------------------------------------------- never destructive

describe("Batch 37 · anti-wipe, duplicates, archives", () => {
  const history = () => Array.from({ length: 15 }, (_, i) => ev({ summary: `History ${i}`, ts: new Date(Date.now() - (i + 1) * 3_600_000).toISOString() }));

  for (const upstream of [500, 429])
    it(`a failed read (${upstream}) of the main log never overwrites it; degraded is reported; the new event is recovered later`, async () => {
      await persistAuditBatch(newInstance(), history());
      const mainId = named(AUDIT_FILE_NAME)[0].id;
      const before = Buffer.from(body(mainId)).toString("base64");
      const svc = newInstance();
      const read = svc.driver.read.bind(svc.driver);
      let tries = 0;
      svc.driver.read = async () => {
        tries++;
        throw new TeamDriveError("STORAGE_ERROR", 502, upstream);
      };
      recordAuditEvent({ actorEmail: ADMIN, actorName: "S", category: "auth", action: "login", summary: "New login" });
      await flushAuditLog();
      expect(tries).toBe(3); // retried with backoff, then gave up
      expect(Buffer.from(body(mainId)).toString("base64")).toBe(before);
      expect(mainEvents()).toHaveLength(15);
      const bad = await logs();
      expect(bad.json.storageHealth).toMatchObject({ mode: "degraded", totalStored: null, lastErrorCode: `DRIVE_HTTP_${upstream}` });
      svc.driver.read = read;
      const ok = await logs();
      expect(ok.json.storageHealth).toMatchObject({ mode: "local", totalStored: 16, lastErrorCode: null });
      expect(ok.json.events.map((e: any) => e.summary)).toContain("New login");
    }, 20_000);

  it("a damaged main log is never overwritten nor taken for empty; new events stay in the journal", async () => {
    await persistAuditBatch(newInstance(), history());
    const mainId = named(AUDIT_FILE_NAME)[0].id;
    writeFileSync(join(dir, "items", `${mainId}.bin`), '{"version":2,"rows":[["trunc');
    newInstance();
    recordAuditEvent({ actorEmail: T2, actorName: "", category: "auth", action: "login", summary: "After damage" });
    await flushAuditLog();
    expect(Buffer.from(body(mainId)).toString()).toBe('{"version":2,"rows":[["trunc');
    newInstance();
    const r = await loadAuditSnapshot(env);
    expect(r.health).toMatchObject({ mode: "degraded", lastErrorCode: "AUDIT_LOG_CORRUPT" });
    expect(r.events).toHaveLength(16); // both journal parts are still there
  });

  it("a failed listing never creates a new log", async () => {
    await persistAuditBatch(newInstance(), history());
    const svc = newInstance();
    svc.driver.findChildren = async () => {
      throw new TeamDriveError("STORAGE_ERROR", 502, 403);
    };
    recordAuditEvent({ actorEmail: T2, actorName: "", category: "auth", action: "login", summary: "x" });
    await flushAuditLog();
    expect(named(AUDIT_FILE_NAME)).toHaveLength(1);
    expect(named(SYSTEM_FOLDER_NAME)).toHaveLength(1);
    expect(mainEvents()).toHaveLength(15);
  }, 20_000);

  it("duplicate logs and duplicate system folders (one without its Kanvas mark) merge into the oldest file", async () => {
    const d = new LocalTeamDriver(dir);
    const root = await d.rootId();
    const sys = { kind: "system" as const, creatorEmail: "system@kahanievents.in" };
    const wait = () => new Promise((r) => setTimeout(r, 5));
    const shared = ev({ summary: "shared" });
    const f1 = await d.createFolder(root, SYSTEM_FOLDER_NAME, sys);
    const main = await d.createFile(f1.id, AUDIT_FILE_NAME, "application/json", serializeLog([shared, ev({ summary: "a" })]), sys);
    await wait();
    await d.createFile(f1.id, AUDIT_FILE_NAME, "application/json", serializeLog([shared, ev({ summary: "b", actorEmail: T2 })]), sys);
    await wait();
    const f2 = await d.createFolder(root, SYSTEM_FOLDER_NAME, { ...sys, kind: "folder" });
    await d.createFile(f2.id, AUDIT_FILE_NAME, "application/json", serializeLog([ev({ summary: "c" })]), { ...sys, kind: "upload" });
    newInstance();
    const seen = await loadAuditSnapshot(env);
    expect(seen.events.map((e) => e.summary).sort()).toEqual(["a", "b", "c", "shared"]);
    expect(seen.health).toMatchObject({ mode: "local", duplicateFilesMerged: 3, totalStored: 4 });
    recordAuditEvent({ actorEmail: T1, actorName: "", category: "auth", action: "login", summary: "d" });
    await flushAuditLog();
    expect(parseStoredLog(body(main.id)).map((e) => e.summary).sort()).toEqual(["a", "b", "c", "d", "shared"]);
    expect(named(AUDIT_FILE_NAME)).toHaveLength(3); // history is merged, never deleted
  });

  it(`past ${AUDIT_ACTIVE_MAX} events the oldest move to monthly archives; 'All time' still has every one`, async () => {
    const t0 = Date.parse("2026-11-28T00:00:00Z");
    const many = Array.from({ length: AUDIT_ACTIVE_MAX + 20 }, (_, i) => ev({ summary: `E${i}`, ts: new Date(t0 + i * 20 * 60_000).toISOString() }));
    const svc = newInstance();
    await persistAuditBatch(svc, many);
    expect(mainEvents().length).toBeLessThanOrEqual(AUDIT_ACTIVE_MAX);
    const archives = items().filter((i) => i.name.startsWith(ARCHIVE_PREFIX));
    expect(archives.map((a) => a.name).sort()).toEqual([`${ARCHIVE_PREFIX}2026-11.json`, `${ARCHIVE_PREFIX}2026-12.json`]);
    // The journal part that carried them is spent later; the archives alone must then complete the history.
    for (const p of items().filter((i) => i.name.startsWith(PART_PREFIX))) await svc.driver.remove(p.id);
    newInstance();
    const all = await loadAuditSnapshot(env);
    expect(new Set(all.events.map((e) => e.id)).size).toBe(many.length);
    expect(all.health.totalStored).toBe(many.length);
    const recent = await loadAuditSnapshot(env, Date.parse(mainEvents()[0].ts)); // archives not needed
    expect(recent.health.totalStored).toBe(many.length);
  }, 30_000);

  it("a category / action from a newer version survives a rewrite", async () => {
    const svc = newInstance();
    await persistAuditBatch(svc, [{ ...ev(), action: "future_action" as never, summary: "future" }]);
    await persistAuditBatch(newInstance(), [ev({ summary: "now" })]);
    expect(mainEvents().map((e) => e.action).sort()).toEqual(["future_action", "login"]);
    expect(normalizeAuditEvent({ actorEmail: T1, category: "auth", action: "future_action", summary: "x" } as never)).toBeNull(); // never for new input
  });
});

// ---------------------------------------------------------------- Google Drive calls

describe("Batch 37 · Google Drive requests", () => {
  const cfg = { rootId: "0AKanvasSharedDrive01", clientId: "a", clientSecret: "b", refreshToken: "c" };
  it("finds the system folder with one name query (never pages the whole library), on all drives, oldest first", async () => {
    const urls: URL[] = [];
    let tokens = 0;
    let refuse = true;
    const f = async (u: string, init?: RequestInit) => {
      if (u.includes("oauth2.googleapis")) return new Response(JSON.stringify({ access_token: `t${++tokens}`, expires_in: 3600 }));
      const url = new URL(u);
      urls.push(url);
      if (refuse) {
        refuse = false; // a token revoked early: one fresh exchange, one retry
        return new Response("{}", { status: 401 });
      }
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer t2");
      const q = url.searchParams.get("q") ?? "";
      if (url.searchParams.get("alt") === "media") return new Response(serializeLog([ev({ actorEmail: T2 })]) as BodyInit);
      // The folder as another OAuth client sees it: no appProperties at all.
      if (q.includes(`name = '${SYSTEM_FOLDER_NAME}'`)) return new Response(JSON.stringify({ files: [{ id: "sysfolder0001", name: SYSTEM_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder", createdTime: "2026-12-30T00:00:00Z" }] }));
      if (q.includes("'sysfolder0001' in parents")) return new Response(JSON.stringify({ files: [{ id: "auditfile0001", name: AUDIT_FILE_NAME, mimeType: "application/json", createdTime: "2026-12-30T00:00:00Z", modifiedTime: "2027-01-01T00:00:00Z" }] }));
      return new Response(JSON.stringify({ files: Array.from({ length: 200 }, (_, i) => ({ id: `backup${i}xxxx`, name: `c${i}.pdf`, mimeType: "application/pdf" })), nextPageToken: "more" }));
    };
    configureAuditForTests({ store: new TeamDriveService(new GoogleTeamDriver(cfg, f as never)), reset: true });
    const r = await loadAuditSnapshot({});
    expect(r.events.map((e) => e.actorEmail)).toEqual([T2]);
    expect(r.health).toMatchObject({ mode: "drive", totalStored: 1, lastPersistedAt: "2027-01-01T00:00:00Z" });
    expect(urls).toHaveLength(4); // 401, folder, listing, log
    expect(urls[1].searchParams.get("orderBy")).toBe("createdTime");
    for (const u of urls) expect(u.searchParams.get("supportsAllDrives")).toBe("true");
    for (const u of urls.filter((x) => x.searchParams.has("q"))) expect(u.searchParams.get("includeItemsFromAllDrives")).toBe("true");
  });

  it("a refused refresh token is reported as a bare code, with no secret in the answer", async () => {
    const f = async () => new Response('{"error":"invalid_grant","error_description":"ya29.SECRET"}', { status: 400 });
    configureAuditForTests({ store: new TeamDriveService(new GoogleTeamDriver(cfg, f as never)), reset: true });
    const r = await logs();
    expect(r.json.storageHealth).toEqual({ mode: "degraded", totalStored: null, lastPersistedAt: null, duplicateFilesMerged: 0, lastErrorCode: "OAUTH_REFRESH_FAILED" });
    expect(r.body).not.toMatch(/invalid_grant|ya29|SECRET/);
  });
});

// ---------------------------------------------------------------- security matrix

describe("Batch 37 · POST /api/activity", () => {
  it("logs the session's person whatever the body claims, and cleans the title", async () => {
    const r = await act({ action: "design_saved", target: `  Sharma\u0000\n Wedding ${"x".repeat(300)}`, actorEmail: "boss@kahanievents.in", actorName: "Boss", status: "blocked", ts: "2020-01-01T00:00:00Z", summary: "forged", category: "security" });
    expect(r.status).toBe(202);
    await act({ action: "design_exported", target: "Deck", format: "pptx" });
    await act({ action: "design_exported", target: "Deck", format: "<script>" });
    await flushAuditLog();
    const [e, x, bad] = mainEvents();
    expect(e).toMatchObject({ actorEmail: T1, actorName: "teammate1", status: "ok", category: "design", action: "design_saved" });
    expect(e.summary.startsWith('Saved design "Sharma Wedding xxx')).toBe(true);
    expect(e.targetName!.length).toBeLessThanOrEqual(120);
    expect(Date.parse(e.ts)).toBeGreaterThan(Date.now() - 60_000);
    expect([x.summary, bad.summary]).toEqual(['Exported "Deck" as PPTX', 'Exported "Deck"']);
    expect(JSON.stringify(mainEvents())).not.toMatch(/boss|forged|script/i);
  });

  it("401 / 403 / 400 / 413 / 415 / 405 / 429", async () => {
    const good = { action: "design_saved", target: "x" };
    expect((await act(good, {})).status).toBe(401); // no cookie
    expect((await act(good, { token: T1 })).status).toBe(401); // a bearer token is not the session
    expect((await act(good, { cookie: `${SESSION_COOKIE}=v1.${"A".repeat(80)}` })).status).toBe(401); // tampered
    expect((await act(good, { cookie: cookieOf(T1, "x", Date.now() - 1000) })).status).toBe(401); // expired
    expect((await act(good, { cookie: cookieOf("someone@gmail.com") })).json).toEqual({ ok: false, code: "NOT_WORKSPACE" });
    const cookie = cookieOf(T1);
    expect((await act(good, { cookie, headers: { origin: "https://evil.example" } })).json).toEqual({ ok: false, code: "CROSS_SITE" });
    expect((await act(good, { cookie, headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
    for (const action of ["login", "delete_item", "", 5, null, "__proto__"]) expect((await act({ action, target: "x" }, { cookie })).json).toEqual({ ok: false, code: "INVALID_ACTION" });
    expect((await act([good], { cookie })).status).toBe(400);
    expect((await act({ ...good, target: "x".repeat(5000) }, { cookie })).status).toBe(413);
    expect((await act(good, { cookie, headers: { "content-type": "text/plain" } })).status).toBe(415);
    expect((await handleActivity(req("GET", "/api/activity", { cookie }), { env })).status).toBe(405);
    const { activityUserLimiter } = await import("@/lib/server/activity");
    expect([activityUserLimiter.limit, activityUserLimiter.windowMs]).toEqual([120, 600_000]);
    const userLimiter = new RateLimiter(2, 600_000);
    const burst = [];
    for (let i = 0; i < 3; i++) burst.push(await act(good, { cookie }, { userLimiter }));
    expect(burst.map((b) => b.status)).toEqual([202, 202, 429]);
    expect(Number(burst[2].headers["retry-after"])).toBeGreaterThan(0);
    expect((await act(good, { cookie: cookieOf(T2) }, { userLimiter })).status).toBe(202); // per person
  });
});

describe("Batch 37 · admin API, CSV, sealed system store, hooks", () => {
  it("only admins read the log: 401 / 403 otherwise, with no data", async () => {
    await persistAuditBatch(newInstance(), [ev({ summary: "private line" })]);
    expect((await logs("", {})).status).toBe(401);
    const r = await logs("", { cookie: cookieOf(T1) });
    expect([r.status, r.json]).toEqual([403, { ok: false, code: "ADMIN_ONLY" }]);
    expect((await logs("", { cookie: cookieOf(ADMIN), headers: { origin: "https://evil.example" } })).status).toBe(403);
  });

  it("CSV neutralizes formulas and carries every teammate", async () => {
    await persistAuditBatch(newInstance(), ['=HYPERLINK("http://evil")', "+CMD", "-1+1", "@SUM(A1)"].map((t, i) => ev({ actorEmail: i % 2 ? T1 : T2, summary: t, targetName: t, actorName: t })));
    const r = await logs("?format=csv");
    expect(r.headers).toMatchObject({ "content-type": "text/csv; charset=utf-8", "x-kanvas-audit-storage": "local" });
    for (const cell of ["\"'=HYPERLINK(\"\"http://evil\"\")\"", "\"'+CMD\"", "\"'-1+1\"", "\"'@SUM(A1)\""]) expect(r.body).toContain(cell);
    expect(r.body).not.toMatch(/(^|,)"?[=+\-@\t]/m);
    expect(r.body).toContain(T1);
    expect(r.body).toContain(T2);
  });

  it("_kanvas_system, the log, its parts and archives stay 403 on every team-drive route, even for an admin", async () => {
    const svc = newInstance();
    await persistAuditBatch(svc, [ev()]);
    const folder = named(SYSTEM_FOLDER_NAME)[0].id;
    await svc.driver.createFile(folder, `${ARCHIVE_PREFIX}2026-12.json`, "application/json", serializeLog([ev()]), { kind: "upload", creatorEmail: ADMIN }); // even if its system mark is missing
    // ... and a part that somehow sits outside the system folder.
    const stray = await svc.driver.createFile(await svc.driver.rootId(), `${PART_PREFIX}1_x.json`, "application/json", serializeLog([ev()]), { kind: "design", creatorEmail: ADMIN });
    const sealed = [folder, stray.id, ...items().filter((i) => i.parentId === folder).map((i) => i.id)];
    expect(sealed).toHaveLength(5);
    for (const token of [T1, ADMIN]) {
      for (const id of sealed) {
        const codes = [
          await team("item", "DELETE", `/api/team-drive/item/${id}`, { token }, id),
          await team("design", "GET", `/api/team-drive/designs/${id}`, { token }, id),
          await team("design", "PUT", `/api/team-drive/designs/${id}`, { token, json: { title: "x", doc: {} } }, id),
          await team("file", "GET", `/api/team-drive/file/${id}`, { token }, id),
          await team("folders", "GET", `/api/team-drive/folders?parentId=${id}`, { token }),
          await team("folders", "POST", "/api/team-drive/folders", { token, json: { parentId: id, name: "in" } }),
          await team("uploads", "GET", `/api/team-drive/uploads?folderId=${id}`, { token }),
        ];
        expect(codes.map((c) => c.status)).toEqual(Array(7).fill(403));
      }
      for (const [route, path] of [["folders", "/api/team-drive/folders"], ["uploads", "/api/team-drive/uploads"], ["search", "/api/team-drive/search?q=_kanvas"]] as const) {
        const r = await team(route, "GET", path, { token });
        expect(r.status).toBe(200);
        expect(r.text.replace(/"q":"[^"]*"/, "")).not.toMatch(/_kanvas_/);
      }
    }
  });

  it("sign-out is logged for the cookie's person; signing in again afterwards is a new login", async () => {
    await signIn(T1);
    await signIn(T1); // a token renewal
    const out = (cookie?: string) => handleAuthSession(req("DELETE", "/api/auth/session", { cookie, headers: { "x-kanvas-session": "1" } }), { env });
    expect((await out(cookieOf(T1))).status).toBe(200);
    expect((await out()).status).toBe(200); // nobody: nothing logged
    await signIn(T1);
    await flushAuditLog();
    expect(mainEvents().map((e) => e.action).sort()).toEqual(["login", "login", "logout"]);
  });

  it("a refused share is logged without the recipient", async () => {
    const f = async (u: string, init?: RequestInit) => (u.includes("userinfo") ? userinfo(u, init) : new Response(JSON.stringify({ id: "file12345678901", name: "D", ownedByMe: false, owners: [{ emailAddress: T2 }] })));
    const r = await handleShareNotifyRequest(req("POST", "/api/share/notify", { token: T1, json: { fileId: "file12345678901", recipientEmail: "secret.person@kahanievents.in", role: "viewer", designTitle: "D" } }), { env: {}, fetch: f as never, ipLimiter: roomy(), senderLimiter: roomy() });
    expect([r.status, JSON.parse(r.body).code ?? JSON.parse(r.body).error]).toEqual([403, "NOT_OWNER"]);
    await flushAuditLog();
    expect(mainEvents()[0]).toMatchObject({ actorEmail: T1, status: "blocked", action: "blocked_access" });
    expect(JSON.stringify(mainEvents())).not.toContain("secret.person");
  });

  it("'Last 7 days' starts at midnight IST, so the first day isn't cut at the current time of day", () => {
    const now = Date.parse("2027-01-02T12:00:00Z"); // 17:30 IST
    const at = (ts: string) => queryAuditEvents([ev({ ts })], { range: "7d" }, now).events.length;
    expect(at("2026-12-25T18:31:00Z")).toBe(1); // 26 Dec 00:01 IST
    expect(at("2026-12-25T18:29:00Z")).toBe(0);
  });
});
