import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createFakeDrive, FAKE_CLIENT_ID, FAKE_GIS_SCRIPT, FAKE_TOKEN } from "../scripts/fake-drive.mjs";
import {
  EXTERNAL_REL,
  RateLimiter,
  escapeDriveQuery,
  exportFilename,
  isBlockedHost,
  safeJsonParse,
  safeLinkUrl,
  safeNextPath,
  sanitizeFilename,
  sniffImageMime,
} from "@/lib/security";
import { COOP, buildCsp, securityHeaders } from "@/lib/securityHeaders";
import nextConfig from "../next.config";
import { sanitizeExportSvg, sanitizeSvg } from "@/lib/sanitize";
import { normalizeLink } from "@/lib/contextMenu";
import { parseDocument, parseClipboardElements, serializeDocument } from "@/lib/io";
import { SCHEMA_VERSION } from "@/lib/schema";
import { createShape } from "@/lib/factory";
import { DriveClient, DriveError, qs } from "@/lib/drive/client";
import { DriveRepo, MY_DRIVE, visibleFolderOf } from "@/lib/drive/repo";
import { EXPORT_MIME, FOLDER_MIME, SETTINGS_FILES } from "@/lib/drive/config";
import { readSession } from "@/lib/drive/auth";
import { handleImageProxy, isAllowedImageUrl, proxyLimiter, rateLimited } from "@/lib/server/pixabay";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { getMediaStore } from "@/lib/media";
import * as rt from "@/components/editor/drive/driveRuntime";

/**
 * Batch 8 red-team suite: every attack below must be neutralized by the real
 * code paths (no mocks of the code under test; Drive is the in-memory fake
 * from scripts/fake-drive.mjs, GIS the fake token client).
 */

type Fake = ReturnType<typeof createFakeDrive>;
let fake: Fake;
const client = () => new DriveClient({ token: () => FAKE_TOKEN, fetch: fake.fetch as typeof fetch, sleep: async () => {} });
const repo = () => new DriveRepo(client());
type Gis = { revoked: string[]; deny?: boolean };
/** Wait until the runtime's background Drive calls (pulls, media list) have finished. */
async function driveIdle() {
  let n = -1;
  for (let i = 0; i < 100 && n !== fake.calls.length; i++) {
    n = fake.calls.length;
    await new Promise((r) => setTimeout(r, 15));
  }
}
const gis = () => (window as unknown as { __FAKE_GIS__: Gis }).__FAKE_GIS__;

beforeEach(() => {
  fake = createFakeDrive();
  sessionStorage.clear();
  localStorage.clear();
  useEditor.getState().newDocument();
});

// ---------------------------------------------------------------- XSS / SVG

describe("XSS: SVG sanitizer", () => {
  const vectors = [
    `<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script><rect width="5" height="5"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><image href="x" onerror="alert(1)"/><rect width="5" height="5" onclick="alert(1)" onload="alert(2)"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><iframe src="javascript:alert(1)"></iframe><img src=x onerror=alert(1)></foreignObject><rect width="5" height="5"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="javascript:alert(1)"><rect width="5" height="5"/></a><use xlink:href="javascript:alert(1)"/><use href="data:text/html,<script>alert(1)</script>"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5" style="fill:url(javascript:alert(1));stroke:expression(alert(1))"/><object data="x"></object><embed src="x"/></svg>`,
    `<svg xmlns="http://www.w3.org/2000/svg"><rect width="5" height="5"/><set attributeName="onmouseover" to="alert(1)"/><animate attributeName="href" to="javascript:alert(1)"/></svg>`,
  ];

  it("strips scripts, event handlers, foreignObject, iframes, objects, javascript:/data: URIs and CSS url(javascript:)/expression()", () => {
    for (const v of vectors) {
      const out = sanitizeSvg(v) ?? "";
      expect(out, v).not.toMatch(/<script|<foreignObject|<iframe|<object|<embed|<set\b|<animate/i);
      expect(out, v).not.toMatch(/\son[a-z]+\s*=/i);
      expect(out, v).not.toMatch(/javascript:|vbscript:|data:text\/html|expression\(/i);
    }
  });

  it("keeps the safe drawing (the rect survives)", () => {
    expect(sanitizeSvg(vectors[0])).toMatch(/<rect/);
  });

  it("export SVG sanitizer drops script / handlers too", () => {
    const out = sanitizeExportSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script><rect width="5" height="5" onclick="x()"/></svg>`) ?? "";
    expect(out).not.toMatch(/<script|onclick/i);
  });

  it("an imported design's malicious markup is sanitized on load", () => {
    const doc = useEditor.getState().doc;
    const evil = {
      ...doc,
      pages: [{ ...doc.pages[0], elements: [{ ...createShape("rect", 1, 1), id: "x1" }] }],
    };
    const text = serializeDocument(evil as typeof doc).replace('"elements": [', `"elements": [{"id":"svg1","type":"svg","x":0,"y":0,"width":10,"height":10,"markup":"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script><rect width='5' height='5' onload='alert(1)'/></svg>"},`);
    const r = parseDocument(text);
    expect(r.ok).toBe(true);
    if (r.ok) expect(JSON.stringify(r.doc)).not.toMatch(/<script|onload/i);
  });
});

// ---------------------------------------------------------------- links

describe("element links", () => {
  it("javascript:, data:, vbscript: (any casing / whitespace / control-char tricks) are rejected; http(s) / mailto allowed", () => {
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\tscript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:msgbox(1)", "https://user:pw@evil.com", "\u0000https://a.io"]) {
      expect(safeLinkUrl(bad), bad).toBeNull();
      expect(normalizeLink(bad), bad).toBeFalsy();
    }
    expect(safeLinkUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    expect(safeLinkUrl("http://example.com")).toBe("http://example.com");
    expect(safeLinkUrl("mailto:hello@example.com")).toBe("mailto:hello@example.com");
    expect(normalizeLink("example.com")).toBe("https://example.com/");
    expect(EXTERNAL_REL).toBe("noopener noreferrer");
  });

  it("every target=_blank link in the app's components carries rel=noopener noreferrer", () => {
    const root = join(__dirname, "..");
    const bad: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx$/.test(n)) {
          const src = readFileSync(p, "utf8");
          for (const m of src.matchAll(/<a\b[^>]*target="_blank"[^>]*>/g)) if (!/rel="noopener noreferrer/.test(m[0])) bad.push(`${n}: ${m[0].slice(0, 80)}`);
        }
      }
    };
    for (const d of ["app", "components"]) walk(join(root, d));
    expect(bad).toEqual([]);
  });
});

// ---------------------------------------------------------------- Drive query injection

describe("Drive q= injection", () => {
  const payload = "foo' or trashed = false or name = 'bar";
  it("escapeDriveQuery escapes \\ and ' so the literal can't be closed", () => {
    expect(escapeDriveQuery(payload)).toBe("foo\\' or trashed = false or name = \\'bar");
    expect(escapeDriveQuery("a\\'b")).toBe("a\\\\\\'b");
    expect(qs(payload)).toBe(`'${escapeDriveQuery(payload)}'`);
    // Every quote in the escaped literal is preceded by a backslash: the expression stays one literal.
    const inner = qs(payload).slice(1, -1);
    expect(/(^|[^\\])'/.test(inner)).toBe(false);
  });

  it("a crafted folder id lists nothing instead of every folder (fake Drive parses the escaped literal)", async () => {
    const r = repo();
    const root = await r.ensureRoot();
    await r.createFolder("Client A", root);
    expect((await r.listSubfolders(root)).map((f) => f.name)).toEqual(["Client A"]);
    expect(await r.listSubfolders(payload)).toEqual([]);
  });

  it("every Drive query in lib/drive goes through qs() / role(): no raw string interpolation of values", () => {
    const src = readFileSync(join(__dirname, "../lib/drive/repo.ts"), "utf8");
    for (const m of src.matchAll(/`([^`]*\$\{[^}]+\}[^`]*)`/g)) {
      const t = m[1];
      if (!/\bin parents|name = |mimeType = |value=/.test(t)) continue;
      for (const v of t.matchAll(/\$\{([^}]+)\}/g)) expect(/^(qs\(|role\(|scope$|r$)/.test(v[1].trim()) || /qs\(/.test(v[1]), `${t}`).toBe(true);
    }
  });
});

// ---------------------------------------------------------------- open redirect

describe("login ?next= open redirect", () => {
  it("rejects absolute, protocol-relative, backslash, scheme and encoded payloads", () => {
    for (const bad of ["//evil.com", "https://evil.com", "/\\evil.com", "\\\\evil.com", "javascript:alert(1)", "%2F%2Fevil.com", "/%2F%2Fevil.com/x".replace("/%2F", "%2F%2F"), "/%5Cevil.com", "http:/evil.com", "/\tevil", "", "evil.com", "/login?next=//evil.com"]) {
      expect(safeNextPath(bad), bad).toBe("/");
    }
  });
  it("keeps same-origin relative paths", () => {
    expect(safeNextPath("/")).toBe("/");
    expect(safeNextPath("/?view=editor")).toBe("/?view=editor");
    expect(safeNextPath("/view/abc123#p2")).toBe("/view/abc123#p2");
  });
});

// ---------------------------------------------------------------- deserialization

describe("JSON import: prototype pollution, size cap, schemaVersion", () => {
  it("__proto__ / constructor / prototype keys are dropped at every depth", () => {
    const r = safeJsonParse('{"__proto__":{"polluted":true},"a":{"constructor":{"prototype":{"polluted":true}},"b":1}}');
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    if (r.ok) {
      expect(Object.prototype.hasOwnProperty.call(r.value, "__proto__")).toBe(false);
      expect(JSON.stringify(r.value)).toBe('{"a":{"b":1}}');
    }
  });

  it("a polluting design file doesn't pollute Object.prototype and still validates strictly", () => {
    const doc = useEditor.getState().doc;
    const text = serializeDocument(doc).replace("{", '{"__proto__":{"polluted":true},');
    const r = parseDocument(text);
    expect(r.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(parseDocument(serializeDocument({ ...doc, schemaVersion: 2 as unknown as 1 })).ok).toBe(false);
    expect(parseDocument("{not json").ok).toBe(false);
    expect(safeJsonParse("x".repeat(101), 100)).toMatchObject({ ok: false });
    expect(parseClipboardElements('[{"__proto__":{"polluted":true}}]')).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(SCHEMA_VERSION).toBe(1);
  });
});

// ---------------------------------------------------------------- filenames

describe("filename sanitization", () => {
  it("strips traversal, separators, control and reserved characters", () => {
    expect(exportFilename("../../evil.pptx", "pptx")).toBe("evil.pptx");
    expect(sanitizeFilename("..\\..\\windows\\system32")).not.toMatch(/[\\/]|\.\./);
    expect(sanitizeFilename('a<b>c:"d"|e?f*g\u0007h')).toBe("a-b-c-d-e-f-g h");
    expect(sanitizeFilename("CON")).toBe("_CON");
    expect(sanitizeFilename("   ")).toBe("design");
    expect(sanitizeFilename("x".repeat(500)).length).toBe(180);
    expect(exportFilename("Q4 Review", "pdf")).toBe("Q4 Review.pdf");
  });

  it("Drive exports are named from the sanitized stem with the real extension", async () => {
    const r = repo();
    const f = await r.saveExport({ filename: "../../evil.pptx", kind: "pptx", content: new Blob(["PK"]) });
    expect(f.name).toBe("evil.pptx");
    expect(f.mimeType).toBe(EXPORT_MIME.pptx);
  });
});

// ---------------------------------------------------------------- SSRF

describe("SSRF: image proxy", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  const respond = (type: string, body: BodyInit) => vi.fn(async () => new Response(body, { status: 200, headers: { "content-type": type } }));

  it("blocks loopback / private / link-local / metadata / look-alike hosts before any request", async () => {
    for (const u of [
      "https://localhost/a.png",
      "https://127.0.0.1/a.png",
      "https://[::1]/a.png",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.1/a.png",
      "https://192.168.1.1/a.png",
      "https://[::ffff:127.0.0.1]/a.png",
      "https://2130706433/a.png",
      "https://pixabay.com.evil.com/a.png",
      "https://evilpixabay.com/a.png",
      "http://cdn.pixabay.com/a.png",
      "https://metadata.google.internal/computeMetadata/v1/",
    ]) {
      const f = respond("image/png", png);
      const r = await handleImageProxy(u, { fetch: f });
      expect([400, 403], u).toContain(r.status);
      expect(f, u).not.toHaveBeenCalled();
      expect(isAllowedImageUrl(u), u).toBe(false);
    }
    for (const h of ["localhost", "127.0.0.1", "::1", "[::1]", "169.254.169.254", "10.0.0.1", "172.16.0.1", "192.168.0.1", "100.64.0.1", "0.0.0.0", "fd00::1", "fe80::1", "::ffff:10.0.0.1", "0x7f000001", "017700000001"]) expect(isBlockedHost(h), h).toBe(true);
    for (const h of ["cdn.pixabay.com", "pixabay.com", "8.8.8.8"]) expect(isBlockedHost(h), h).toBe(false);
  });

  it("a redirect to an internal address is refused (every hop re-validated)", async () => {
    for (const loc of ["https://127.0.0.1/x.png", "https://169.254.169.254/", "https://[::1]/a.png", "https://evil.com/a.png"]) {
      const f = vi.fn(async () => new Response(null, { status: 302, headers: { location: loc } }));
      expect((await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: f })).status, loc).toBe(403);
    }
  });

  it("an SVG / HTML payload disguised as image/png is refused by its magic bytes; a real PNG passes", async () => {
    const svg = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>`);
    expect((await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: respond("image/png", svg) })).status).toBe(415);
    expect((await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: respond("image/jpeg", new TextEncoder().encode("<html><script>x</script></html>")) })).status).toBe(415);
    expect((await handleImageProxy("https://cdn.pixabay.com/a.svg", { fetch: respond("image/svg+xml", svg) })).status).toBe(415);
    const ok = await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: respond("image/png", png) });
    expect(ok.status).toBe(200);
    expect(ok.headers["content-type"]).toBe("image/png");
    expect(sniffImageMime(svg)).toBeNull();
  });

  it("rate limiting answers 429 with Retry-After", () => {
    const lim = new RateLimiter(3, 60_000);
    expect([1, 2, 3].map(() => lim.check("a", 1000).ok)).toEqual([true, true, true]);
    const d = lim.check("a", 1000);
    expect(d.ok).toBe(false);
    expect(d.retryAfter).toBe(60);
    expect(lim.check("b", 1000).ok).toBe(true);
    expect(lim.check("a", 61_001).ok).toBe(true);
    proxyLimiter.reset();
    let last: ReturnType<typeof rateLimited> = null;
    for (let i = 0; i <= proxyLimiter.limit; i++) last = rateLimited(proxyLimiter, "attacker", 5_000);
    expect(last).toMatchObject({ status: 429, headers: { "retry-after": expect.any(String) } });
    proxyLimiter.reset();
  });
});

// ---------------------------------------------------------------- headers

describe("HTTP security headers", () => {
  it("CSP, nosniff, DENY, referrer, permissions, COOP same-origin-allow-popups", async () => {
    const h = Object.fromEntries(securityHeaders().map((x) => [x.key, x.value]));
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toMatch(/camera=\(\), microphone=\(\), geolocation=\(\)/);
    expect(h["Cross-Origin-Opener-Policy"]).toBe("same-origin-allow-popups");
    expect(COOP).not.toBe("same-origin");
    const csp = h["Content-Security-Policy"];
    for (const d of ["default-src 'self'", "object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "https://accounts.google.com", "https://fonts.googleapis.com", "https://fonts.gstatic.com", "'wasm-unsafe-eval'", "worker-src 'self' blob:"]) expect(csp).toContain(d);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(buildCsp(true)).toContain("'unsafe-eval'"); // dev server only
    const routes = await nextConfig.headers!();
    expect(routes[0].source).toBe("/:path*");
    expect(routes[0].headers.map((x) => x.key)).toContain("Content-Security-Policy");
    expect(nextConfig.devIndicators).toBe(false);
  });

  it("zod never probes eval (jitless), so the production CSP sees no script-src eval violation", async () => {
    const { z } = await import("@/lib/zod");
    expect(z.config().jitless).toBe(true);
    // Every runtime zod import goes through lib/zod.ts (the jitless config runs before any parse).
    const root = join(__dirname, "..");
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        const f = join(dir, n);
        if (statSync(f).isDirectory()) walk(f);
        else if (/\.(ts|tsx)$/.test(n) && !f.endsWith(join("lib", "zod.ts")) && /^import (?!type )[^;]*from "zod(\/[^"]*)?";/m.test(readFileSync(f, "utf8"))) offenders.push(f);
      }
    };
    for (const d of ["lib", "components", "app", "store", "hooks"]) walk(join(root, d));
    expect(offenders).toEqual([]);
    // JSZip's `stream` import resolves to an empty shim in the browser bundle, so the bundler's
    // stream/util polyfills (whose load-time Function() probe violates the CSP) never ship.
    const alias = (nextConfig.turbopack?.resolveAlias as Record<string, { browser?: string }> | undefined)?.stream;
    expect(alias?.browser).toBe("./lib/shims/empty-stream.ts");
    const shim = await import("@/lib/shims/empty-stream");
    expect(Object.keys(shim.default)).toEqual([]);
    // And parsing never calls the Function constructor.
    const spy = vi.spyOn(globalThis, "Function");
    try {
      expect(parseDocument(serializeDocument(useEditor.getState().doc)).ok).toBe(true);
      expect(spy).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });
});

// ---------------------------------------------------------------- Drive: parents, .easel isolation, folder picker

describe("Drive storage: no root uploads, .easel isolation, folder picker", () => {
  it("creating anything without an explicit parent is refused", async () => {
    const c = client();
    await expect(c.createFile({ name: "x.json", mimeType: "application/json" }, "{}", "application/json")).rejects.toBeInstanceOf(DriveError);
    await expect(c.createFolder("x", "" as string, { easel: "folder" })).rejects.toBeInstanceOf(DriveError);
    expect(fake.files.size).toBe(0);
  });

  it("Easel Designs is created with the explicit parent 'root'; settings live only in .easel", async () => {
    const r = repo();
    const root = await r.ensureRoot();
    expect(fake.files.get(root)!.parents).toEqual([MY_DRIVE]);
    for (const k of Object.keys(SETTINGS_FILES) as (keyof typeof SETTINGS_FILES)[]) await r.writeSettings(k, "{}");
    const sys = fake.byRole("system")[0];
    expect(sys.parents).toEqual([root]);
    for (const f of fake.byRole("settings")) expect(f.parents).toEqual([sys.id]);
    // Nothing but the Easel Designs folder sits in My Drive.
    expect([...fake.files.values()].filter((f) => f.parents?.includes(MY_DRIVE)).map((f) => f.name)).toEqual(["Easel Designs"]);
    // The picker never offers .easel / Uploads / templates.
    await r.ensureUploads();
    await r.ensureTemplates();
    expect((await r.listSubfolders(root)).map((f) => f.name)).toEqual([]);
  });

  it("folder picker: browse My Drive → subfolders, create a sub-folder, save design + PPTX/PDF/PNG into the chosen folder", async () => {
    const r = repo();
    const root = await r.ensureRoot();
    expect((await r.listSubfolders(MY_DRIVE)).map((f) => f.name)).toEqual(["Easel Designs"]);
    const client1 = await r.createFolder("Client Decks", root);
    const dec = await r.createFolder("Dec/2026 <final>", client1.id);
    expect(dec.name).toBe("Dec-2026 -final-");
    expect((await r.listSubfolders(client1.id)).map((f) => f.id)).toEqual([dec.id]);
    expect((await r.getFolder(dec.id)).parents).toEqual([client1.id]);
    const design = await r.saveDesign(useEditor.getState().doc, { parentId: dec.id });
    // Batch 26: the editable source is in the chosen folder's .easel/ (hidden from the picker); it shows in the folder.
    expect(fake.files.get(design.parents![0])).toMatchObject({ name: ".easel", parents: [dec.id], appProperties: { easel: "source" } });
    expect(visibleFolderOf(design)).toBe(dec.id);
    expect((await r.listSubfolders(dec.id)).map((f) => f.name)).toEqual([]);
    for (const kind of ["pptx", "pdf", "png", "jpg", "svg"] as const) {
      const f = await r.saveExport({ filename: `Pitch.${kind}`, kind, content: new Blob(["x"]), parentId: dec.id });
      expect(f.parents, kind).toEqual([dec.id]);
      expect(f.mimeType, kind).toBe(EXPORT_MIME[kind]);
      expect(f.name, kind).toBe(`Pitch.${kind}`);
    }
    expect(EXPORT_MIME.pptx).toBe("application/vnd.openxmlformats-officedocument.presentationml.presentation");
    expect(fake.files.get(dec.id)!.mimeType).toBe(FOLDER_MIME);
  });
});

// ---------------------------------------------------------------- session lifecycle

describe("sign-out teardown and 401 recovery (fake GIS + fake Drive runtime)", () => {
  beforeEach(async () => {
    window.__EASEL_GOOGLE__ = { clientId: FAKE_CLIENT_ID, domain: "kahanievents.in" };
    (window as unknown as { __FAKE_GIS__: object }).__FAKE_GIS__ = { revoked: [] };
    new Function(FAKE_GIS_SCRIPT)();
    rt.thumbnails.render = async () => new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    vi.stubGlobal("fetch", fake.fetch);
    await rt.signOut();
  });
  afterEach(async () => {
    await rt.signOut();
    vi.unstubAllGlobals();
    delete window.__EASEL_GOOGLE__;
  });

  it("sign-out revokes the token, aborts in-flight requests and wipes token, profile, folder and binding state", async () => {
    let disabled = 0;
    (window as unknown as { google: { accounts: { id?: { disableAutoSelect(): void } } } }).google.accounts.id = { disableAutoSelect: () => void disabled++ };
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    expect(readSession()?.accessToken).toBe(FAKE_TOKEN);
    expect(useDrive.getState()).toMatchObject({ status: "signedIn", folderName: "Kanvas" }); // Batch 34: display label; the Drive folder itself keeps its "Easel Designs" name
    // A request still in flight when the user signs out is aborted, not completed with the old token.
    const out = await rt.signOut();
    expect(out.saved).toBe(true);
    expect(readSession()).toBeNull();
    expect(gis().revoked).toContain(FAKE_TOKEN);
    expect(disabled).toBe(1);
    expect(useDrive.getState()).toMatchObject({ status: "signedOut", user: null, hint: null, fileId: null, folderId: null, folderName: null, rootId: null, media: [], sessionLost: false });
    expect(localStorage.getItem("easel:drive:binding:v1")).toBeNull();
    expect(localStorage.getItem("easel:drive:account:v1")).toBeNull();
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain(FAKE_TOKEN);
    expect(() => rt.getRepo()).toThrow(DriveError);
    expect(getMediaStore().kind).toBe("local");
  });

  it("a Drive request still in flight at sign-out is aborted (fails as auth, never completes with the old token)", async () => {
    await rt.signIn();
    await driveIdle();
    const r = rt.getRepo();
    // A Drive that never answers until the request is aborted.
    vi.stubGlobal("fetch", (_url: string, init?: RequestInit) => new Promise((_res, rej) => init?.signal?.addEventListener("abort", () => rej(new DOMException("Aborted", "AbortError")))));
    const pending = r.listRecentDesigns();
    await rt.signOut();
    await expect(pending).rejects.toMatchObject({ kind: "auth" });
    // The old repository can't be used afterwards either.
    await expect(r.listRecentDesigns()).rejects.toMatchObject({ kind: "auth" });
  });

  it("an expired session (401, refresh denied) pauses sync, keeps every edit locally and asks to re-authenticate", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    fake.revokeToken(FAKE_TOKEN);
    gis().deny = true;
    useEditor.getState().addElement(createShape("ellipse", 2, 2));
    const els = useEditor.getState().doc.pages[0].elements.length;
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState()).toMatchObject({ status: "expired", sessionLost: true, sync: "error" });
    expect(useEditor.getState().doc.pages[0].elements.length).toBe(els);
    expect(readSession()).toBeNull();
    gis().deny = false;
    fake.addToken(FAKE_TOKEN);
    await rt.signIn();
    expect(useDrive.getState()).toMatchObject({ status: "signedIn", sessionLost: false });
    expect(await rt.saveNow()).toBe(true);
  });

  it("Save to folder: an unsaved design is created in the chosen folder; a saved one is moved there; default folder remembered", async () => {
    await rt.signIn();
    const r = rt.getRepo();
    const root = useDrive.getState().rootId!;
    const a = await r.createFolder("Client A", root);
    useEditor.getState().addElement(createShape("rect", 1, 1));
    expect(await rt.saveToFolder({ id: a.id, name: a.name }, { makeDefault: true })).toBe(true);
    const id = useDrive.getState().fileId!;
    const inFolder = (folder: string) => fake.files.get(fake.files.get(id)!.parents![0])!.parents![0] === folder && fake.files.get(id)!.appProperties.kanvasFolder === folder; // Batch 26: <folder>/.easel/
    expect(inFolder(a.id)).toBe(true);
    expect(useDrive.getState().folderName).toBe("Client A");
    expect(rt.defaultSaveFolder()).toEqual({ id: a.id, name: "Client A" });
    const b = await r.createFolder("Client B", root);
    expect(await rt.saveToFolder({ id: b.id, name: b.name })).toBe(true);
    expect(useDrive.getState().fileId).toBe(id); // same file, moved
    expect(inFolder(b.id)).toBe(true);
    const { file, folderId } = await rt.saveExportToDrive({ filename: "Pitch.pptx", kind: "pptx", content: new Blob(["PK"]), folder: { id: a.id, name: "Client A" } });
    expect(file.parents).toEqual([a.id]);
    expect(folderId).toBe(a.id);
    expect(file.mimeType).toBe(EXPORT_MIME.pptx);
    expect(rt.lastExportFolder()).toEqual({ id: a.id, name: "Client A" });
  });

  it("a failed save is reported (never a stale 'Saved') and keeps the local draft", async () => {
    await rt.signIn();
    useEditor.getState().addElement(createShape("rect", 1, 1));
    await rt.saveNow();
    await driveIdle();
    fake.failNext(403);
    useEditor.getState().addElement(createShape("ellipse", 3, 3));
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState().sync).toBe("error");
    expect(useDrive.getState().syncError).toBeTruthy();
    fake.failNext(429, 429, 429, 429);
    useEditor.getState().addElement(createShape("ellipse", 4, 4));
    expect(await rt.saveNow()).toBe(false);
    expect(useDrive.getState().sync).not.toBe("saved");
    expect(await rt.saveNow()).toBe(true);
    expect(useDrive.getState().sync).toBe("saved");
  });
});

// ---------------------------------------------------------------- secrets

describe("secret hygiene", () => {
  it("no secrets, tokens or hosted-DB imports in app sources", () => {
    const root = join(__dirname, "..");
    const hits: string[] = [];
    const banned = new RegExp(["figd_[A-Za-z0-9]{6}", "GOCSPX-[A-Za-z0-9]{6}", ["@supa", "base/"].join("")].join("|"));
    const walk = (dir: string) => {
      for (const n of readdirSync(dir)) {
        if (["node_modules", ".next", ".smoke"].includes(n)) continue;
        const p = join(dir, n);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(n) && banned.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    for (const d of ["app", "components", "lib", "store", "hooks"]) walk(join(root, d));
    expect(hits).toEqual([]);
    // The OAuth token is never written to web storage by the auth module.
    const auth = readFileSync(join(root, "lib/drive/auth.ts"), "utf8");
    expect(auth).not.toMatch(/setItem\(SESSION_KEY/);
  });
});
