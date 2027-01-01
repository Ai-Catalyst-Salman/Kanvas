/* eslint-disable @typescript-eslint/no-explicit-any -- route answers are read as loose JSON in assertions */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 35 (B35-UPLOAD-PDF-IMPORT-NEWTAB-HOME-AUTH-BACK-GUARD):
 * 1. Kahani Team at archive scale: Drive v3 `nextPageToken` paging (250+ items, never truncated at 100), Uploads
 *    image subfolders (<= 4 levels), PDFs (`kind: "pdf"`) in listings / search / the private no-store stream, PDF
 *    upload (magic bytes, 50 MB), "Kahani Drive" manual files with admin-only delete, `_kanvas_system` sealed.
 * 2. Upload & Import validation: magic bytes vs extension vs MIME, size caps, page ranges (<= 30 per batch), slide
 *    sizing, PowerPoint extraction, .kanvas.json schema.
 * 3. Editor launch URLs (allowlists, id regex, 50..8000 px) and the noopener new tab with a blocked-popup fallback.
 * 4. Post-login history: sanitizeNextPath, location.replace for the same-tab hop, OAuth scrub, /login session +
 *    back/forward-cache guard.
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));

import { InFlightLimiter, RateLimiter } from "@/lib/security";
import {
  AUDIT_FILE_NAME,
  GoogleTeamDriver,
  IdentityCache,
  LocalTeamDriver,
  SYSTEM_FOLDER_NAME,
  TEAM_PAGE_SIZE,
  TEAM_PDF_MAX_BYTES,
  TeamDriveService,
  UPLOADS_NAME,
  checkTeamPdf,
  handleTeamDrive,
  itemFromDrive,
  type TeamDeps,
  type TeamDriveDriver,
} from "@/lib/server/teamDrive";
import { createDocument } from "@/lib/factory";
import { parseDocument } from "@/lib/io";
import { IMAGE_MAX_BYTES, PDF_IMPORT_MAX_PAGES, PDF_MAX_BYTES, classifyUpload, defaultPageRange, formatPages, pageBatches, parsePageRange, pdfRenderScale, pdfSlideSize } from "@/lib/uploadImport";
import { importPptx, resolvePart } from "@/lib/pptxImport";
import { LAUNCH_DIM_MAX, LAUNCH_DIM_MIN, clampLaunchDim, isOneShot, launchUrl, newDesignLaunch, openEditorInNewTab, parseLaunch } from "@/lib/editorLaunch";
import { loginNav, safeNextPath, sanitizeNextPath } from "@/lib/nextPath";
import { consumeRedirectCallback, redirectNav } from "@/lib/drive/redirect";
import { creatorLabel } from "@/lib/teamDrive/client";
import { createFakeDrive, FAKE_CLIENT_ID, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import { useDrive } from "@/store/drive";
import { DRIVE_FULL_SCOPE, DRIVE_SCOPE } from "@/lib/drive/config";
import type { GoogleOAuth2 } from "@/lib/drive/auth";
import { releaseHistoryGuard } from "@/lib/historyGuard";
import * as rt from "@/components/editor/drive/driveRuntime";
import LoginScreen from "@/components/login/LoginScreen";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

// ================================================================ 1. team library at archive scale

const IDS: Record<string, Record<string, unknown>> = {
  "tok-a-1234567890": { email: "a@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Asha" },
  "tok-boss-12345678": { email: "boss@kahanievents.in", email_verified: true, hd: "kahanievents.in", name: "Boss" },
  "tok-gmail-1234567": { email: "x@gmail.com", email_verified: true, name: "X" },
};
const A = "tok-a-1234567890";
const BOSS = "tok-boss-12345678";
const GMAIL = "tok-gmail-1234567";
const userinfoFetch = vi.fn(async (_url: string, init?: RequestInit) => {
  const t = (new Headers(init?.headers).get("authorization") ?? "").slice(7);
  return IDS[t] ? new Response(JSON.stringify({ sub: "1", ...IDS[t] }), { status: 200 }) : new Response("{}", { status: 401 });
});
const PNG = new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64"));
const PDF = new TextEncoder().encode("%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n");
const URL0 = "http://127.0.0.1:3101";
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

let deps: TeamDeps;
let svc: TeamDriveService;
let driver: LocalTeamDriver;
let ids: Record<string, string>;
const MANUAL = { kind: "upload" as const, creatorEmail: null as unknown as string };
/** A folder made in Google Drive itself (no Kanvas uploader). */
const DRIVE_FOLDER = { kind: "folder" as const, creatorEmail: null as unknown as string };

async function tree() {
  const dir = mkdtempSync(join(tmpdir(), "kanvas-b35-"));
  dirs.push(dir);
  driver = new LocalTeamDriver(dir);
  svc = new TeamDriveService(driver);
  const asha = { email: "a@kahanievents.in", name: "Asha", admin: false };
  const root = await driver.rootId();
  const uploads = await svc.uploadsId();
  const backups = await svc.createFolder(root, "Canva Backup", asha);
  // A deck dropped straight into Google Drive (no Kanvas appProperties): "Kahani Drive", admin-only delete.
  const manualPdf = await driver.createFile(backups.id, "Sangeet Night 77 pages.pdf", "application/pdf", PDF, { ...MANUAL, kind: "pdf" });
  const ashaPdf = await svc.uploadPdf(PDF, "asha deck.pdf", backups.id, asha);
  const haldi = await driver.createFolder(uploads, "Haldi", DRIVE_FOLDER);
  const haldiImg = await driver.createFile(haldi.id, "haldi-01.png", "image/png", PNG, MANUAL);
  const sys = await driver.createFolder(root, SYSTEM_FOLDER_NAME, { kind: "system", creatorEmail: "system@kahanievents.in" });
  await driver.createFile(sys.id, AUDIT_FILE_NAME, "application/json", new TextEncoder().encode("[]"), { kind: "system", creatorEmail: "system@kahanievents.in" });
  const sysPdf = await driver.createFile(sys.id, "Sangeet secret.pdf", "application/pdf", PDF, { ...MANUAL, kind: "pdf" });
  ids = { root, uploads, backups: backups.id, manualPdf: manualPdf.id, ashaPdf: ashaPdf.id, haldi: haldi.id, haldiImg: haldiImg.id, sys: sys.id, sysPdf: sysPdf.id };
  deps = {
    env: { KANVAS_TEAM_DRIVE_LOCAL_DIR: dir, KANVAS_TEAM_ADMIN_EMAILS: "boss@kahanievents.in", AUTH_SESSION_SECRET: "s".repeat(40) },
    fetch: userinfoFetch as unknown as TeamDeps["fetch"],
    service: svc,
    ipLimiter: new RateLimiter(100000, 60_000),
    fileLimiter: new RateLimiter(100000, 60_000),
    writeLimiter: new RateLimiter(100000, 60_000),
    searchLimiter: new RateLimiter(100000, 60_000),
    inFlight: new InFlightLimiter(16),
    identityCache: new IdentityCache(),
  };
}

async function call(path: string, route: Parameters<typeof handleTeamDrive>[1], o: { token?: string; id?: string | null; method?: string; body?: BodyInit; headers?: Record<string, string>; site?: string } = {}) {
  const h: Record<string, string> = { "sec-fetch-site": o.site ?? "same-origin", host: "127.0.0.1:3101", ...(o.headers ?? {}) };
  if (o.token !== undefined) h.authorization = `Bearer ${o.token}`;
  const r = await handleTeamDrive(new Request(`${URL0}${path}`, { method: o.method ?? "GET", headers: h, body: o.body, duplex: "half" } as RequestInit), route, o.id ?? null, deps);
  const text = typeof r.body === "string" ? r.body : "";
  return { status: r.status, headers: r.headers, raw: r.body, json: text ? (JSON.parse(text) as Record<string, any>) : null };
}

/** Every item of a listing, page by page, following nextPageToken to the end. */
async function allPages(path: (token: string | null) => string, route: "uploads" | "folders", key: "uploads" | "designs" | "pdfs") {
  const seen: string[] = [];
  const items: any[] = [];
  let token: string | null = null;
  let pages = 0;
  do {
    const r = await call(path(token), route, { token: A });
    expect(r.status).toBe(200);
    const got = r.json![key] as { id: string }[];
    expect(got.length).toBeLessThanOrEqual(TEAM_PAGE_SIZE);
    seen.push(...got.map((i) => i.id));
    items.push(...got);
    token = r.json!.nextPageToken;
    pages++;
  } while (token && pages < 20);
  return { seen, pages, items };
}

describe("Batch 35 · Kahani Team archive scale: paging, subfolders, PDFs, manual files, _kanvas_system", () => {
  beforeEach(async () => {
    await tree();
  });

  it("Uploads pages 255 images 100 at a time with nextPageToken (never truncated at 100)", async () => {
    for (let i = 0; i < 254; i++) await driver.createFile(ids.uploads, `img-${String(i).padStart(3, "0")}.png`, "image/png", PNG, i % 2 ? MANUAL : { kind: "upload", creatorEmail: "a@kahanievents.in" });
    const { seen, pages } = await allPages((t) => `/api/team-drive/uploads${t ? `?pageToken=${encodeURIComponent(t)}` : ""}`, "uploads", "uploads");
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(254);
    const first = await call("/api/team-drive/uploads", "uploads", { token: A });
    // One Drive page is 100 children: the Drive-made image subfolder first, then the 99 newest images.
    expect(first.json!.folders.map((f: any) => f.name)).toEqual(["Haldi"]);
    expect(first.json!.uploads).toHaveLength(99);
    expect(first.json!.nextPageToken).toBe("L100");
    expect(first.headers["cache-control"]).toBe("private, no-store");
  }, 60_000);

  it("a team folder pages 260 designs + PDFs; PDFs are kind 'pdf' with a Kahani Drive flag", async () => {
    const asha = { email: "a@kahanievents.in", name: "Asha", admin: false };
    for (let i = 0; i < 130; i++) await svc.saveDesign(ids.backups, `deck ${i}`, { ...createDocument(800, 600), title: `deck ${i}` }, asha);
    for (let i = 0; i < 128; i++) await driver.createFile(ids.backups, `backup-${i}.pdf`, "application/pdf", PDF, { ...MANUAL, kind: "pdf" });
    const designs = await allPages((t) => `/api/team-drive/folders?parentId=${ids.backups}${t ? `&pageToken=${t}` : ""}`, "folders", "designs");
    const pdfs = await allPages((t) => `/api/team-drive/folders?parentId=${ids.backups}${t ? `&pageToken=${t}` : ""}`, "folders", "pdfs");
    expect(new Set(designs.seen).size).toBe(130);
    expect(new Set(pdfs.seen).size).toBe(130); // 128 + the manual deck + Asha's upload
    const manual = pdfs.items.find((p) => p.id === ids.manualPdf);
    expect(manual).toMatchObject({ kind: "pdf", mimeType: "application/pdf", manual: true, creatorEmail: null, canDelete: false });
    expect(creatorLabel(manual)).toBe("Kahani Drive");
  }, 60_000);

  it("a driver without listPage is paged by the service; a bad page token is 400 INVALID_PAGE_TOKEN", async () => {
    const items = Array.from({ length: 250 }, (_, i) => ({ id: `plainItem${String(i).padStart(5, "0")}`, name: `p${i}.png`, kind: "upload" as const, mimeType: "image/png", size: 1, parentId: "uploadsFolder001", createdTime: "", modifiedTime: "", creatorEmail: null, creatorName: null }));
    const plain = { list: async () => items } as unknown as TeamDriveDriver;
    const s = new TeamDriveService(plain);
    const p1 = await s.page("uploadsFolder001", null, ["image/png"]);
    const p3 = await s.page("uploadsFolder001", "L200", ["image/png"]);
    expect([p1.items.length, p1.nextPageToken, p3.items.length, p3.nextPageToken]).toEqual([100, "L100", 50, null]);
    for (const bad of ["x y", "' or 1=1", "a".repeat(2000), "L1;drop"]) {
      const r = await call(`/api/team-drive/uploads?pageToken=${encodeURIComponent(bad)}`, "uploads", { token: A });
      expect(r.status, bad).toBe(400);
      expect(r.json!.code, bad).toBe("INVALID_PAGE_TOKEN");
    }
  });

  it("GoogleTeamDriver.listPage sends Drive v3 pageSize=100 + pageToken, escaped MIME clauses, and returns nextPageToken", async () => {
    const seen: URLSearchParams[] = [];
    const f = vi.fn(async (url: string) => {
      if (url === "https://oauth2.googleapis.com/token") return new Response(JSON.stringify({ access_token: "ya29.SECRET", expires_in: 3600 }), { status: 200 });
      const u = new URL(url);
      seen.push(u.searchParams);
      const token = u.searchParams.get("pageToken");
      const files = Array.from({ length: token ? 20 : 100 }, (_, i) => ({ id: `drivePdf${token ? "b" : "a"}${String(i).padStart(4, "0")}`, name: `Canva ${i}.pdf`, mimeType: "application/pdf", parents: ["folderABC12345"] }));
      return new Response(JSON.stringify({ files, ...(token ? {} : { nextPageToken: "tok_NEXT-page.2" }) }));
    });
    const g = new GoogleTeamDriver({ rootId: "rootFolder00001", clientId: "123-abc.apps.googleusercontent.com", clientSecret: "GOCSPX-secret", refreshToken: "1//refresh-token-value-0001" }, f as never);
    const a = await g.listPage("folderABC12345", { pageToken: null, pageSize: 100, mimes: ["application/pdf", "a'b"] });
    const b = await g.listPage("folderABC12345", { pageToken: a.nextPageToken, pageSize: 500 });
    expect([a.items.length, a.nextPageToken, b.items.length, b.nextPageToken]).toEqual([100, "tok_NEXT-page.2", 20, null]);
    expect(a.items[0]).toMatchObject({ kind: "pdf", creatorEmail: null });
    expect(seen[0].get("pageSize")).toBe("100");
    expect(seen[0].get("q")).toBe("'folderABC12345' in parents and trashed = false and (mimeType = 'application/pdf' or mimeType = 'a\\'b')");
    expect(seen[1].get("pageToken")).toBe("tok_NEXT-page.2");
    expect(seen[1].get("pageSize")).toBe("100"); // clamped
    expect(itemFromDrive({ id: "manualPdf000001", name: "Deck.PDF", mimeType: "application/pdf" })).toMatchObject({ kind: "pdf", creatorEmail: null });
  });

  it("Uploads subfolders open <= 4 levels below Uploads; team folders, _kanvas_system and deeper folders are 403", async () => {
    const r = await call(`/api/team-drive/uploads?folderId=${ids.haldi}`, "uploads", { token: A });
    expect(r.status).toBe(200);
    expect(r.json!.uploads.map((u: any) => u.id)).toEqual([ids.haldiImg]);
    expect(r.json!.breadcrumbs.map((c: any) => c.name)).toEqual([UPLOADS_NAME, "Haldi"]);
    let parent = ids.haldi;
    const chain: string[] = [];
    for (let d = 2; d <= 5; d++) {
      parent = (await driver.createFolder(parent, `L${d}`, DRIVE_FOLDER)).id;
      chain.push(parent);
    }
    expect((await call(`/api/team-drive/uploads?folderId=${chain[2]}`, "uploads", { token: A })).status).toBe(200); // depth 4
    const level4 = await call(`/api/team-drive/uploads?folderId=${chain[2]}`, "uploads", { token: A });
    expect(level4.json!.folders).toEqual([]); // depth 5 is not offered
    for (const id of [chain[3], ids.backups, ids.sys, ids.root]) {
      const x = await call(`/api/team-drive/uploads?folderId=${id}`, "uploads", { token: A });
      expect(x.status, id).toBe(403);
    }
  });

  it("PDF search + private no-store stream; disguised / oversized / cross-site / anonymous uploads are refused", async () => {
    const s = await call(`/api/team-drive/search?q=${encodeURIComponent("sangeet")}`, "search", { token: A });
    expect(s.json!.items.map((i: any) => [i.kind, i.path])).toEqual([["pdf", ["Kanvas", "Canva Backup"]]]); // never the _kanvas_system copy
    const f = await call(`/api/team-drive/file/${ids.manualPdf}`, "file", { token: A, id: ids.manualPdf });
    expect(f.status).toBe(200);
    expect(f.headers).toMatchObject({ "content-type": "application/pdf", "cache-control": "private, no-store", "x-content-type-options": "nosniff", "cross-origin-resource-policy": "same-origin" });
    expect(Buffer.from(f.raw as Uint8Array).toString("latin1").startsWith("%PDF-")).toBe(true);
    const up = (body: Uint8Array, o: { token?: string; site?: string; type?: string; parent?: string } = {}) =>
      call("/api/team-drive/uploads", "uploads", { token: o.token ?? A, site: o.site, method: "POST", body: body as BodyInit, headers: { "content-type": o.type ?? "application/pdf", "x-kanvas-filename": "new deck.pdf", ...(o.parent ? { "x-kanvas-parent": o.parent } : {}) } });
    const ok = await up(PDF, { parent: ids.backups });
    expect(ok.status).toBe(200);
    expect(ok.json!.upload).toMatchObject({ kind: "pdf", name: "new deck.pdf", creatorEmail: "a@kahanievents.in" });
    expect((await up(PNG)).json!.code).toBe("INVALID_PDF"); // a PNG posing as a PDF
    expect((await up(new TextEncoder().encode("<html><script>alert(1)</script></html>"))).json!.code).toBe("INVALID_PDF");
    expect((await up(PDF, { parent: ids.sys })).status).toBe(403); // never into _kanvas_system
    expect((await up(PDF, { parent: "../etc/passwd" })).status).toBe(400);
    expect((await up(PDF, { site: "cross-site" })).status).toBe(403);
    expect((await up(PDF, { token: GMAIL })).status).toBe(403);
    const anon = await handleTeamDrive(new Request(`${URL0}/api/team-drive/uploads`, { method: "POST", headers: { "sec-fetch-site": "same-origin", "content-type": "application/pdf" }, body: PDF as BodyInit }), "uploads", null, deps);
    expect(anon.status).toBe(401);
    const huge = new Uint8Array(TEAM_PDF_MAX_BYTES + 1);
    huge.set(PDF.subarray(0, 8));
    expect((await up(huge)).status).toBe(413);
    expect(checkTeamPdf(PDF)).toBe(true);
    expect(checkTeamPdf(new TextEncoder().encode("%PDF-1.4 truncated"))).toBe(false); // no %%EOF
  });

  it("manual 'Kahani Drive' files: a non-admin delete is 403, an admin's is 200; an uploader deletes their own PDF", async () => {
    const del = (id: string, token: string) => call(`/api/team-drive/item/${id}`, "item", { token, id, method: "DELETE" });
    expect((await del(ids.manualPdf, A)).status).toBe(403);
    expect((await del(ids.haldiImg, A)).status).toBe(403);
    expect((await del(ids.ashaPdf, A)).status).toBe(200);
    expect((await del(ids.manualPdf, BOSS)).status).toBe(200);
    expect(await driver.get(ids.manualPdf)).toBeNull();
  });

  it("_kanvas_system stays invisible: a PDF stored inside it is 403 to stream and to delete (even for an admin)", async () => {
    const listing = await call("/api/team-drive/folders", "folders", { token: BOSS });
    expect(JSON.stringify(listing.json)).not.toContain(SYSTEM_FOLDER_NAME);
    for (const id of [ids.sysPdf, ids.sys]) {
      expect((await call(`/api/team-drive/file/${id}`, "file", { token: BOSS, id })).status, id).toBe(403);
      expect((await call(`/api/team-drive/item/${id}`, "item", { token: BOSS, id, method: "DELETE" })).status, id).toBe(403);
    }
    expect((await call(`/api/team-drive/search?q=secret`, "search", { token: BOSS })).json!.total).toBe(0);
    expect(await driver.get(ids.sysPdf)).not.toBeNull();
  });
});

// ================================================================ 2. Upload & Import validation

const f = (name: string, type: string, size = 1000) => ({ name, type, size });
const bytes = (...parts: (string | number[])[]) => new Uint8Array(parts.flatMap((p) => (typeof p === "string" ? [...Buffer.from(p, "latin1")] : p)));
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const WEBP = bytes("RIFF", [0, 0, 0, 0], "WEBPVP8 ");
const ZIP = bytes([0x50, 0x4b, 0x03, 0x04, 20, 0]);

describe("Batch 35 · upload classification, page ranges and slide sizing", () => {
  it("accepts real files by magic bytes + extension + MIME", () => {
    expect(classifyUpload(f("a.png", "image/png"), PNG)).toMatchObject({ ok: true, kind: "image" });
    expect(classifyUpload(f("a.JPG", "image/jpeg"), JPEG)).toMatchObject({ ok: true, kind: "image" });
    expect(classifyUpload(f("a.webp", ""), WEBP)).toMatchObject({ ok: true, kind: "image" });
    expect(classifyUpload(f("logo.svg", "image/svg+xml"), bytes('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"/>'))).toMatchObject({ ok: true, kind: "svg" });
    expect(classifyUpload(f("deck.pdf", "application/pdf"), PDF)).toMatchObject({ ok: true, kind: "pdf" });
    expect(classifyUpload(f("deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation"), ZIP)).toMatchObject({ ok: true, kind: "pptx" });
    expect(classifyUpload(f("x.kanvas.json", "application/json"), bytes('  {"schemaVersion":1}'))).toMatchObject({ ok: true, kind: "kanvas" });
  });

  it("refuses disguised, oversized, empty and unsupported files", () => {
    expect(classifyUpload(f("photo.png", "image/png"), PDF)).toMatchObject({ ok: false, code: "MISMATCH" }); // a PDF renamed .png
    expect(classifyUpload(f("deck.pdf", "application/pdf"), bytes("<html><script>x</script>"))).toMatchObject({ ok: false, code: "MISMATCH" });
    expect(classifyUpload(f("deck.pdf", "text/html"), PDF)).toMatchObject({ ok: false, code: "MISMATCH" });
    expect(classifyUpload(f("a.jpg", "image/jpeg"), PNG)).toMatchObject({ ok: false, code: "MISMATCH" });
    expect(classifyUpload(f("setup.pptx", ""), bytes("MZ\x90\x00"))).toMatchObject({ ok: false, code: "MISMATCH" }); // an .exe
    expect(classifyUpload(f("x.svg", "image/svg+xml"), bytes("<html><body>"))).toMatchObject({ ok: false, code: "MISMATCH" });
    expect(classifyUpload(f("x.json", "application/json"), bytes("[1,2]"))).toMatchObject({ ok: false, code: "MISMATCH" });
    expect(classifyUpload(f("big.png", "image/png", IMAGE_MAX_BYTES + 1), PNG)).toMatchObject({ ok: false, code: "TOO_LARGE" });
    expect(classifyUpload(f("big.pdf", "application/pdf", PDF_MAX_BYTES + 1), PDF)).toMatchObject({ ok: false, code: "TOO_LARGE" });
    expect(classifyUpload(f("e.png", "image/png", 0), new Uint8Array())).toMatchObject({ ok: false, code: "EMPTY" });
    expect(classifyUpload(f("doc.docx", ""), ZIP)).toMatchObject({ ok: false, code: "UNSUPPORTED" });
  });

  it("page ranges: 1–20 default for a long deck, batches, <= 30 per import, strict parsing", () => {
    expect(defaultPageRange(2)).toBe("1–2");
    expect(defaultPageRange(77)).toBe("1–20");
    expect(pageBatches(77)).toEqual(["1–20", "21–40", "41–60", "61–77"]);
    expect(parsePageRange("1-20", 77)).toEqual({ ok: true, pages: Array.from({ length: 20 }, (_, i) => i + 1), label: "1–20" });
    expect(parsePageRange("61–77", 77)).toMatchObject({ ok: true, label: "61–77" });
    expect(parsePageRange("3, 5, 8-10, 5", 12)).toMatchObject({ ok: true, pages: [3, 5, 8, 9, 10], label: "3, 5, 8–10" });
    expect(parsePageRange("all", 2)).toMatchObject({ ok: true, pages: [1, 2] });
    expect(parsePageRange("all", 77).ok).toBe(false); // 77 > 30
    expect(parsePageRange("1-31", 77).ok).toBe(false);
    expect(parsePageRange("1-30", 77)).toMatchObject({ ok: true });
    expect(parsePageRange(`1-${PDF_IMPORT_MAX_PAGES}, 40`, 77).ok).toBe(false);
    for (const bad of ["0", "78", "10-5", "1-", "abc", "1;2", "<script>"]) expect(parsePageRange(bad, 77).ok, bad).toBe(false);
    expect(formatPages([1, 2, 3, 7])).toBe("1–3, 7");
  });

  it("slides keep the PDF page aspect at 1920 px (50..8000) and render ~2000 px, <= 8 MP", () => {
    expect(pdfSlideSize(842, 595)).toEqual({ width: 1920, height: 1357 }); // A4 landscape
    expect(pdfSlideSize(612, 792)).toEqual({ width: 1484, height: 1920 }); // Letter portrait
    expect(pdfSlideSize(14400, 10)).toEqual({ width: 1920, height: 50 });
    const s = pdfRenderScale(842, 595);
    expect(Math.round(842 * s)).toBe(2000);
    const big = pdfRenderScale(3000, 3000);
    expect(3000 * big * 3000 * big).toBeLessThanOrEqual(8_000_000 + 1);
  });

  it("a .kanvas.json must be schemaVersion 1 and valid", () => {
    expect(parseDocument(JSON.stringify(createDocument(800, 600))).ok).toBe(true);
    expect(parseDocument(JSON.stringify({ ...createDocument(), schemaVersion: 2 })).ok).toBe(false);
    expect(parseDocument('{"schemaVersion":1,"pages":"x"}').ok).toBe(false);
  });

  it("PowerPoint: slides, pictures (magic-checked) and text boxes become editable slides; external / EMF parts are skipped", async () => {
    const JSZip = (await import("jszip")).default;
    const zip = new JSZip();
    const P = 'xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    zip.file("ppt/presentation.xml", `<p:presentation ${P}><p:sldIdLst><p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/></p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/></p:presentation>`);
    zip.file("ppt/_rels/presentation.xml.rels", `<Relationships><Relationship Id="rId1" Target="slides/slide1.xml"/><Relationship Id="rId2" Target="slides/slide2.xml"/></Relationships>`);
    const pic = (rid: string, x: number) => `<p:pic><p:blipFill><a:blip r:embed="${rid}"/></p:blipFill><p:spPr><a:xfrm><a:off x="${x}" y="0"/><a:ext cx="6096000" cy="3429000"/></a:xfrm></p:spPr></p:pic>`;
    zip.file("ppt/slides/slide1.xml", `<p:sld ${P}><p:cSld><p:spTree>${pic("rId2", 0)}${pic("rId3", 100)}${pic("rId9", 200)}<p:sp><p:spPr><a:xfrm><a:off x="609600" y="4572000"/><a:ext cx="10972800" cy="914400"/></a:xfrm></p:spPr><p:txBody><a:p><a:r><a:rPr sz="4000"/><a:t>Hello Kahani</a:t></a:r></a:p><a:p><a:r><a:t>Sangeet 2027</a:t></a:r></a:p></p:txBody></p:sp></p:spTree></p:cSld></p:sld>`);
    zip.file("ppt/slides/_rels/slide1.xml.rels", `<Relationships><Relationship Id="rId2" Target="../media/image1.png"/><Relationship Id="rId3" Target="../media/vector.emf"/><Relationship Id="rId9" Target="https://evil.example/x.png" TargetMode="External"/></Relationships>`);
    zip.file("ppt/slides/slide2.xml", `<p:sld ${P}><p:cSld><p:spTree/></p:cSld></p:sld>`);
    zip.file("ppt/media/image1.png", PNG);
    zip.file("ppt/media/vector.emf", bytes([1, 0, 0, 0, 0x20, 0x45, 0x4d, 0x46]));
    const r = await importPptx(await zip.generateAsync({ type: "uint8array" }));
    expect([r.width, r.height, r.pages.length, r.totalSlides, r.skippedImages]).toEqual([1920, 1080, 2, 2, 2]);
    const els = r.pages[0].elements as any[];
    expect(els.map((e) => e.type)).toEqual(["image", "text"]);
    expect(els[0]).toMatchObject({ x: 0, y: 0, width: 960, height: 540 });
    expect(els[0].src.startsWith("data:image/png;base64,")).toBe(true);
    expect(els[1].html).toContain("Hello Kahani");
    expect(els[1].fontSize).toBe(Math.round(40 * 12700 * (1920 / 12192000)));
    expect(resolvePart("ppt/slides", "../../../etc/passwd")).toBeNull();
    expect(resolvePart("ppt/slides", "https://x/y")).toBeNull();
    await expect(importPptx(await new JSZip().file("hello.txt", "x").generateAsync({ type: "uint8array" }))).rejects.toThrow(/PowerPoint/);
  });
});

// ================================================================ 3. editor launch URLs + new tab

describe("Batch 35 · editor launch URLs and the noopener new tab", () => {
  it("parses only valid launches", () => {
    expect(parseLaunch("?file=1AbC_drive-File_0042")).toEqual({ kind: "file", id: "1AbC_drive-File_0042" });
    expect(parseLaunch("?teamFile=teamDesign000001")).toEqual({ kind: "teamFile", id: "teamDesign000001" });
    expect(parseLaunch("?importTeamPdf=teamPdf00000001")).toEqual({ kind: "importTeamPdf", id: "teamPdf00000001" });
    expect(parseLaunch("?new=presentation")).toEqual({ kind: "new", preset: "presentation", width: 1920, height: 1080 });
    expect(parseLaunch("?new=reel")).toMatchObject({ width: 1080, height: 1920 });
    expect(parseLaunch("?new=custom&w=1200&h=800")).toEqual({ kind: "new", preset: "custom", width: 1200, height: 800 });
    expect(parseLaunch("?template=luxury-event-pitch")).toEqual({ kind: "template", id: "luxury-event-pitch" });
    expect(parseLaunch("?panel=ai")).toEqual({ kind: "panel", panel: "ai" });
    expect(parseLaunch("?panel=uploads&view=editor")).toEqual({ kind: "panel", panel: "uploads" });
  });

  it("rejects bad ids, unknown presets / panels, ambiguous launches; clamps custom sizes to 50..8000", () => {
    for (const bad of ["?file=../bad", "?file=%3Cscript%3E", "?teamFile=short", "?importTeamPdf=a/b/c/d/e/f/g/h", "?new=__proto__", "?new=toString", "?new=huge", "?panel=admin", "?template=../x", "?template=<b>", "?new=custom&w=abc&h=10", "?new=custom&w=1e9&h=5", "?file=abcdefgh123&new=presentation", "?file=abcdefgh123&file=abcdefgh456", ""])
      expect(parseLaunch(bad), bad).toBeNull();
    expect(parseLaunch("?new=custom&w=10&h=99999")).toEqual({ kind: "new", preset: "custom", width: LAUNCH_DIM_MIN, height: LAUNCH_DIM_MAX });
    expect(clampLaunchDim("-5")).toBeNull();
    expect(launchUrl({ kind: "new", preset: "custom", width: 20000, height: 1 })).toBe("/?new=custom&w=8000&h=50");
    expect(newDesignLaunch({ id: "poster", width: 1414, height: 2000 })).toMatchObject({ preset: "poster" });
    expect(newDesignLaunch({ id: "poster", width: 999, height: 2000 })).toMatchObject({ preset: "custom", width: 999 });
    for (const i of [parseLaunch("?new=presentation")!, parseLaunch("?template=luxury-event-pitch")!, parseLaunch("?panel=ai")!, parseLaunch("?importTeamPdf=teamPdf00000001")!]) {
      expect(isOneShot(i)).toBe(true);
      expect(parseLaunch(launchUrl(i).slice(1))).toEqual(i);
    }
    expect(isOneShot({ kind: "file", id: "abcdefgh123" })).toBe(false);
  });

  it("opens a new tab with no opener; a blocked pop-up falls back to this tab; a non-launch URL is refused", () => {
    const child = { opener: {} as unknown, location: { replace: vi.fn() } };
    const win = { open: vi.fn(() => child as unknown as Window), location: { origin: "https://kanvas-kahani.vercel.app", assign: vi.fn() } };
    expect(openEditorInNewTab("/?new=presentation", win as never)).toBe("new-tab");
    expect(win.open).toHaveBeenCalledWith("about:blank", "_blank");
    expect(child.opener).toBeNull();
    expect(child.location.replace).toHaveBeenCalledWith("https://kanvas-kahani.vercel.app/?new=presentation");
    const blocked = { open: vi.fn(() => null), location: { origin: "https://kanvas-kahani.vercel.app", assign: vi.fn() } };
    expect(openEditorInNewTab("/?file=1AbC_drive-File_0042", blocked as never)).toBe("same-tab");
    expect(blocked.location.assign).toHaveBeenCalledWith("https://kanvas-kahani.vercel.app/?file=1AbC_drive-File_0042");
    for (const bad of ["//evil.com/?new=presentation", "https://evil.com/?new=presentation", "javascript:alert(1)", "/?file=../x", "/admin"]) expect(openEditorInNewTab(bad, win as never), bad).toBe("refused");
    expect(win.open).toHaveBeenCalledTimes(1);
  });

  it("Home launches (cards, squircles, Create, custom size, templates, Kanvas AI, team / shared tabs) open new tabs; rail tabs stay", () => {
    const home = src("components/home/HomeDashboard.tsx");
    expect(home).toMatch(/label="Kanvas AI"[^\n]*launchInNewTab\(\{ kind: "panel", panel: "ai" \}\)/);
    expect(home).toMatch(/data-quick-create=\{p\.id\}[^\n]*onClick=\{\(\) => launchNew\(p\)\}/);
    expect(home).toMatch(/launchInNewTab\(\{ kind: "file", id \}\)/);
    expect(home).toMatch(/onUse=\{\(\) => launchTemplate\(t\)\}/);
    expect(home).toMatch(/<TeamProjects layout="grid" onOpened=\{\(\) => goEditor\(\)\} newTab \/>/);
    expect(home).toMatch(/<SharedWithMeList state=\{shared\} layout="grid" filter=\{query\} newTab \/>/);
    expect(home).toMatch(/label="Projects" icon=\{FolderOpen\} onClick=\{\(\) => goEditor\("projects"\)\}/);
    expect(home).toMatch(/label="Brand" icon=\{Palette\} onClick=\{\(\) => goEditor\("brand"\)\}/);
    expect(home).not.toMatch(/createDesign\(/);
    const editor = src("components/editor/Editor.tsx");
    expect(editor).toMatch(/parseLaunch\(location\.search\)/);
    expect(editor).toMatch(/replaceState\(window\.history\.state, "", "\/\?view=editor"\)/);
  });
});

// ================================================================ 4. post-login history

describe("Batch 35 · sanitizeNextPath, OAuth scrub and the same-tab hop", () => {
  it("accepts same-origin paths and rejects open redirects and /login loops", () => {
    expect(sanitizeNextPath).toBe(safeNextPath);
    for (const ok of ["/", "/?file=abc", "/admin", "/view/1AbC_x?x=1#p2"]) expect(sanitizeNextPath(ok), ok).toBe(ok);
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "\\/evil.com", "javascript:alert(1)", "/login", "/login?next=/admin", "%2F%2Fevil.com", "/%5Cevil.com", "http:/evil.com", "/\u0000x", "", null, undefined])
      expect(sanitizeNextPath(bad as string), String(bad)).toBe("/");
  });

  it("the same-tab Google hop uses location.replace (never assign / href), so Back can't return to it", () => {
    const r = src("lib/drive/redirect.ts");
    expect(r).toMatch(/export const redirectNav = \{ assign: \(url: string\) => window\.location\.replace\(url\) \};/);
    expect(r).not.toMatch(/location\.assign\(|location\.href\s*=/);
    expect(typeof redirectNav.assign).toBe("function");
    expect(src("components/auth/AuthGate.tsx")).not.toMatch(/router\.push\(|location\.href\s*=|location\.assign\(/);
  });

  it("an OAuth callback is scrubbed from the URL at once (replaceState to /login)", () => {
    const history = { replaceState: vi.fn() };
    const r = consumeRedirectCallback({ hash: "#access_token=ya29.x&state=abc&token_type=Bearer", history, storage: null });
    expect(history.replaceState).toHaveBeenCalledWith(null, "", "/login");
    expect(r.kind).toBe("error"); // no stored state: refused, and the token is dropped
  });
});

// ---------------------------------------------------------------- /login guard (jsdom, fake Google)

let fake: ReturnType<typeof createFakeDrive>;
let kept: { accessToken: string; expiresAt: number; email: string; name: string; scopes: string } | null = null;
let root: Root | null = null;
let host: HTMLDivElement;
const replaced: string[] = [];
const realReplace = loginNav.replace;
const flush = async (ms = 80) => {
  for (let i = 0; i < 10; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 10))));
};
function mount() {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(createElement(LoginScreen)));
}
function installGis() {
  const oauth2: GoogleOAuth2 = {
    initTokenClient(cfg) {
      return { requestAccessToken: () => void setTimeout(() => cfg.callback({ access_token: `${FAKE_TOKEN}~rw`, expires_in: 3599, scope: `${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE}` }), 0) };
    },
    revoke: (_t, done) => done?.(),
  };
  window.google = { accounts: { oauth2 } };
}

describe("Batch 35 · /login never shows the form to a signed-in tab (kept session, back/forward cache)", () => {
  beforeEach(async () => {
    fake = createFakeDrive({ user: { displayName: "MIS", emailAddress: "mis@kahanievents.in" } });
    kept = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.startsWith("/api/auth/session")) {
          const m = (init?.method ?? "GET").toUpperCase();
          if (m === "GET") return new Response(JSON.stringify(kept ? { authenticated: true, session: kept } : { authenticated: false }), { status: 200 });
          if (m === "DELETE") kept = null;
          return new Response(JSON.stringify({ ok: true, persisted: false }), { status: 200 });
        }
        return fake.fetch(url, init);
      }),
    );
    installGis();
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    rt.thumbnails.render = async () => new Uint8Array([137, 80, 78, 71]);
    await rt.signOut();
    localStorage.clear();
    sessionStorage.clear();
    router.replace.mockClear();
    replaced.length = 0;
    loginNav.replace = (u: string) => void replaced.push(u);
    releaseHistoryGuard();
  });
  afterEach(async () => {
    if (root) act(() => root!.unmount());
    root = null;
    host?.remove();
    releaseHistoryGuard();
    await rt.signOut();
    loginNav.replace = realReplace;
    vi.unstubAllGlobals();
    delete window.__EASEL_GOOGLE__;
  });

  it("a fresh /login with a kept HttpOnly session restores it and router.replace()s to the sanitized next", async () => {
    kept = { accessToken: `${FAKE_TOKEN}~rw`, expiresAt: Date.now() + 3_000_000, email: "mis@kahanievents.in", name: "MIS", scopes: `${DRIVE_SCOPE} ${DRIVE_FULL_SCOPE}` };
    window.history.replaceState(null, "", "/login?next=%2F%2Fevil.com");
    mount();
    await flush(150);
    expect(useDrive.getState().status).toBe("signedIn");
    expect(router.replace).toHaveBeenCalledWith("/"); // //evil.com never survives
    expect(host.querySelector("[data-login-screen]")).toBeNull();
  });

  it("?signedOut=1 and ?switch=1 never auto-restore (Sign out / Use another account stay on the form)", async () => {
    kept = { accessToken: `${FAKE_TOKEN}~rw`, expiresAt: Date.now() + 3_000_000, email: "mis@kahanievents.in", name: "MIS", scopes: DRIVE_SCOPE };
    for (const q of ["?signedOut=1", "?switch=1"]) {
      window.history.replaceState(null, "", `/login${q}`);
      mount();
      await flush(100);
      expect(useDrive.getState().status, q).not.toBe("signedIn");
      expect(host.querySelector("[data-login-screen]"), q).toBeTruthy();
      act(() => root!.unmount());
      root = null;
      host.remove();
    }
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("a back/forward-cache restore (pageshow persisted) of /login sends a signed-in tab on with location.replace", async () => {
    window.history.replaceState(null, "", "/login?next=%2F%3Ffile%3D1AbC_drive-File_0042");
    mount();
    await flush(60);
    expect(host.querySelector("[data-login-screen]")).toBeTruthy();
    await rt.signIn();
    expect(useDrive.getState().status).toBe("signedIn");
    const ev = new Event("pageshow") as PageTransitionEvent;
    Object.defineProperty(ev, "persisted", { value: true });
    window.dispatchEvent(ev);
    expect(replaced).toEqual(["/?file=1AbC_drive-File_0042"]);
    // Signed out and restored from the cache: nothing kept, so it stays on /login.
    await rt.signOut();
    replaced.length = 0;
    window.dispatchEvent(ev);
    await flush(60);
    expect(replaced).toEqual([]);
  });
});
