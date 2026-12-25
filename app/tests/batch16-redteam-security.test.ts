import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import JSZip from "jszip";
import {
  InFlightLimiter,
  MAX_QUERY_CHARS,
  RateLimiter,
  clientKey,
  escapeDriveQuery,
  exportFilename,
  isBlockedHost,
  queryTooLong,
  safeJsonParse,
  safeLinkUrl,
  safeNextPath,
  sanitizeFilename,
  stripXmlIllegal,
  xmlSafeDeep,
} from "@/lib/security";
import { HSTS, buildCsp, hstsEnabled, securityHeaders } from "@/lib/securityHeaders";
import {
  PROXY_MAX_BYTES,
  guardStockRequest,
  handleImageProxy,
  isAllowedImageUrl,
  proxyInFlight,
  proxyLimiter,
  searchLimiter,
} from "@/lib/server/pixabay";
import { EVAL_LIMITS, colName, evaluateSheet, toCsv } from "@/lib/sheetFormula";
import { DriveClient, DriveError, isSafeDriveId, multipart } from "@/lib/drive/client";
import { inAllowedDomain } from "@/lib/drive/config";
import { renderSafeHtml, sanitizeExportSvg, sanitizeHtml, sanitizeSvg } from "@/lib/sanitize";
import { imageDimsAllowed, parseClipboardElements, parseDocument } from "@/lib/io";
import { MAX_OP_PIXELS, assertImageOp, runImageOpSync } from "@/lib/imageTools/ops";
import { createShape, createText } from "@/lib/factory";
import { insertPayloadAt } from "@/components/editor/Stage";
import { ElementView } from "@/components/editor/ElementView";
import { useEditor } from "@/store/editor";
import { SAVED_TEMPLATES_KEY, readLocalTemplates } from "@/lib/savedTemplates";
import { parseStarred, parseRecentSearches } from "@/lib/elements";
import { ACCOUNT_KEY, readAccountHint } from "@/lib/drive/auth";
import { buildPptx } from "@/lib/exportFormats";

/**
 * Batch 16 (B16-MASTER-REDTEAM-PENTEST): offensive regression suite. Each
 * describe block replays a confirmed exploit (or a standing guard) against the
 * real code path; the fixes are listed in specs/parity/batch16-redteam-security-audit.md.
 */

const ROOT = join(__dirname, "..");
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

beforeEach(() => {
  useEditor.getState().newDocument();
});

// ---------------------------------------------------------------- 1. drag-drop XSS (F1, High)

describe("F1 cross-origin drop payload cannot inject rich-text HTML", () => {
  const XSS = `<img src=x onerror="window.__b16=1">hi<svg onload="window.__b16=2"></svg>`;

  it("a foreign DND payload {kind:shape, props:{text:{html}}} is sanitized and cannot retype the element", async () => {
    const before = useEditor.getState().doc.pages[0].elements.length;
    const shape = createShape("rect", 0, 0);
    const payload = { kind: "shape", shape: "rect", props: { type: "text", html: XSS, text: { ...(shape.text ?? {}), html: XSS } } } as unknown as Parameters<typeof insertPayloadAt>[0];
    await insertPayloadAt(payload, 300, 300, { drop: true });
    const els = useEditor.getState().doc.pages[0].elements;
    expect(els.length).toBe(before + 1);
    const el = els[els.length - 1];
    expect(el.type).toBe("shape");
    const html = el.type === "shape" ? (el.text?.html ?? "") : "";
    expect(html).not.toMatch(/onerror|onload|<img|<svg/i);
    expect(JSON.stringify(el)).not.toMatch(/onerror|onload/i);
  });

  it("an unknown text preset (\"__proto__\") falls back instead of throwing an unhandled rejection", async () => {
    expect(() => createText("__proto__" as never, 0, 0, "x")).not.toThrow();
    await expect(insertPayloadAt({ kind: "text", preset: "__proto__" } as never, 10, 10)).resolves.toBeUndefined();
  });

  it("render-time sink re-sanitizes: poisoned text / shape HTML never reaches the DOM with handlers", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    const text = { ...createText("body", 100, 100, "x"), html: XSS };
    const shape = { ...createShape("rect", 100, 100), text: { ...(createShape("rect", 0, 0).text ?? ({} as never)), html: XSS } };
    await act(async () => {
      root.render(createElement("div", null, createElement(ElementView, { el: text as never, interactive: false }), createElement(ElementView, { el: shape as never, interactive: false })));
    });
    expect(host.innerHTML).not.toMatch(/onerror|onload|<img|<svg[^>]*onload/i);
    expect(host.textContent).toContain("hi");
    expect((window as unknown as { __b16?: number }).__b16).toBeUndefined();
    await act(async () => root.unmount());
    host.remove();
    expect(renderSafeHtml("<b>ok</b>")).toBe(sanitizeHtml("<b>ok</b>"));
    expect(renderSafeHtml(undefined as never)).toBe("");
  });
});

// ---------------------------------------------------------------- 2. formula engine DoS (F2, F3)

describe("F2/F3 sheet formula engine: deep chains, cycles, range amplification", () => {
  const R = 100;
  const C = 26;
  const ref = (i: number) => `${colName(i % C)}${Math.floor(i / C) + 1}`;
  const evalAll = (g: string[][]) => {
    const t = performance.now();
    const ev = evaluateSheet(g);
    for (let r = 0; r < g.length; r++) for (let c = 0; c < g[0].length; c++) ev.value(r, c);
    return { ev, ms: performance.now() - t };
  };

  it("a 2,600-cell reference chain (max sheet size) evaluates exactly instead of overflowing the stack", () => {
    const g = Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => (r * C + c + 1 >= R * C ? "1" : `=${ref(r * C + c + 1)}+1`)));
    let out: ReturnType<typeof evalAll> | null = null;
    expect(() => (out = evalAll(g))).not.toThrow();
    expect(out!.ev.value(0, 0)).toBe(R * C);
    expect(out!.ev.value(50, 0)).toBe(R * C - 50 * C);
  });

  it("a cycle longer than the stack segment is #CYCLE! and settles fast (memoized)", () => {
    const g = Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => `=${ref((r * C + c + 1) % (R * C))}+1`));
    const { ev, ms } = evalAll(g);
    expect(ev.value(0, 0)).toEqual({ err: "#CYCLE!" });
    expect(ms).toBeLessThan(1500);
  });

  it("30-level diamond DAG (A_n = A_{n+1} + A_{n+1}) is O(N): exact 2^30 well under 50 ms", () => {
    const g = Array.from({ length: 32 }, (_, r) => [r < 30 ? `=A${r + 2}+A${r + 2}` : "1"]);
    const t = performance.now();
    expect(evaluateSheet(g).value(0, 0)).toBe(2 ** 30);
    expect(performance.now() - t).toBeLessThan(50);
  });

  it("self-including SUM over the whole sheet in every cell is bounded (no multi-second freeze)", () => {
    const { ev, ms } = evalAll(Array.from({ length: R }, () => Array.from({ length: C }, () => "=SUM(A1:Z100)")));
    expect(ev.value(99, 25)).toHaveProperty("err");
    expect(ms).toBeLessThan(1500);
    expect(EVAL_LIMITS.steps).toBeGreaterThan(R * C * 10);
  });

  it("shared range aggregation stays exact (1,300 cells x 3 SUMs over 1,300 cells)", () => {
    const g = Array.from({ length: R }, (_, r) => Array.from({ length: C }, (_, c) => (c < 13 ? String(r) : "=SUM(A1:M100)+SUM(A1:M100)")));
    const { ev, ms } = evalAll(g);
    expect(ev.value(0, 20)).toBe(2 * 13 * ((99 * 100) / 2));
    expect(ms).toBeLessThan(1500);
  });

  it("huge ranges and deep nesting fail closed with #ERR!", () => {
    expect(evaluateSheet([["=SUM(A1:ZZ9999)"]]).value(0, 0)).toEqual({ err: "#ERR!" });
    expect(evaluateSheet([["=" + "(".repeat(400) + "1" + ")".repeat(400)]]).value(0, 0)).toEqual({ err: "#ERR!" });
  });
});

// ---------------------------------------------------------------- 3. CSV DDE (F4)

describe("F4 CSV / TSV formula injection bypasses are neutralized on export", () => {
  it("leading whitespace / newline / tab / CR / full-width prefixes get a leading quote", () => {
    for (const s of ["  =cmd|' /C calc'!A0", "\n=HYPERLINK(\"https://evil.test\")", "\t+1+1", "\r@SUM(1,1)", "-2+3+cmd|' /C calc'!A0", " \u00a0=1+1", "＝1+1", "＋cmd", "=1+1", "@SUM(1)"]) {
      const csv = toCsv([[s]]);
      expect(csv.replace(/^"/, "").startsWith("'"), JSON.stringify(s)).toBe(true);
    }
  });
  it("plain text and the raw document formula are untouched", () => {
    expect(toCsv([["hello", "12", "a=b"]])).toBe("hello,12,a=b");
    expect(toCsv([["=1+1"]], { guard: false })).toBe("=1+1");
  });
});

// ---------------------------------------------------------------- 4. Drive REST path pivoting (F5)

describe("F5 Drive ids are allowlisted before they reach a REST path", () => {
  const client = (fetchFn: typeof fetch) => new DriveClient({ token: () => "tok", fetch: fetchFn, sleep: async () => {}, retries: 0 });

  it("'..', 'id?alt=media#', '../../about', '%2f..' and empty ids reject with no network call", async () => {
    const f = vi.fn(async () => new Response("{}", { status: 200 })) as unknown as typeof fetch;
    const c = client(f);
    for (const id of ["..", ".", "id?alt=media#", "../../about", "%2f..", "", "a/b", "a\u0000b", "x".repeat(129)]) {
      await expect(c.get(id)).rejects.toBeInstanceOf(DriveError);
      await expect(c.remove(id)).rejects.toMatchObject({ kind: "invalid" });
      await expect(c.update("abc123", {}, { addParents: `ok123,${id}` })).rejects.toMatchObject({ kind: "invalid" });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("real Drive / fake-drive ids still pass", async () => {
    for (const id of ["1AbC_d-EfGhIjKlMnOpQrStUvWxYz0123", "f0001FakeId", "anyoneWithLink", "perm-1", "root"]) expect(isSafeDriveId(id)).toBe(true);
    const f = vi.fn(async () => new Response(JSON.stringify({ id: "f0001FakeId", name: "a" }), { status: 200 })) as unknown as typeof fetch;
    await expect(client(f).get("f0001FakeId")).resolves.toMatchObject({ id: "f0001FakeId" });
    expect(String((f as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0])).toContain("/files/f0001FakeId?");
  });

  it("Drive q= literals escape backslash before quote (chained \\' payload stays inside the literal)", () => {
    expect(escapeDriveQuery("foo\\' or trashed = false --")).toBe("foo\\\\\\' or trashed = false --");
  });

  it("multipart boundary is CSPRNG-based and unique", () => {
    const a = multipart({}, "x", "text/plain").type;
    const b = multipart({}, "x", "text/plain").type;
    expect(a).not.toBe(b);
    expect(a).toMatch(/boundary=easel[0-9a-f]{32}$/);
  });
});

// ---------------------------------------------------------------- 5. SSRF / proxy (F6, F7)

describe("F6/F7 image proxy: SSRF matrix, 4 MB streamed cap, malformed redirects", () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);

  it("rejects every bypass spelling before any request", async () => {
    const f = vi.fn();
    for (const u of [
      "https://127.1/a.png",
      "https://0.0.0.0/a.png",
      "https://0177.0.0.1/a.png",
      "https://2130706433/a.png",
      "https://0x7f000001/a.png",
      "https://[::1]/a.png",
      "https://[::ffff:127.0.0.1]/a.png",
      "https://[::ffff:7f00:1]/a.png",
      "https://169.254.169.254/latest/meta-data/",
      "http://169.254.170.2/v2/credentials",
      "https://metadata.google.internal/computeMetadata/v1/",
      "https://[fd00::1]/a.png",
      "https://localhost./a.png",
      "https://cdn.pixabay.com@127.0.0.1/a.png",
      "https://cdn.pixabay.com.evil.com/a.png",
      "https://cdn.pixabay.com:8443/a.png",
      "http://cdn.pixabay.com/a.png",
      "file:///etc/passwd",
      "gopher://cdn.pixabay.com/_x",
      "data:image/png;base64,AAAA",
      "ftp://cdn.pixabay.com/a.png",
    ]) {
      const r = await handleImageProxy(u, { fetch: f as never });
      expect([400, 403], u).toContain(r.status);
    }
    expect(f).not.toHaveBeenCalled();
    expect(isAllowedImageUrl("https://cdn.pixabay.com/photo/a.jpg")).toBe(true);
    // WHATWG parsing turns `\` into `/` and drops CR / LF: these stay on cdn.pixabay.com (no pivot, no header smuggling).
    for (const u of ["https://cdn.pixabay.com\\@evil.com/a.png", "https://cdn.pixabay.com/a.png\r\nX-Injected: 1"]) {
      const seen: string[] = [];
      await handleImageProxy(u, { fetch: (async (t: string) => (seen.push(t), new Response(null, { status: 404 }))) as never });
      expect(seen.length, u).toBe(1);
      expect(new URL(seen[0]).hostname).toBe("cdn.pixabay.com");
      expect(seen[0]).not.toMatch(/[\r\n]/);
    }
    expect(isBlockedHost("169.254.169.254")).toBe(true);
  });

  it("3xx hops to private / foreign hosts and malformed Location headers are refused (no throw)", async () => {
    for (const loc of ["https://127.0.0.1/x.png", "http://cdn.pixabay.com/x.png", "https://evil.test/x.png", "https://[", "http://%zz/"]) {
      const f = vi.fn(async () => new Response(null, { status: 302, headers: { location: loc } }));
      const r = await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: f as never });
      expect(r.status, loc).toBe(403);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("chunked body without Content-Length is cut at 4 MB with 413 (Vercel 4.5 MB response cap)", async () => {
    expect(PROXY_MAX_BYTES).toBe(4 * 1024 * 1024);
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        const chunk = new Uint8Array(256 * 1024);
        chunk.set(png);
        pulled += chunk.byteLength;
        ctrl.enqueue(chunk);
      },
    });
    const r = await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: (async () => new Response(body, { status: 200, headers: { "content-type": "image/png" } })) as never });
    expect(r.status).toBe(413);
    expect(pulled).toBeLessThanOrEqual(PROXY_MAX_BYTES + 512 * 1024);
    const lied = await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: (async () => new Response(png, { status: 200, headers: { "content-type": "image/png", "content-length": String(50 * 1024 * 1024) } })) as never });
    expect(lied.status).toBe(413);
  });

  it("an upstream reset mid-body is a clean 502; HTML / SVG polyglots labelled image/png are 415", async () => {
    const broken = new ReadableStream<Uint8Array>({
      start(ctrl) {
        ctrl.enqueue(png);
        ctrl.error(new Error("ECONNRESET at D:\\secret\\path"));
      },
    });
    const r = await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: (async () => new Response(broken, { status: 200, headers: { "content-type": "image/png" } })) as never });
    expect(r).toMatchObject({ status: 502, body: { error: "upstream_error" } });
    const svg = new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`.padEnd(64, " "));
    expect((await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: (async () => new Response(svg, { status: 200, headers: { "content-type": "image/png" } })) as never })).status).toBe(415);
    const ok = await handleImageProxy("https://cdn.pixabay.com/a.png", { fetch: (async () => new Response(png, { status: 200, headers: { "content-type": "image/png" } })) as never });
    expect(ok.headers["x-content-type-options"]).toBe("nosniff");
  });
});

// ---------------------------------------------------------------- 6. rate limiter spoofing + L7 bounds (F8, F9)

describe("F8/F9 rate-limit key spoofing, query-length cap, in-flight cap", () => {
  const h = (o: Record<string, string>) => new Headers(o);

  it("bare Node ignores spoofed X-Forwarded-For / X-Real-IP / cf-connecting-ip (one shared bucket)", () => {
    const env = {};
    expect(clientKey(h({ "x-forwarded-for": "1.1.1.1" }), env)).toBe("local");
    expect(clientKey(h({ "x-forwarded-for": "2.2.2.2, 3.3.3.3", "x-real-ip": "4.4.4.4", "cf-connecting-ip": "5.5.5.5", "x-vercel-forwarded-for": "6.6.6.6" }), env)).toBe("local");
  });

  it("x-vercel-forwarded-for only when VERCEL=1; cf-connecting-ip only when KANVAS_TRUST_CLOUDFLARE=1", () => {
    const hdr = h({ "x-forwarded-for": "9.9.9.9", "x-vercel-forwarded-for": "6.6.6.6", "cf-connecting-ip": "5.5.5.5" });
    expect(clientKey(hdr, { VERCEL: "1" })).toBe("vercel:6.6.6.6");
    expect(clientKey(hdr, { KANVAS_TRUST_CLOUDFLARE: "1" })).toBe("cf:5.5.5.5");
    expect(clientKey(h({ "x-forwarded-for": "evil, 7.7.7.7" }), { KANVAS_TRUST_PROXY: "1" })).toBe("proxy:7.7.7.7");
    expect(clientKey(h({ "x-vercel-forwarded-for": "<script>" }), { VERCEL: "1" })).toBe("local");
  });

  it("the limiter's key map stays bounded under a high-cardinality flood", () => {
    const lim = new RateLimiter(5, 60_000, 1000);
    for (let i = 0; i < 50_000; i++) lim.check(`k${i}`, 1);
    expect((lim as unknown as { hits: Map<string, unknown> }).hits.size).toBeLessThanOrEqual(1000);
  });

  it("query strings over 2048 chars answer 414 before any work; the in-flight cap answers 503 + Retry-After", async () => {
    expect(MAX_QUERY_CHARS).toBe(2048);
    expect(queryTooLong(`http://x/api/stock/pixabay?q=${"a".repeat(9000)}`)).toBe(true);
    expect(queryTooLong(`http://x/api/stock/pixabay?q=cats&page=2`)).toBe(false);
    const handler = vi.fn(async () => Response.json({ ok: true }));
    const big = await guardStockRequest(new Request(`http://x/api/stock/pixabay?q=${"a".repeat(9000)}`), searchLimiter, new InFlightLimiter(4), handler);
    expect(big.status).toBe(414);
    expect(handler).not.toHaveBeenCalled();

    const gate = new InFlightLimiter(2);
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    const stuck = vi.fn(async () => {
      await slow;
      return Response.json({ ok: true });
    });
    searchLimiter.reset();
    const a = guardStockRequest(new Request("http://x/api/stock/pixabay?q=a"), searchLimiter, gate, stuck);
    const b = guardStockRequest(new Request("http://x/api/stock/pixabay?q=b"), searchLimiter, gate, stuck);
    const c = await guardStockRequest(new Request("http://x/api/stock/pixabay?q=c"), searchLimiter, gate, stuck);
    expect(c.status).toBe(503);
    expect(c.headers.get("retry-after")).toBe("2");
    release();
    expect((await a).status).toBe(200);
    expect((await b).status).toBe(200);
    expect(gate.active).toBe(0);
    searchLimiter.reset();
  });

  it("over-budget clients get 429 + Retry-After; a throwing handler is a bare 500 JSON with no stack or path", async () => {
    proxyLimiter.reset();
    let last: Response | null = null;
    for (let i = 0; i <= proxyLimiter.limit; i++) last = await guardStockRequest(new Request("http://x/api/stock/proxy?url=x"), proxyLimiter, proxyInFlight, async () => new Response("ok"));
    expect(last!.status).toBe(429);
    expect(Number(last!.headers.get("retry-after"))).toBeGreaterThan(0);
    proxyLimiter.reset();
    const boom = await guardStockRequest(new Request("http://x/api/stock/proxy?url=x"), proxyLimiter, proxyInFlight, async () => {
      throw new Error("ENOENT D:\\rea-test\\app\\secret");
    });
    expect(boom.status).toBe(500);
    expect(await boom.text()).toBe(JSON.stringify({ error: "internal_error" }));
    proxyLimiter.reset();
  });
});

// ---------------------------------------------------------------- 7. headers / HSTS (F10)

describe("F10 headers: HSTS only on production HTTPS, CSP never weakened", () => {
  it("HSTS on Vercel / KANVAS_HSTS production builds only; never in dev or a local next start", () => {
    expect(hstsEnabled({ NODE_ENV: "production", VERCEL: "1" })).toBe(true);
    expect(hstsEnabled({ NODE_ENV: "production", KANVAS_HSTS: "1" })).toBe(true);
    expect(hstsEnabled({ NODE_ENV: "production" })).toBe(false);
    expect(hstsEnabled({ NODE_ENV: "development", VERCEL: "1" })).toBe(false);
    const prod = Object.fromEntries(securityHeaders(false, { hsts: true }).map((x) => [x.key, x.value]));
    expect(prod["Strict-Transport-Security"]).toBe("max-age=31536000; includeSubDomains");
    expect(HSTS).not.toMatch(/preload/);
    expect(securityHeaders(false).some((x) => x.key === "Strict-Transport-Security")).toBe(false);
    expect(securityHeaders(true, { hsts: true }).some((x) => x.key === "Strict-Transport-Security")).toBe(false);
  });

  it("CSP keeps no 'unsafe-eval', no * source, object-src 'none', frame-ancestors 'none'; poweredByHeader off", () => {
    const csp = buildCsp(false);
    expect(csp).not.toContain("'unsafe-eval'");
    expect(csp.split(/[;\s]+/)).not.toContain("*");
    for (const d of ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "'wasm-unsafe-eval'"]) expect(csp).toContain(d);
    expect(read("next.config.ts")).toMatch(/poweredByHeader:\s*false/);
  });
});

// ---------------------------------------------------------------- 8. XML exports (F11)

describe("F11 PPTX / SVG exports never contain XML-illegal characters or injected tags", () => {
  const evil = `A</a:t><script>x</script>]]>&"'\u0001\u0008\u000B\u001F\uFFFE\uD800Z`;

  it("stripXmlIllegal / xmlSafeDeep remove C0 controls, U+FFFE and lone surrogates, keep emoji / ₹ / —", () => {
    expect(stripXmlIllegal(evil)).toBe(`A</a:t><script>x</script>]]>&"'Z`);
    expect(stripXmlIllegal("₹ — × … ← 😀\t\n\r")).toBe("₹ — × … ← 😀\t\n\r");
    const o = { a: ["ok", { b: "x\u0001" }], n: 1 };
    const s = xmlSafeDeep(o);
    expect(s).toEqual({ a: ["ok", { b: "x" }], n: 1 });
    expect(o.a[1]).toEqual({ b: "x\u0001" });
    const clean = { a: ["ok"] };
    expect(xmlSafeDeep(clean)).toBe(clean);
  });

  it("a .pptx built from hostile text / title / notes is well-formed XML with escaped tags", async () => {
    const doc = useEditor.getState().doc;
    const text = { ...createText("body", 200, 200, "x"), html: `<b>${evil.replace(/</g, "&lt;")}</b>` };
    const hostile = { ...doc, title: evil, pages: [{ ...doc.pages[0], notes: evil, elements: [text] }] };
    const bytes = await buildPptx(hostile as never, [0], { element: async () => "", background: async () => "" }).catch((e) => {
      throw e;
    });
    const zip = await JSZip.loadAsync(bytes);
    for (const f of ["docProps/core.xml", "ppt/slides/slide1.xml"]) {
      const xml = await zip.file(f)!.async("string");
      expect(xml, f).not.toMatch(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/);
      expect(xml, f).not.toContain("<script>");
      expect(new DOMParser().parseFromString(xml, "application/xml").getElementsByTagName("parsererror").length, f).toBe(0);
    }
  });

  it("exported SVG strips control characters and scriptable content", () => {
    const out = sanitizeExportSvg(`<svg xmlns="http://www.w3.org/2000/svg"><text>a\u0001b</text><script>alert(1)</script><a href="javascript:alert(1)"><rect/></a></svg>`)!;
    expect(out).not.toMatch(/[\u0000-\u0008]/);
    expect(out).not.toMatch(/script|javascript:/i);
    expect(new DOMParser().parseFromString(out, "image/svg+xml").getElementsByTagName("parsererror").length).toBe(0);
  });
});

// ---------------------------------------------------------------- 9. media / workers (F12, F13)

describe("F12/F13 image decode bombs and malformed worker jobs", () => {
  it("65535 x 65535 (and > 120 MP) images are refused from header dimensions; camera photos pass", () => {
    expect(imageDimsAllowed(65535, 65535)).toBe(false);
    expect(imageDimsAllowed(16385, 10)).toBe(false);
    expect(imageDimsAllowed(12000, 11000)).toBe(false);
    expect(imageDimsAllowed(8000, 6000)).toBe(true);
    expect(imageDimsAllowed(1240, 1754)).toBe(true);
  });

  it("worker jobs with bad sizes / mismatched buffers / unknown ops are rejected before allocation", () => {
    const img = (w: number, h: number, n = w * h * 4) => ({ width: w, height: h, data: new Uint8ClampedArray(n) });
    const bad = [
      { op: "sharpen", img: img(65535, 65535, 4), sharpness: 1, denoise: 0 },
      { op: "sharpen", img: { width: NaN, height: 2, data: new Uint8ClampedArray(8) }, sharpness: 1, denoise: 0 },
      { op: "sharpen", img: img(-2, 2, 16), sharpness: 1, denoise: 0 },
      { op: "sharpen", img: img(4, 4, 10), sharpness: 1, denoise: 0 },
      { op: "inpaint", img: img(4, 4), mask: new Uint8Array(3) },
      { op: "autoFocus", img: img(4, 4), subject: [1, 2, 3], options: { blur: 1 } },
      { op: "evil", img: img(4, 4) },
      { op: "sharpen", img: null },
    ];
    for (const j of bad) expect(() => assertImageOp(j as never), JSON.stringify(j).slice(0, 60)).toThrow();
    expect(MAX_OP_PIXELS).toBe(4096 * 4096);
    const ok = runImageOpSync({ op: "sharpen", img: img(8, 8), sharpness: 0.5, denoise: 0 });
    expect(ok.data.length).toBe(8 * 8 * 4);
  });

  it("OCR-style hostile text inserted as text stays plain text", () => {
    const el = createText("body", 0, 0, `<img src=x onerror=alert(1)>=cmd|' /C calc'!A0`);
    expect(el.html).not.toMatch(/<img/);
    expect(el.html).toContain("&lt;img");
  });
});

// ---------------------------------------------------------------- 10. standing guards (auth, storage, JSON, XSS)

describe("standing guards: redirects, domain, storage poisoning, prototype pollution, SVG mXSS", () => {
  afterEach(() => localStorage.clear());

  it("?next= open-redirect matrix normalizes to /", () => {
    for (const p of ["//evil.com", "/\\evil.com", "/\\\\evil.com", "/%2f/evil.com", "/%2F%2Fevil.com", "/\t/evil.com", "///evil.com", "https://evil.com", "javascript:alert(1)", "data:text/html,<script>", "/%0d%0aLocation: https://evil.com", "/%5cevil.com"]) {
      expect(safeNextPath(p), p).toBe("/");
    }
    expect(safeNextPath("/view/abc?x=1")).toBe("/view/abc?x=1");
  });

  it("Workspace domain check: look-alikes, suffix tricks and missing email are rejected", () => {
    for (const e of ["attacker@evil-kahanievents.in", "attacker@kahanievents.in.evil.com", " a@kahanievents.in ", "a@kahanievents.in\u200b", "a@kahanіevents.in", "", null, undefined]) expect(inAllowedDomain(e as never, "kahanievents.in"), String(e)).toBe(false);
    expect(inAllowedDomain("someone@kahanievents.in", "kahanievents.in")).toBe(true);
  });

  it("links: only http(s) / mailto / tel; obfuscated javascript: is refused", () => {
    for (const u of ["javascript:alert(1)", "java\tscript:alert(1)", "\u0000javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "https://u:p@evil.com"]) expect(safeLinkUrl(u), u).toBeNull();
    expect(safeLinkUrl("https://kahanievents.in")).toBe("https://kahanievents.in");
  });

  it("filenames: traversal, reserved device names, BiDi override and overflow are neutralized", () => {
    for (const n of ["../../etc/passwd", "..\\evil", "CON", "con.pptx", "LPT9.pdf", "a\u0000b", ".hidden", "x".repeat(400)]) {
      const s = sanitizeFilename(n);
      expect(s, n).not.toMatch(/[/\\\u0000]|^\.|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i);
      expect(s.length).toBeLessThanOrEqual(180);
    }
    expect(exportFilename("a\u202Egpj.exe", "png")).toMatch(/\.png$/);
  });

  it("prototype pollution: nested / array __proto__ and constructor.prototype never reach Object.prototype", () => {
    const evil = `{"schemaVersion":1,"__proto__":{"polluted":1},"a":[{"__proto__":{"polluted":2}}],"constructor":{"prototype":{"polluted":3}}}`;
    const r = safeJsonParse(evil);
    expect(r.ok).toBe(true);
    expect(({} as { polluted?: number }).polluted).toBeUndefined();
    expect(parseDocument(evil).ok).toBe(false);
    let deep = "1";
    for (let i = 0; i < 500; i++) deep = `{"a":${deep}}`;
    expect(() => parseDocument(deep)).not.toThrow();
    expect(parseClipboardElements(`[{"__proto__":{"x":1}}]`)).toEqual(null);
    expect(({} as { x?: number }).x).toBeUndefined();
  });

  it("poisoned / corrupt localStorage never throws on boot readers", () => {
    for (const v of ["{", "null", "[]", `{"version":1,"items":"x"}`, `{"__proto__":{"isAdmin":true}}`, `{"version":1,"items":[{"__proto__":1}]}`, "<img src=x onerror=alert(1)>"]) {
      localStorage.setItem(SAVED_TEMPLATES_KEY, v);
      expect(() => readLocalTemplates(localStorage)).not.toThrow();
      expect(() => parseStarred(v)).not.toThrow();
      expect(() => parseRecentSearches(v)).not.toThrow();
      localStorage.setItem(ACCOUNT_KEY, v);
      expect(() => readAccountHint()).not.toThrow();
    }
    expect(({} as { isAdmin?: boolean }).isAdmin).toBeUndefined();
  });

  it("SVG mXSS / SMIL / foreignObject / CSS payloads are stripped", () => {
    const payloads = [
      `<svg><animate attributeName="href" values="javascript:alert(1)"/></svg>`,
      `<svg><set attributeName="onbegin" to="alert(1)"/></svg>`,
      `<svg><use href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>`,
      `<svg><filter><feImage xlink:href="javascript:alert(1)"/></filter></svg>`,
      `<svg><foreignObject><body onload="alert(1)"></body></foreignObject></svg>`,
      `<svg><style>@import url("https://evil.test/s");</style></svg>`,
      `<svg><rect style="fill:url(javascript:alert(1))"/></svg>`,
      `<svg><a href="java&#x09;script:alert(1)"><rect/></a></svg>`,
      `<svg><rect OnPoInTeRoVeR="alert(1)" XLINK:HREF="javascript:x"/></svg>`,
      `<svg><desc><![CDATA[</desc><script>alert(1)</script>]]></desc></svg>`,
    ];
    for (const p of payloads) {
      const out = sanitizeSvg(p) ?? "";
      expect(out, p).not.toMatch(/javascript:|onbegin|onload|onpointerover|<script|<foreignObject|@import|data:image\/svg|<animate|<set\b|feImage/i);
    }
    const html = sanitizeHtml(`<span style="color:red;background:url(https://evil.test/x)">a</span><style>body{}</style><p style="color: expression(alert(1))">b</p>`);
    expect(html).not.toMatch(/url\(|expression|<style/i);
  });
});

// ---------------------------------------------------------------- 11. Vercel / build hygiene

describe("Vercel serverless hygiene", () => {
  const walk = (d: string): string[] => readdirSync(join(ROOT, d)).flatMap((f) => (statSync(join(ROOT, d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));

  it("no runtime fs writes, child_process, eval or hard-coded localhost in API routes / server modules", () => {
    for (const f of [...walk("app/api"), ...walk("lib/server")]) {
      const src = read(f);
      expect(src, f).not.toMatch(/\bfs\.(write|append|mkdir|rm|unlink)|child_process|\beval\(|new Function|localhost:3101|127\.0\.0\.1:3101/);
    }
  });

  it("prebuild asset copiers use path.join / URL paths, not Windows-only separators", () => {
    for (const f of ["scripts/copy-ocr-assets.mjs", "scripts/copy-ort-assets.mjs"]) {
      const src = read(f);
      expect(src, f).not.toMatch(/["'][A-Za-z]:\\\\|\\\\\\\\node_modules/);
      expect(src, f).toMatch(/\b(join|resolve)\(|new URL\(/);
    }
  });
});
