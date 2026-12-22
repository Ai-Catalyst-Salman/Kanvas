import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ICON_BATCH, iconSetUrls, isAbortError, parseIconSet, resetStockCache, searchIcons, searchPhotos, supersededReason, tileSources } from "@/lib/stock";
import { sanitizeSvg } from "@/lib/sanitize";

/**
 * Batch 0 (pre-flight stabilization): stock-media cancellation, the batched
 * Iconify markup that replaces one request per icon, error classification and
 * the photo-tile fallback chain.
 */

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A fetch that honours its AbortSignal like the browser's (rejects with the signal's reason). */
function abortableFetch(respond: (url: string) => Response | Promise<Response>, delayMs = 20) {
  return vi.fn((url: string, init?: RequestInit) => {
    const signal = init?.signal;
    return new Promise<Response>((resolve, reject) => {
      if (signal?.aborted) return reject(signal.reason);
      const t = setTimeout(() => Promise.resolve(respond(String(url))).then(resolve, reject), delayMs);
      signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(signal.reason);
      });
    });
  });
}

const searchBody = (ids: string[]) => ({ icons: ids, total: ids.length, collections: { mdi: { name: "Material Design Icons", license: { title: "Apache 2.0" } }, tabler: { name: "Tabler Icons" } } });
const setBody = (prefix: string, names: string[]) => ({ prefix, width: 24, height: 24, icons: Object.fromEntries(names.map((n) => [n, { body: `<path d="M0 0h${n.length}v1z"/>` }])) });

function iconifyFixture(url: string): Response {
  const u = new URL(url);
  if (u.pathname === "/search") return json(searchBody(["mdi:home", "mdi:star", "tabler:home", "mdi:missing"]));
  const prefix = u.pathname.slice(1).replace(/\.json$/, "");
  const names = (u.searchParams.get("icons") ?? "").split(",").filter((n) => n !== "missing");
  return json({ ...setBody(prefix, names), not_found: ["missing"] });
}

describe("Batch 0: stock media stabilization", () => {
  beforeEach(() => resetStockCache());
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  describe("cancellation (the AbortError path)", () => {
    it("a superseded icon search rejects with the named AbortError, and nothing is left unhandled", async () => {
      const unhandled: unknown[] = [];
      const onUnhandled = (r: unknown) => unhandled.push(r);
      process.on("unhandledRejection", onUnhandled);
      try {
        vi.stubGlobal("fetch", abortableFetch(iconifyFixture));
        const ctrl = new AbortController();
        const p = searchIcons("home", ctrl.signal);
        ctrl.abort(supersededReason());
        const err = await p.then(
          () => null,
          (e: unknown) => e,
        );
        expect(isAbortError(err)).toBe(true);
        expect((err as Error).message).toMatch(/Superseded/);
        await new Promise((r) => setTimeout(r, 50));
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });

    it("an abort while the icon-set requests are in flight cancels them too, and caches nothing", async () => {
      const f = abortableFetch(iconifyFixture, 80);
      vi.stubGlobal("fetch", f);
      const ctrl = new AbortController();
      const p = searchIcons("home", ctrl.signal);
      await vi.waitFor(() => expect(f.mock.calls.length).toBeGreaterThan(1), { interval: 2 }); // search done, set requests started
      ctrl.abort(supersededReason());
      await expect(p).rejects.toSatisfy(isAbortError);
      const again = await searchIcons("home");
      expect(again.status).toBe("ok");
      expect(again.items.length).toBe(3);
    });

    it("an already-aborted signal never reaches the network", async () => {
      const f = vi.fn();
      vi.stubGlobal("fetch", f);
      const ctrl = new AbortController();
      ctrl.abort(supersededReason());
      await expect(searchPhotos("fox", 1, ctrl.signal)).rejects.toSatisfy(isAbortError);
      expect(f).not.toHaveBeenCalled();
    });

    it("a timeout is an 'error' status (with curated photos), not a thrown AbortError", async () => {
      vi.stubGlobal("fetch", abortableFetch(() => json({ results: [] }), 60_000));
      vi.spyOn(AbortSignal, "timeout").mockImplementation(() => AbortSignal.abort(new DOMException("timed out", "TimeoutError")));
      const r = await searchPhotos("ocean");
      expect(r.status).toBe("error");
      expect(r.items.map((p) => p.id)).toContain("curated:ocean-waves");
      vi.restoreAllMocks();
    });

    it("isAbortError recognises cancellations only", () => {
      expect(isAbortError(supersededReason())).toBe(true);
      expect(isAbortError(new DOMException("x", "AbortError"))).toBe(true);
      expect(isAbortError(new TypeError("Failed to fetch"))).toBe(false);
      expect(isAbortError(null)).toBe(false);
    });
  });

  describe("batched Iconify markup (no request per icon)", () => {
    it("a search costs one request plus one per icon set, and every item carries its markup", async () => {
      const f = vi.fn(async (url: string) => iconifyFixture(url));
      vi.stubGlobal("fetch", f);
      const r = await searchIcons("home");
      expect(r.status).toBe("ok");
      expect(f).toHaveBeenCalledTimes(3); // search + mdi.json + tabler.json
      const urls = f.mock.calls.map((c) => String(c[0]));
      expect(urls.filter((u) => u.endsWith(".svg"))).toEqual([]);
      expect(r.items.map((i) => i.id)).toEqual(["mdi:home", "mdi:star", "tabler:home"]); // not_found dropped
      expect(r.items.every((i) => i.svg?.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && i.svg.includes('viewBox="0 0 24 24"'))).toBe(true);
    });

    it("groups names per prefix and splits long lists into ICON_BATCH chunks", () => {
      const ids = [...Array.from({ length: ICON_BATCH + 2 }, (_, i) => `mdi:i${i}`), "tabler:a"];
      const urls = iconSetUrls(ids);
      expect(urls).toHaveLength(3);
      expect(urls[0]).toMatch(/^https:\/\/api\.iconify\.design\/mdi\.json\?icons=i0%2Ci1/);
      expect(new URL(urls[1]).searchParams.get("icons")).toBe(`i${ICON_BATCH},i${ICON_BATCH + 1}`);
      expect(urls[2]).toBe("https://api.iconify.design/tabler.json?icons=a");
    });

    it("parseIconSet builds view boxes, resolves aliases and rejects malformed data", () => {
      const m = parseIconSet({ prefix: "x", width: 24, height: 24, icons: { a: { body: "<path/>" }, wide: { body: "<g/>", width: 32, left: -4 } }, aliases: { b: { parent: "a" }, loop: { parent: "loop" } } });
      expect(m.get("a")).toBe('<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path/></svg>');
      expect(m.get("wide")).toContain('viewBox="-4 0 32 24"');
      expect(m.get("b")).toBe(m.get("a"));
      expect(m.has("loop")).toBe(false);
      expect(parseIconSet({ nope: true }).size).toBe(0);
      expect(parseIconSet(null).size).toBe(0);
    });

    it("hostile markup in an icon body is removed by the sanitizer before use", () => {
      const m = parseIconSet({ prefix: "x", icons: { bad: { body: '<path onload="alert(1)" d="M0 0"/><script>alert(1)</script><foreignObject><div/></foreignObject>' } } });
      const clean = sanitizeSvg(m.get("bad")!)!;
      expect(clean).toContain("<path");
      expect(clean).not.toMatch(/onload|script|foreignObject/i);
    });
  });

  describe("error classification", () => {
    it("a failed request while online (e.g. a 429 page without CORS headers) is 'error', not 'offline'", async () => {
      vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("Failed to fetch")));
      expect((await searchIcons("home")).status).toBe("error");
      expect((await searchPhotos("ocean")).status).toBe("error");
    });

    it("a readable 429 starts the shared cooldown", async () => {
      const f = vi.fn().mockResolvedValue(new Response("Too Many Requests", { status: 429 }));
      vi.stubGlobal("fetch", f);
      expect((await searchIcons("home")).status).toBe("rate-limited");
      expect((await searchIcons("star")).status).toBe("rate-limited");
      expect(f).toHaveBeenCalledTimes(1);
    });

    it("failed results are not cached: a retry reaches the network again", async () => {
      const f = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch")).mockImplementation(async (url: string) => iconifyFixture(url));
      vi.stubGlobal("fetch", f);
      expect((await searchIcons("home")).status).toBe("error");
      const r = await searchIcons("home");
      expect(r.status).toBe("ok");
      expect(r.items).toHaveLength(3);
    });
  });

  describe("photo tile fallback chain", () => {
    it("thumbnail with CORS, then without, then the full image", () => {
      expect(tileSources({ thumb: "https://t.example/1", full: "https://f.example/1.jpg" })).toEqual([
        { src: "https://t.example/1", cors: true },
        { src: "https://t.example/1", cors: false },
        { src: "https://f.example/1.jpg", cors: false },
      ]);
    });

    it("skips non-https full images and needs nothing for curated data URLs", () => {
      expect(tileSources({ thumb: "https://t.example/1", full: "http://f.example/1.jpg" })).toHaveLength(2);
      expect(tileSources({ thumb: "data:image/svg+xml,x", full: "data:image/svg+xml,x" })).toEqual([{ src: "data:image/svg+xml,x", cors: false }]);
    });
  });
});
