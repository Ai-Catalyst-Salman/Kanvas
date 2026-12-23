import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { SCHEMA_VERSION, type TextElement } from "@/lib/schema";
import { createText } from "@/lib/factory";
import { undo, useEditor } from "@/store/editor";
import { FONT_CATALOGUE, FONT_CSS_RETRY_MS, FONT_MANIFEST_URL, allFonts, ensureFontCss, findFont, fontStack, parseFontManifest, registerFontManifest, searchFonts, type FontCategory } from "@/lib/fonts";
import { embeddedFontCss } from "@/lib/render";
import { applyFont } from "@/components/editor/actions";
import { parseDocument, serializeDocument } from "@/lib/io";

/**
 * Batch 7F: permanent guards so the Google Fonts catalogue can never silently
 * shrink back to the built-ins (missing / ignored manifest, wrong URL, a failed
 * fetch remembered forever, or an export that quietly drops the face).
 */
const APP = join(__dirname, "..");
const MANIFEST_FILE = join(APP, "public", FONT_MANIFEST_URL);
const manifestJson = JSON.parse(readFileSync(MANIFEST_FILE, "utf8"));
const steps = () => useEditor.temporal.getState().pastStates.length;
const texts = () => useEditor.getState().doc.pages[0].elements as TextElement[];
const bundled = new Set(FONT_CATALOGUE.map((f) => f.family));
/** A family that exists only in the Google Fonts manifest (not one of the built-ins). */
const GOOGLE_ONLY = "Zilla Slab";
const googleOnly = () => {
  const hit = parseFontManifest(manifestJson).find((d) => d.family === GOOGLE_ONLY);
  if (!hit) throw new Error(`${GOOGLE_ONLY} must be a manifest-only (non built-in) family`); // no silent fallback
  return hit.family;
};

beforeAll(() => registerFontManifest(parseFontManifest(manifestJson)));
beforeEach(() => {
  useEditor.getState().newDocument();
  useEditor.setState({ recentFonts: [], fontPreview: null });
  useEditor.temporal.getState().clear();
});
afterEach(() => vi.unstubAllGlobals());

describe("the manifest on disk", () => {
  it("is served from exactly the URL the app fetches, and is a real, full manifest", () => {
    expect(FONT_MANIFEST_URL).toBe("/fonts/google-fonts-v1.json");
    expect(existsSync(MANIFEST_FILE)).toBe(true);
    expect(statSync(MANIFEST_FILE).size).toBeGreaterThan(20_000);
    expect(manifestJson.version).toBe(1);
    expect(manifestJson.fonts.length).toBeGreaterThanOrEqual(1200);
  });

  it("is tracked by git and not ignored (a clean checkout / build keeps it)", () => {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: APP, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
    expect(git("ls-files", "--", "public/fonts/google-fonts-v1.json")).toBe("public/fonts/google-fonts-v1.json");
    expect(() => git("check-ignore", "-q", "public/fonts/google-fonts-v1.json")).toThrow(); // exit 1 = not ignored
    const pkg = JSON.parse(readFileSync(join(APP, "package.json"), "utf8"));
    expect(pkg.scripts.build).not.toMatch(/build-font-manifest/); // the build never regenerates (or wipes) it
  });

  it("parses to >= 1,200 fonts across all five categories (built-ins + Google Fonts, de-duplicated)", () => {
    const defs = parseFontManifest(manifestJson);
    expect(defs.length).toBeGreaterThanOrEqual(1150);
    expect(defs.every((d) => !bundled.has(d.family))).toBe(true); // overlaps with the built-ins count once
    const all = allFonts();
    expect(all.length).toBe(FONT_CATALOGUE.length + defs.length);
    expect(all.length).toBeGreaterThanOrEqual(1200);
    const by = (c: FontCategory) => all.filter((f) => f.category === c).length;
    expect(by("Sans Serif")).toBeGreaterThan(300);
    expect(by("Serif")).toBeGreaterThan(150);
    expect(by("Display")).toBeGreaterThan(300);
    expect(by("Handwriting")).toBeGreaterThan(150);
    expect(by("Monospaced")).toBeGreaterThan(30);
  });
});

describe("search and category filters over the full catalogue", () => {
  it("finds the well-known families and filters by category", () => {
    for (const [q, family] of [["Playfair", "Playfair Display"], ["Poppins", "Poppins"], ["Montserrat", "Montserrat"], ["Pacifico", "Pacifico"]])
      expect(searchFonts(q).map((f) => f.family), q).toContain(family);
    expect(searchFonts("", "Handwriting").map((f) => f.family)).toContain("Pacifico");
    expect(searchFonts("", "Serif").map((f) => f.family)).toContain("Playfair Display");
    expect(searchFonts("", "Monospaced").every((f) => f.category === "Monospaced")).toBe(true);
    const g = googleOnly();
    expect(bundled.has(g)).toBe(false);
    expect(searchFonts(g).map((f) => f.family)).toContain(g);
    expect(searchFonts("").length).toBe(allFonts().length);
  });
});

describe("a failed manifest fetch never poisons the catalogue", () => {
  it("retries after an offline / 5xx failure and then registers the full list", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/fonts");
    const responses: (() => Promise<unknown>)[] = [
      () => Promise.reject(new TypeError("Failed to fetch")),
      async () => ({ ok: false, status: 503, json: async () => null }),
      async () => ({ ok: true, status: 200, json: async () => manifestJson }),
    ];
    const urls: string[] = [];
    vi.stubGlobal("fetch", vi.fn((u: string) => (urls.push(String(u)), responses.shift()!())));
    expect(await fresh.loadFontManifest()).toBe(false);
    expect(fresh.allFonts().length).toBe(fresh.FONT_CATALOGUE.length);
    expect(await fresh.loadFontManifest()).toBe(false); // a 503 is not cached either
    expect(await fresh.loadFontManifest()).toBe(true);
    expect(fresh.allFonts().length).toBeGreaterThanOrEqual(1200);
    expect(urls).toEqual([FONT_MANIFEST_URL, FONT_MANIFEST_URL, FONT_MANIFEST_URL]);
    expect(await fresh.loadFontManifest()).toBe(true); // loaded: no further fetches
    expect(urls.length).toBe(3);
  });

  it("concurrent callers (StrictMode double effects, fast drawer toggles) share one fetch", async () => {
    vi.resetModules();
    const fresh = await import("@/lib/fonts");
    const f = vi.fn(async () => ({ ok: true, json: async () => manifestJson }));
    vi.stubGlobal("fetch", f);
    const [a, b, c] = await Promise.all([fresh.loadFontManifest(), fresh.loadFontManifest(), fresh.loadFontManifest()]);
    expect([a, b, c]).toEqual([true, true, true]);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a canvas stylesheet that failed is retried after a back-off (or when back online), never flooded", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const family = googleOnly();
      const links = () => document.head.querySelectorAll<HTMLLinkElement>(`link[data-easel-font="${family}"]`);
      const first = ensureFontCss(family);
      const link1 = links()[0];
      expect(link1).toBeTruthy();
      link1.dispatchEvent(new Event("error"));
      await first;
      expect(links()).toHaveLength(0); // the failed <link> is removed
      // Text re-renders call ensureFontCss constantly: no request storm while backing off (ERR_INSUFFICIENT_RESOURCES).
      await Promise.all(Array.from({ length: 50 }, () => ensureFontCss(family)));
      expect(links()).toHaveLength(0);
      // After the back-off it is requested again (once).
      vi.setSystemTime(Date.now() + FONT_CSS_RETRY_MS + 1);
      void ensureFontCss(family);
      void ensureFontCss(family);
      expect(links()).toHaveLength(1);
      links()[0].dispatchEvent(new Event("error"));
      await Promise.resolve();
      expect(links()).toHaveLength(0);
      // Coming back online retries at once.
      window.dispatchEvent(new Event("online"));
      void ensureFontCss(family);
      expect(links()).toHaveLength(1);
      links()[0].dispatchEvent(new Event("load"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("applying a Google Font", () => {
  it("updates the text in one undo step and persists in schemaVersion 1", async () => {
    const g = googleOnly();
    const t = createText("body", 400, 300, "Hello");
    useEditor.getState().addElement(t);
    useEditor.getState().select([t.id]);
    useEditor.temporal.getState().clear();
    await applyFont(g);
    expect(texts()[0].fontFamily).toBe(fontStack(g));
    expect(findFont(texts()[0].fontFamily)?.family).toBe(g);
    expect(steps()).toBe(1);
    const r = parseDocument(serializeDocument(useEditor.getState().doc));
    expect(r.ok && r.doc.schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(1);
    expect(r.ok && (r.doc.pages[0].elements[0] as TextElement).fontFamily).toBe(fontStack(g));
    undo();
    expect(texts()[0].fontFamily).toBe(t.fontFamily);
  });
});

describe("export fidelity", () => {
  it("a transient font-CSS failure during one export does not drop the face from the next export", async () => {
    const family = "Playfair Display";
    const css = `@font-face{font-family:"${family}";font-style:normal;font-weight:400;src:url(https://fonts.gstatic.com/s/pf/latin.woff2) format("woff2");unicode-range:U+0000-00FF;}`;
    let cssCalls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
        const u = String(input);
        if (u.startsWith("https://fonts.googleapis.com/css2?family=Playfair")) return ++cssCalls === 1 ? { ok: false, status: 503 } : { ok: true, text: async () => css };
        if (u.startsWith("https://fonts.gstatic.com/")) return { ok: true, blob: async () => new Blob([new Uint8Array([119, 79, 70, 50, 0, 0, 0, 0])], { type: "font/woff2" }) };
        return { ok: false };
      }),
    );
    const page = { ...useEditor.getState().doc.pages[0], elements: [{ ...createText("body", 500, 400, "Hello"), fontFamily: fontStack(family) }] };
    expect(await embeddedFontCss([page])).not.toContain(`font-family:"${family}"`);
    await new Promise((r) => setTimeout(r, 0)); // let the failed entry be evicted
    const second = await embeddedFontCss([page]);
    expect(second).toContain(`font-family:"${family}"`);
    expect(second).toContain("data:font/woff2;base64,");
    expect(cssCalls).toBe(2);
  });
});
