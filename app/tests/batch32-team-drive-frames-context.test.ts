/* eslint-disable @typescript-eslint/no-explicit-any -- route answers are read as loose JSON in assertions */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createVerify, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { InFlightLimiter, RateLimiter } from "@/lib/security";
import {
  GoogleTeamDriver,
  IdentityCache,
  LocalTeamDriver,
  TEAM_UPLOAD_MAX_BYTES,
  TeamDriveService,
  childFolderQuery,
  cleanTeamName,
  handleTeamDrive,
  normalizePrivateKey,
  signGoogleServiceAccountJwt,
  teamDriveConfig,
  type TeamDeps,
  type TeamRoute,
} from "@/lib/server/teamDrive";
import { sealSession, sessionKey, SESSION_COOKIE } from "@/lib/server/authSession";
import { createDocument, createFrame, createImage } from "@/lib/factory";
import { getActivePage, undo, useEditor } from "@/store/editor";
import { backgroundImageOf, contextMenuModel, pageContextMenuModel, placeMenu } from "@/lib/contextMenu";
import { useApp } from "@/store/app";
import { openElementMenu } from "@/components/editor/ContextMenu";
import type { FrameElement, ImageElement } from "@/lib/schema";

// ---------------------------------------------------------------- fixtures

function png(w = 4, h = 3): Buffer {
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set([200, 30, 30, 255], y * (w * 4 + 1) + 1 + x * 4);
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
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

const IDS: Record<string, Record<string, unknown>> = {
  "tok-a-1234567890": { email: "a@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Asha" },
  "tok-b-1234567890": { email: "b@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Bhanu" },
  "tok-boss-12345678": { email: "boss@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Boss" },
  "tok-gmail-1234567": { email: "x@gmail.com", email_verified: true, name: "X" },
  "tok-unver-1234567": { email: "u@kahanievents.in", email_verified: false, hd: "kahanievents.in" },
};
const userinfoFetch = vi.fn(async (_url: string, init?: RequestInit) => {
  const t = (new Headers(init?.headers).get("authorization") ?? "").slice(7);
  return IDS[t] ? new Response(JSON.stringify({ sub: "1", ...IDS[t] }), { status: 200 }) : new Response("{}", { status: 401 });
});

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

const URL0 = "http://127.0.0.1:3101";
let deps: TeamDeps;
let svc: TeamDriveService;
let dir: string;

function fresh(extra: Partial<TeamDeps> = {}) {
  dir = mkdtempSync(join(tmpdir(), "kanvas-team-"));
  dirs.push(dir);
  svc = new TeamDriveService(new LocalTeamDriver(dir));
  deps = {
    env: { KANVAS_TEAM_DRIVE_LOCAL_DIR: dir, KANVAS_TEAM_ADMIN_EMAILS: "boss@kahanievents.in", AUTH_SESSION_SECRET: "s".repeat(40) },
    fetch: userinfoFetch as unknown as TeamDeps["fetch"],
    service: svc,
    ipLimiter: new RateLimiter(100000, 60_000),
    fileLimiter: new RateLimiter(100000, 60_000),
    writeLimiter: new RateLimiter(100000, 60_000),
    inFlight: new InFlightLimiter(16),
    identityCache: new IdentityCache(),
    ...extra,
  };
}

type Opt = { token?: string; json?: unknown; bytes?: Uint8Array | ReadableStream; type?: string; headers?: Record<string, string>; site?: string };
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
  return new Request(`${URL0}${path}`, { method, headers: h, body, ...(o.bytes instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);
}
async function call(route: TeamRoute, method: string, path: string, o: Opt = {}, id: string | null = null) {
  const r = await handleTeamDrive(req(method, path, o), route, id, deps);
  const text = typeof r.body === "string" ? r.body : "";
  return { status: r.status, headers: r.headers, body: r.body, json: text ? (JSON.parse(text) as Record<string, any>) : null };
}
const A = "tok-a-1234567890";
const B = "tok-b-1234567890";
const BOSS = "tok-boss-12345678";
const docFor = (title: string) => ({ ...createDocument(800, 600), title });

const upload = (token: string, bytes: Uint8Array = png(), type = "image/png", name = "venue.png") => call("uploads", "POST", "/api/team-drive/uploads", { token, bytes, type, headers: { "x-kanvas-filename": encodeURIComponent(name) } });

// ---------------------------------------------------------------- 1. multi-user sharing

describe("Batch 32 · universal Kahani team library (local driver)", () => {
  beforeEach(() => fresh());

  it("User A's upload, folder and design are immediately visible to User B; B streams real PNG bytes", async () => {
    const up = await upload(A);
    expect(up.status).toBe(200);
    const uploadId = up.json!.upload.id as string;
    const folder = await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { name: "Sharma Wedding" } });
    expect(folder.status).toBe(200);
    const folderId = folder.json!.folder.id as string;
    const saved = await call("designs", "POST", "/api/team-drive/designs", { token: A, json: { parentId: folderId, title: "Mandap moodboard", doc: docFor("Mandap moodboard") } });
    expect(saved.status).toBe(200);
    const designId = saved.json!.design.id as string;

    const list = await call("uploads", "GET", "/api/team-drive/uploads", { token: B });
    expect(list.json!.configured).toBe(true);
    const seen = (list.json!.uploads as any[]).find((u) => u.id === uploadId);
    expect(seen).toMatchObject({ name: "venue.png", creatorEmail: "a@kahanievents.in", canDelete: false, width: 4, height: 3 });

    const root = await call("folders", "GET", "/api/team-drive/folders", { token: B });
    expect(root.json!.breadcrumbs).toEqual([{ id: await svc.driver.rootId(), name: "Kanvas" }]);
    expect((root.json!.folders as any[]).map((f) => f.name)).toEqual(["Sharma Wedding"]); // Uploads (system) is hidden
    const inside = await call("folders", "GET", `/api/team-drive/folders?parentId=${folderId}`, { token: B });
    expect((inside.json!.breadcrumbs as any[]).map((c) => c.name)).toEqual(["Kanvas", "Sharma Wedding"]);
    expect((inside.json!.designs as any[])[0]).toMatchObject({ id: designId, name: "Mandap moodboard", canDelete: false });

    const read = await call("design", "GET", `/api/team-drive/designs/${designId}`, { token: B }, designId);
    expect(read.status).toBe(200);
    expect(read.json!.doc.title).toBe("Mandap moodboard");
    expect(read.json!.canEdit).toBe(false);

    const file = await call("file", "GET", `/api/team-drive/file/${uploadId}`, { token: B }, uploadId);
    expect(file.status).toBe(200);
    expect(file.headers["content-type"]).toBe("image/png");
    expect(file.headers["x-content-type-options"]).toBe("nosniff");
    expect(file.headers["cache-control"]).toBe("private, max-age=3600");
    expect(Buffer.from(file.body as Uint8Array).subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  });

  it("the <img> proxy accepts the HttpOnly session cookie; JSON routes still need the Bearer; ?token= is ignored", async () => {
    const id = (await upload(A)).json!.upload.id as string;
    const key = sessionKey(deps.env as never)!;
    const cookie = `${SESSION_COOKIE}=${sealSession({ accessToken: "x".repeat(20), expiresAt: Date.now() + 600_000, email: "b@kahanievents.in", name: "Bhanu", picture: null, scopes: "" }, key)}`;
    expect((await call("file", "GET", `/api/team-drive/file/${id}`, { headers: { cookie } }, id)).status).toBe(200);
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { headers: { cookie } })).status).toBe(401);
    expect((await call("file", "GET", `/api/team-drive/file/${id}?token=${A}`, {}, id)).status).toBe(401);
    expect((await call("file", "GET", `/api/team-drive/file/${id}`, { headers: { cookie: `${SESSION_COOKIE}=v1.tampered` } }, id)).status).toBe(401);
  });

  // ---------------------------------------------------------------- 2. auth / RBAC

  it("auth gates: 401 anonymous, 403 @gmail / unverified, 403 cross-site", async () => {
    expect((await call("uploads", "GET", "/api/team-drive/uploads")).status).toBe(401);
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { token: "tok-gmail-1234567" })).json).toEqual({ ok: false, code: "NOT_WORKSPACE" });
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { token: "tok-unver-1234567" })).status).toBe(403);
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { token: "tok-nobody-12345" })).status).toBe(401);
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { token: A, site: "cross-site" })).json).toEqual({ ok: false, code: "CROSS_SITE" });
    expect((await call("uploads", "POST", "/api/team-drive/uploads", { token: A, bytes: png(), headers: { origin: "https://evil.example" } })).status).toBe(403);
    const ok = await call("uploads", "GET", "/api/team-drive/uploads", { token: A });
    expect(ok.headers["cache-control"]).toBe("private, no-store");
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
  });

  it("delete RBAC: B can't delete A's upload / folder / design; A and an admin can; root and Uploads never", async () => {
    const up = (await upload(A)).json!.upload.id as string;
    const folder = (await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { name: "Royal Decor" } })).json!.folder.id as string;
    const design = (await call("designs", "POST", "/api/team-drive/designs", { token: A, json: { parentId: folder, title: "Stage", doc: docFor("Stage") } })).json!.design.id as string;
    for (const id of [up, folder, design]) expect((await call("item", "DELETE", `/api/team-drive/item/${id}`, { token: B }, id)).json).toEqual({ ok: false, code: "FORBIDDEN" });
    expect((await call("design", "PUT", `/api/team-drive/designs/${design}`, { token: B, json: { title: "Hijack", doc: docFor("Hijack") } }, design)).status).toBe(403);
    expect((await call("item", "DELETE", `/api/team-drive/item/${up}`, { token: A }, up)).status).toBe(200);
    expect((await call("item", "DELETE", `/api/team-drive/item/${folder}`, { token: A }, folder)).json!.code).toBe("FOLDER_NOT_EMPTY"); // holds a design
    expect((await call("item", "DELETE", `/api/team-drive/item/${folder}`, { token: BOSS }, folder)).status).toBe(200); // admin
    const root = await svc.driver.rootId();
    const uploads = await svc.uploadsId();
    for (const id of [root, uploads]) expect((await call("item", "DELETE", `/api/team-drive/item/${id}`, { token: BOSS }, id)).status).toBe(403);
  });

  // ---------------------------------------------------------------- 3. payload / IDOR / injection

  it("uploads: > 10 MB → 413 even with a lying Content-Length; HTML / SVG / polyglot → 400; GIF accepted", async () => {
    const big = new Uint8Array(TEAM_UPLOAD_MAX_BYTES + 1);
    big.set(png());
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (let o = 0; o < big.length; o += 1 << 20) c.enqueue(big.subarray(o, o + (1 << 20)));
        c.close();
      },
    });
    const r = await call("uploads", "POST", "/api/team-drive/uploads", { token: A, bytes: stream, headers: { "content-length": "100" } });
    expect(r.json).toEqual({ ok: false, code: "UPLOAD_TOO_LARGE" });
    expect(r.status).toBe(413);
    expect((await upload(A, Buffer.from("<html><script>alert(1)</script></html>"), "image/png")).json!.code).toBe("INVALID_IMAGE");
    expect((await upload(A, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), "image/svg+xml")).json!.code).toBe("INVALID_IMAGE");
    expect((await upload(A, Buffer.concat([png(), Buffer.from("<script>alert(1)</script>")]))).json!.code).toBe("INVALID_IMAGE");
    expect((await upload(A, png(), "image/jpeg")).json!.code).toBe("INVALID_IMAGE"); // magic bytes must match the type
    expect((await upload(A, GIF, "image/gif", "dot.gif")).status).toBe(200);
  });

  it("anti-IDOR: bad ids → 400; ids outside the Kanvas root (or in a parent cycle) → 403 OUTSIDE_ROOT", async () => {
    expect((await call("file", "GET", "/api/team-drive/file/x", { token: A }, "../etc/passwd")).json!.code).toBe("INVALID_ID");
    expect((await call("folders", "GET", "/api/team-drive/folders?parentId=..%2F..%2Fetc", { token: A })).json!.code).toBe("INVALID_ID");
    await svc.driver.rootId();
    const plant = (id: string, parentId: string | null) => writeFileSync(join(dir, "items", `${id}.json`), JSON.stringify({ id, name: id, kind: "upload", mimeType: "image/png", size: 1, parentId, createdTime: "", modifiedTime: "", creatorEmail: "a@kahanievents.in", creatorName: null }));
    plant("outsideFile0001", "someOtherDrive01");
    plant("cycleAAAA0001", "cycleBBBB0001");
    plant("cycleBBBB0001", "cycleAAAA0001");
    writeFileSync(join(dir, "items", "outsideFile0001.bin"), png());
    for (const id of ["outsideFile0001", "cycleAAAA0001"]) {
      expect((await call("file", "GET", `/api/team-drive/file/${id}`, { token: A }, id)).json).toEqual({ ok: false, code: "OUTSIDE_ROOT" });
      expect((await call("item", "DELETE", `/api/team-drive/item/${id}`, { token: A }, id)).status).toBe(403);
    }
    expect((await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { parentId: "outsideFile0001", name: "x" } })).status).toBe(403);
    expect((await call("file", "GET", "/api/team-drive/file/NoSuchItem12345", { token: A }, "NoSuchItem12345")).status).toBe(404);
    // a team design is not served as an "image"; Uploads can't hold folders / designs
    const uploads = await svc.uploadsId();
    expect((await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { parentId: uploads, name: "x" } })).status).toBe(403);
  });

  it("folder names, designs, rate limit, busy, unconfigured", async () => {
    for (const name of ["", "   ", "a/b", "a\\b", "x\u0001y", "y".repeat(81), 42]) expect((await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { name } })).json!.code).toBe("INVALID_FOLDER_NAME");
    expect(cleanTeamName("  Royal Decor  ")).toBe("Royal Decor");
    expect((await call("designs", "POST", "/api/team-drive/designs", { token: A, json: { title: "Bad", doc: { schemaVersion: 1, pages: "nope" } } })).json!.code).toBe("INVALID_DESIGN");
    const huge = { ...docFor("Huge"), pages: [{ ...createDocument().pages[0], notes: "n".repeat(5 * 1024 * 1024) }] };
    expect((await call("designs", "POST", "/api/team-drive/designs", { token: A, json: { title: "Huge", doc: huge } })).status).toBe(413);

    fresh({ writeLimiter: new RateLimiter(3, 600_000) });
    for (let i = 0; i < 3; i++) expect((await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { name: `F${i}` } })).status).toBe(200);
    const limited = await call("folders", "POST", "/api/team-drive/folders", { token: A, json: { name: "F4" } });
    expect(limited.status).toBe(429);
    expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);

    fresh({ inFlight: new InFlightLimiter(0) });
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { token: A })).json).toEqual({ ok: false, code: "BUSY" });

    fresh({ service: null });
    expect((await call("uploads", "GET", "/api/team-drive/uploads", { token: A })).json).toEqual({ configured: false, uploads: [] });
    expect((await call("folders", "GET", "/api/team-drive/folders", { token: A })).json!.code).toBe("TEAM_DRIVE_NOT_CONFIGURED");
  });

  it("separate route bundles / instances on one store agree on one Kanvas root and one Uploads folder", async () => {
    const d = mkdtempSync(join(tmpdir(), "kanvas-team-race-"));
    dirs.push(d);
    const services = Array.from({ length: 4 }, () => new TeamDriveService(new LocalTeamDriver(d)));
    const roots = await Promise.all(services.map((x) => x.driver.rootId()));
    expect(new Set(roots).size).toBe(1);
    const uploads = await Promise.all(services.map((x) => x.uploadsId()));
    expect(new Set(uploads).size).toBe(1);
    const fresh2 = new TeamDriveService(new LocalTeamDriver(d));
    expect(await fresh2.driver.rootId()).toBe(roots[0]);
    expect(await fresh2.uploadsId()).toBe(uploads[0]);
    expect((await fresh2.driver.list(roots[0])).filter((i) => i.name === "Uploads")).toHaveLength(1); // losers trashed
  });

  it("configuration: server-only env names, the local dir never on Vercel", () => {
    expect(teamDriveConfig({ KANVAS_TEAM_DRIVE_LOCAL_DIR: "D:/x" })).toEqual({ driver: "local", dir: "D:/x" });
    expect(teamDriveConfig({ KANVAS_TEAM_DRIVE_LOCAL_DIR: "D:/x", VERCEL: "1" })).toBeNull();
    expect(teamDriveConfig({ NEXT_PUBLIC_KANVAS_DRIVE_ROOT_FOLDER_ID: "1AbCdEfGhIjK", NEXT_PUBLIC_KANVAS_DRIVE_SA_EMAIL: "k@p.iam.gserviceaccount.com" })).toBeNull();
    expect(teamDriveConfig({ KANVAS_DRIVE_ROOT_FOLDER_ID: "1AbCdEfGhIjK", KANVAS_DRIVE_SA_EMAIL: "kanvas@proj.iam.gserviceaccount.com", KANVAS_DRIVE_SA_PRIVATE_KEY: "-----BEGIN PRIVATE KEY-----\\nabc\\n-----END PRIVATE KEY-----" })?.driver).toBe("google");
    const src = readFileSync(join(__dirname, "..", "lib/server/teamDrive.ts"), "utf8");
    expect(src).not.toMatch(/NEXT_PUBLIC_KANVAS/);
    for (const r of ["uploads", "folders", "designs", "designs/[id]", "file/[id]", "item/[id]"]) expect(readFileSync(join(__dirname, "..", `app/api/team-drive/${r}/route.ts`), "utf8")).not.toMatch(/export const runtime/);
  });
});

// ---------------------------------------------------------------- 4. Service Account JWT + Google driver

describe("Batch 32 · Google Service Account (pure node:crypto) + Drive v3 driver", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const escaped = pem.replace(/\n/g, "\\n");

  it("signs a valid 3-part RS256 JWT (real or escaped newlines) verified with crypto.createVerify", () => {
    for (const key of [pem, escaped, `"${escaped}"`]) {
      const jwt = signGoogleServiceAccountJwt("kanvas@proj.iam.gserviceaccount.com", key, 1_800_000_000);
      const [h, c, sig] = jwt.split(".");
      expect(jwt.split(".")).toHaveLength(3);
      expect(JSON.parse(Buffer.from(h, "base64url").toString())).toEqual({ alg: "RS256", typ: "JWT" });
      expect(JSON.parse(Buffer.from(c, "base64url").toString())).toEqual({ iss: "kanvas@proj.iam.gserviceaccount.com", scope: "https://www.googleapis.com/auth/drive", aud: "https://oauth2.googleapis.com/token", iat: 1_800_000_000, exp: 1_800_003_600 });
      const v = createVerify("RSA-SHA256");
      v.update(`${h}.${c}`);
      expect(v.verify(publicKey, Buffer.from(sig, "base64url"))).toBe(true);
    }
    expect(normalizePrivateKey(escaped).trim()).toBe(pem.trim());
  });

  it("token exchange once (cached), supportsAllDrives, escaped q, inside-root walk, no secret ever leaks", async () => {
    const ROOT = "rootFolder00001";
    const files: Record<string, any> = {
      uploadsFolder01: { id: "uploadsFolder01", name: "Uploads", mimeType: "application/vnd.google-apps.folder", parents: [ROOT], appProperties: { kanvasKind: "system" } },
      teamFolder00001: { id: "teamFolder00001", name: "Sharma Wedding", mimeType: "application/vnd.google-apps.folder", parents: [ROOT] },
      deepFile0000001: { id: "deepFile0000001", name: "a.png", mimeType: "image/png", parents: ["teamFolder00001"], appProperties: { kanvasKind: "upload", kanvasUploaderEmail: "a@kahanievents.in" } },
      foreignFile0001: { id: "foreignFile0001", name: "secret.png", mimeType: "image/png", parents: ["someoneElseRoot"] },
      someoneElseRoot: { id: "someoneElseRoot", name: "Private", mimeType: "application/vnd.google-apps.folder", parents: [] },
    };
    const calls: { url: string; init?: RequestInit }[] = [];
    const f = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.SECRET-ACCESS", expires_in: 3600 }), { status: 200 });
      const u = new URL(url);
      const m = /\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
      if (m && u.searchParams.get("alt") === "media") return new Response("ya29.SECRET-ACCESS boom", { status: 500 });
      if (m) return files[m[1]] ? new Response(JSON.stringify(files[m[1]])) : new Response("{}", { status: 404 });
      if (u.pathname.endsWith("/drive/v3/files")) {
        const q = u.searchParams.get("q")!;
        const name = /and name = '((?:[^'\\]|\\.)*)'/.exec(q)?.[1]?.replace(/\\(.)/g, "$1");
        return new Response(JSON.stringify({ files: Object.values(files).filter((x) => q.startsWith(`'${x.parents[0]}' in parents`) && (name === undefined || x.name === name)) }));
      }
      return new Response("ya29.SECRET-ACCESS boom", { status: 500 });
    });
    const driver = new GoogleTeamDriver({ rootId: ROOT, clientEmail: "kanvas@proj.iam.gserviceaccount.com", privateKey: escaped }, f as never);
    const s = new TeamDriveService(driver);
    expect((await s.verifyInsideRoot("deepFile0000001")).name).toBe("a.png");
    await expect(s.verifyInsideRoot("foreignFile0001")).rejects.toMatchObject({ code: "OUTSIDE_ROOT", status: 403 });
    expect(await s.uploadsId()).toBe("uploadsFolder01");
    expect(calls.filter((c) => c.url === "https://oauth2.googleapis.com/token")).toHaveLength(1); // cached
    const tokenCall = calls.find((c) => c.url === "https://oauth2.googleapis.com/token")!;
    expect(String(tokenCall.init!.body)).toMatch(/^grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=[\w-]+\.[\w-]+\.[\w-]+$/);
    expect(tokenCall.init!.redirect).toBe("error");
    for (const c of calls.filter((x) => x.url.includes("/drive/v3/"))) {
      expect(c.url).toContain("supportsAllDrives=true");
      expect(new Headers(c.init!.headers).get("authorization")).toBe("Bearer ya29.SECRET-ACCESS");
    }
    expect(childFolderQuery(ROOT, "O'Brien\\x' or name contains '")).toBe(`'${ROOT}' in parents and trashed = false and name = 'O\\'Brien\\\\x\\' or name contains \\'' and mimeType = 'application/vnd.google-apps.folder'`);

    // Through the route: Drive failures leave as bare codes; no token, JWT or key in any answer.
    fresh({ service: s });
    const bad = await call("file", "GET", "/api/team-drive/file/deepFile0000001", { token: A }, "deepFile0000001");
    expect(bad.json).toEqual({ ok: false, code: "STORAGE_ERROR" });
    const outside = await call("file", "GET", "/api/team-drive/file/foreignFile0001", { token: A }, "foreignFile0001");
    expect(outside.status).toBe(403);
    for (const r of [bad, outside]) expect(String(r.body)).not.toMatch(/ya29|SECRET|PRIVATE KEY|eyJ|assertion/);
  });
});

// ---------------------------------------------------------------- frames: drop / clear / detach / Delete key

const els = () => getActivePage().elements;
const pastLen = () => useEditor.temporal.getState().pastStates.length;
function setup(withImage = true) {
  useEditor.getState().newDocument(1000, 800);
  const frame = createFrame("circle", 300, 300);
  useEditor.getState().addElement(frame);
  let img: ImageElement | null = null;
  if (withImage) {
    img = createImage("data:image/png;base64,iVBORw0KGgo=", 400, 200, 700, 500, 1000, 800);
    useEditor.getState().addElement(img);
  }
  return { frame, img };
}
const frameOf = (id: string) => els().find((e) => e.id === id) as FrameElement;

describe("Batch 32 · Canva frame behaviour (atomic undo)", () => {
  it("dropImageIntoFrame: fills the frame (centred cover), removes the standalone image, selects the frame; 1 undo restores both", () => {
    const { frame, img } = setup();
    const before = pastLen();
    expect(useEditor.getState().dropImageIntoFrame(img!.id, frame.id)).toBe(true);
    expect(pastLen()).toBe(before + 1);
    expect(els().map((e) => e.id)).toEqual([frame.id]);
    expect(frameOf(frame.id).image).toMatchObject({ src: img!.src, naturalWidth: 400, naturalHeight: 200, scale: 1, focusX: 0.5, focusY: 0.5 });
    expect(useEditor.getState().selectedIds).toEqual([frame.id]);
    undo();
    expect(els().map((e) => e.id)).toEqual([frame.id, img!.id]);
    expect(frameOf(frame.id).image).toBeUndefined();
  });

  it("a cancelled drag gesture records nothing, then the drop is the only step", () => {
    const { frame, img } = setup();
    const before = pastLen();
    const st = useEditor.getState();
    st.beginGesture();
    st.updateElements([img!.id], { x: 10, y: 10 });
    st.updateElements([frame.id], (e) => (e.type === "frame" ? { image: { src: "data:x", naturalWidth: 1, naturalHeight: 1, scale: 1, focusX: 0.5, focusY: 0.5, flipX: false, flipY: false, adjust: { brightness: 0, contrast: 0, saturation: 0, hue: 0, blur: 0, grayscale: 0, sepia: 0 }, filter: "none" } } : {}));
    st.cancelGesture();
    expect(pastLen()).toBe(before);
    expect(els().find((e) => e.id === img!.id)!.x).toBe(img!.x);
    expect(frameOf(frame.id).image).toBeUndefined();
    st.dropImageIntoFrame(img!.id, frame.id);
    undo();
    expect(els().find((e) => e.id === img!.id)!.x).toBe(img!.x);
  });

  it("Delete key: 1st press clears only the picture (frame stays selected), 2nd press deletes the frame; each 1 undo step", () => {
    const { frame, img } = setup();
    useEditor.getState().dropImageIntoFrame(img!.id, frame.id);
    const p0 = pastLen();
    expect(useEditor.getState().deleteKey()).toBe("image");
    expect(pastLen()).toBe(p0 + 1);
    expect(frameOf(frame.id)).toBeTruthy();
    expect(frameOf(frame.id).image).toBeUndefined();
    expect(useEditor.getState().selectedIds).toEqual([frame.id]);
    expect(useEditor.getState().deleteKey()).toBe("elements");
    expect(els()).toHaveLength(0);
    undo();
    expect(frameOf(frame.id).image).toBeUndefined();
    undo();
    expect(frameOf(frame.id).image?.src).toBe(img!.src);
  });

  it("clearFrameImage keeps shape, box and rotation; a locked frame is untouched", () => {
    const { frame, img } = setup();
    useEditor.getState().updateElements([frame.id], { rotation: 15 });
    useEditor.getState().dropImageIntoFrame(img!.id, frame.id);
    expect(useEditor.getState().clearFrameImage(frame.id)).toBe(true);
    expect(frameOf(frame.id)).toMatchObject({ mask: "circle", x: frame.x, y: frame.y, width: frame.width, height: frame.height, rotation: 15 });
    undo();
    useEditor.getState().updateElements([frame.id], { locked: true });
    expect(useEditor.getState().clearFrameImage(frame.id)).toBe(false);
    expect(frameOf(frame.id).image).toBeTruthy();
  });

  it("detachFrameImage: a standalone image over the frame + empty frame in ONE step; 1 undo restores", () => {
    const { frame, img } = setup();
    useEditor.getState().dropImageIntoFrame(img!.id, frame.id);
    const p0 = pastLen();
    const newId = useEditor.getState().detachFrameImage(frame.id)!;
    expect(pastLen()).toBe(p0 + 1);
    const det = els().find((e) => e.id === newId) as ImageElement;
    expect(det).toMatchObject({ type: "image", src: img!.src, naturalWidth: 400, naturalHeight: 200 });
    expect(det.width).toBeLessThanOrEqual(frame.width);
    expect(els().map((e) => e.id)).toEqual([frame.id, newId]); // just above the frame
    expect(frameOf(frame.id).image).toBeUndefined();
    expect(useEditor.getState().selectedIds).toEqual([newId]);
    undo();
    expect(els().map((e) => e.id)).toEqual([frame.id]);
    expect(frameOf(frame.id).image?.src).toBe(img!.src);
  });
});

// ---------------------------------------------------------------- menus

describe("Batch 32 · menus: filled frame items, Page menu, clamping, native-menu suppression", () => {
  it("a filled frame offers Detach image / Delete image / Delete frame; an empty frame doesn't", () => {
    const { frame, img } = setup();
    useEditor.getState().dropImageIntoFrame(img!.id, frame.id);
    const g = contextMenuModel([frameOf(frame.id)], { canPaste: false });
    const labels = g.flatMap((x) => x.items.map((i) => i.label));
    expect(labels).toEqual(expect.arrayContaining(["Detach image", "Delete image", "Delete frame"]));
    expect(labels).not.toContain("Delete");
    useEditor.getState().clearFrameImage(frame.id);
    const empty = contextMenuModel([frameOf(frame.id)], { canPaste: false }).flatMap((x) => x.items.map((i) => i.label));
    expect(empty).toContain("Delete");
    expect(empty).not.toContain("Detach image");
  });

  it("Page menu model: Paste / Select all / Add, Duplicate, Delete page / Page colour / Detach background image / rulers", () => {
    const g = pageContextMenuModel({ canPaste: false, pageCount: 1, hasBackgroundImage: false, rulers: true });
    const items = g.flatMap((x) => x.items);
    expect(items.map((i) => i.label)).toEqual(["Paste", "Select all", "Add page", "Duplicate page", "Delete page", "Page colour", "Show rulers & guides"]);
    expect(items.find((i) => i.id === "paste")!.disabled).toBe(true);
    expect(items.find((i) => i.id === "deletePage")!.disabled).toBe(true);
    expect(items.find((i) => i.id === "toggleRulers")!.checked).toBe(true);
    const g2 = pageContextMenuModel({ canPaste: true, pageCount: 2, hasBackgroundImage: true, rulers: false }).flatMap((x) => x.items);
    expect(g2.find((i) => i.id === "detachBg")?.label).toBe("Detach background image");
    expect(g2.find((i) => i.id === "deletePage")!.disabled).toBe(false);
    const page = { ...createDocument().pages[0], elements: [{ ...createImage("data:image/png;base64,AA==", 10, 10, 0, 0, 100, 100), x: 0, y: 0, width: 1920, height: 1080, locked: true }] };
    expect(backgroundImageOf(page, { width: 1920, height: 1080 })).toBeTruthy();
    expect(backgroundImageOf({ ...page, elements: [{ ...page.elements[0], locked: false }] }, { width: 1920, height: 1080 })).toBeNull();
  });

  it("menus stay below the top bar and inside the viewport at 375 px and 1440 px", () => {
    for (const [vw, vh] of [
      [375, 812],
      [1440, 900],
    ]) {
      const minTop = 56 + 8;
      for (const [x, y] of [
        [5, 5],
        [vw - 2, vh - 2],
        [vw / 2, 60],
        [-50, -50],
      ]) {
        const r = placeMenu(x, y, 256, 330, vw, vh, 8, minTop);
        expect(r.top).toBeGreaterThanOrEqual(minTop);
        expect(r.left).toBeGreaterThanOrEqual(8);
        expect(r.left + 256).toBeLessThanOrEqual(vw - 8);
        expect(r.top + 330).toBeLessThanOrEqual(vh - 8);
      }
    }
  });

  it("right-click on the empty page / pasteboard: native menu suppressed, Page menu opens; inputs and text editing keep the native menu", () => {
    useEditor.getState().newDocument();
    (document as unknown as { elementsFromPoint: () => Element[] }).elementsFromPoint = () => [];
    const ev = (target: Element) => ({ target, clientX: 400, clientY: 300, preventDefault: vi.fn(), stopPropagation: vi.fn() });
    const pasteboard = document.createElement("div");
    document.body.append(pasteboard);
    const e1 = ev(pasteboard);
    useApp.getState().set({ ctxMenu: null });
    openElementMenu(e1 as never);
    expect(e1.preventDefault).toHaveBeenCalled();
    expect(useApp.getState().ctxMenu).toEqual({ x: 400, y: 300, kind: "page" });
    for (const tag of ["input", "textarea"]) {
      const n = document.createElement(tag);
      document.body.append(n);
      const e2 = ev(n);
      useApp.getState().set({ ctxMenu: null });
      openElementMenu(e2 as never);
      expect(e2.preventDefault).not.toHaveBeenCalled();
      expect(useApp.getState().ctxMenu).toBeNull();
    }
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    editor.setAttribute("data-text-editor", "t1");
    const inner = document.createElement("span");
    editor.append(inner);
    document.body.append(editor);
    const e3 = ev(inner);
    openElementMenu(e3 as never);
    expect(e3.preventDefault).not.toHaveBeenCalled();
    useApp.getState().set({ ctxMenu: null });
  });

  it("the stage never lets a browser text highlight start (select-none; only the edited text is selectable)", () => {
    const stage = readFileSync(join(__dirname, "..", "components/editor/Stage.tsx"), "utf8");
    expect(stage).toMatch(/select-none overflow-auto[^"]*\[&_\[contenteditable=true\]\]:select-text/);
    expect(stage).toContain("window.getSelection()?.removeAllRanges()");
    const view = readFileSync(join(__dirname, "..", "components/editor/ElementView.tsx"), "utf8");
    expect(view.match(/easel-text select-text/g)).toHaveLength(2);
  });
});
