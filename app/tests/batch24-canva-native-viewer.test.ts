import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 24 (B24-CANVA-NATIVE-VIEW-ONLY-UI): /view/<id> is Canva's view-only mode
 * inside the Kanvas studio: the editor's own TopBar / Stage / PageStrip /
 * BottomBar tokens, no editing tool anywhere, Grid view, zoom slider, light
 * sign-in / no-access cards; Present stays the dark cinema. The Batch 19–23
 * rules (Edit in Kanvas only for a signed-in Can edit on the account's own
 * token, Make a copy for Can view, tick-0 popup + same-tab fallback) hold.
 * SlidePlayer / ScaledPage render in the browser checks; here they are stand-ins.
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/editor/SlidePlayer", () => ({ SlidePlayer: ({ index }: { index: number }) => createElement("div", { "data-mock-slide": index }) }));
vi.mock("@/components/editor/PageView", () => ({ ScaledPage: () => createElement("div", { "data-mock-thumb": "" }) }));
vi.mock("@/lib/fonts", () => ({ loadDocumentFonts: async () => undefined }));
vi.mock("@/lib/customFonts", () => ({ syncCustomFonts: () => undefined }));

const shared = vi.hoisted(() => ({ next: null as null | (() => Promise<unknown>), signIn: vi.fn(), grantScopes: vi.fn(), redirect: vi.fn(() => true) }));
vi.mock("@/lib/sharedDesign", () => ({ loadSharedDesign: () => (shared.next ? shared.next() : new Promise(() => {})) }));
vi.mock("@/lib/drive/auth", () => ({ gisReady: () => true, loadGis: async () => undefined }));
vi.mock("@/lib/drive/redirect", () => ({ startRedirectSignIn: (...a: unknown[]) => shared.redirect(...(a as [])) }));
vi.mock("@/components/editor/drive/driveRuntime", () => ({
  initDrive: async () => "none",
  signIn: (...a: unknown[]) => shared.signIn(...a),
  switchAccount: async () => undefined,
  grantScopes: (...a: unknown[]) => shared.grantScopes(...a),
  hasSessionScope: () => true,
  sessionClient: () => null,
  saveCopyToDrive: async () => "copyId",
}));

import Viewer from "@/components/viewer/Viewer";
import SharedDesignView, { REDIRECT_LABEL, SIGNIN_SUBTITLE, SIGNIN_TITLE } from "@/components/viewer/SharedDesignView";
import { BOTTOMBAR, STAGE_BG, TOPBAR, ViewerSkeleton } from "@/components/viewer/ViewerChrome";
import { useDrive } from "@/store/drive";
import { createDocument } from "@/lib/factory";
import type { EditorDocument } from "@/lib/schema";
import type { ViewSource } from "@/lib/viewSource";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

function deck(pages = 3, title = "Kahani Wedding Deck"): EditorDocument {
  const d = createDocument();
  return { ...d, title, pages: Array.from({ length: pages }, (_, i) => ({ ...d.pages[0], id: `pg${i + 1}`, title: `Slide ${i + 1}` })) };
}
const sourceOf = (doc: EditorDocument): ViewSource => ({ id: "test", label: "test", load: async () => doc });

let root: Root | null = null;
let host: HTMLDivElement;
let wide = true;
async function mount(el: ReturnType<typeof createElement>) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(el));
  await flush();
}
const flush = async (ms = 60) => {
  for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, ms / 6))));
};
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const byLabel = (label: string) => $<HTMLButtonElement>(`button[aria-label="${label}"]`);
const text = () => document.body.textContent ?? "";
const counter = () => /Page (\d+) \/ (\d+)/.exec($('nav[aria-label="Pages"]')?.textContent ?? "")?.slice(1).join("/");
const key = async (k: string, target: EventTarget = window) => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
};
const click = async (el: Element | null | undefined) => {
  expect(el, "element to click").toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await flush(20);
};
/** Every button / link name on the page, for the "no editing tool" checks. */
const names = () => [...document.querySelectorAll("button, a, [role=menuitem], [role=tab]")].map((b) => `${b.getAttribute("aria-label") ?? ""} ${b.textContent ?? ""}`.trim());

beforeEach(() => {
  wide = true;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe() {
        this.cb([{ contentRect: { width: 1200, height: 800 } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      disconnect() {}
      unobserve() {}
    },
  );
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: q.includes("768") ? wide : false, media: q, addEventListener() {}, removeEventListener() {} }));
  Object.defineProperty(navigator, "clipboard", { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
  shared.next = null;
  shared.signIn.mockReset().mockReturnValue(new Promise(() => {}));
  shared.grantScopes.mockReset().mockResolvedValue(null);
  shared.redirect.mockClear();
  router.push.mockClear();
  useDrive.getState().set({ status: "signedOut", user: null });
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  root = null;
  host?.remove();
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

// ------------------------------------------------------------------ 1. the editor's own chrome, light

describe("Kanvas studio chrome (TopBar / Stage / PageStrip / BottomBar tokens)", () => {
  it("the editor's tokens are the viewer's: TopBar gradient + h-14, Stage bg-neutral-200/70 + page shadow, BottomBar h-11 white", () => {
    const top = src("components/editor/TopBar.tsx");
    const stage = src("components/editor/Stage.tsx");
    const bottom = src("components/editor/BottomBar.tsx");
    for (const t of ["h-14", "bg-gradient-to-r", "from-violet-700", "to-indigo-600", "text-white"]) {
      expect(top, t).toContain(t);
      expect(TOPBAR, t).toContain(t);
    }
    expect(stage).toContain("bg-neutral-200/70");
    expect(stage).toContain("shadow-[0_2px_12px_rgba(0,0,0,0.12)]");
    expect(STAGE_BG).toBe("bg-neutral-200/70");
    for (const t of ["h-11", "border-t", "border-neutral-200", "bg-white"]) {
      expect(bottom, t).toContain(t);
      expect(BOTTOMBAR, t).toContain(t);
    }
    expect(bottom).toContain("accent-violet-600");
  });

  it("purple top bar: Kanvas wordmark, View only badge, centred truncated title with tooltip, Present / Copy link / Download PDF (white primary)", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const header = $("[data-viewer-header]")!;
    expect(header.className).toContain("from-violet-700");
    expect(header.className).toContain("h-14");
    expect($("[data-viewer-wordmark]")?.textContent).toBe("Kanvas");
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
    const h1 = $("[data-viewer-title] h1")!;
    expect([h1.textContent, h1.getAttribute("title"), h1.className.includes("truncate")]).toEqual(["Kahani Wedding Deck", "Kahani Wedding Deck", true]);
    expect(byLabel("Present")?.className).toContain("bg-white/15");
    expect(byLabel("Copy link")?.className).toContain("bg-white/15");
    expect(byLabel("Download PDF")?.className).toMatch(/\bbg-white\b.*text-violet-700/);
    expect($("[data-viewer-home]")).toBeNull(); // Home only when signed in
  });

  it("light stage: bg-neutral-200/70 with the white page and the editor's page shadow; no dark viewer surface anywhere", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const stage = $("[data-viewer-stage]")!;
    expect(stage.className).toContain("bg-neutral-200/70");
    const art = $("[data-viewer-artboard]")!;
    expect(art.className).toContain("bg-white");
    expect(art.className).toContain("shadow-[0_2px_12px_rgba(0,0,0,0.12)]");
    expect(art.getAttribute("role")).toBe("img");
    expect(document.body.innerHTML).not.toMatch(/#0d0e17|#131522|kv-view-bar|kv-view-dock|kv-view-primary|kv-login|kv-card/);
  });

  it("white bottom bar: Pages toggle, Page X / Y with ‹ ›, Grid view, zoom −/slider (25–200 %, violet)/Fit menu/+, Full screen", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const bar = $("[data-viewer-bottombar]")!;
    expect(bar.className).toContain("bg-white");
    expect(bar.className).toContain("border-neutral-200");
    expect(byLabel("Pages")?.getAttribute("aria-expanded")).toBe("true");
    expect(byLabel("Pages")?.className).toContain("bg-violet-100");
    expect(counter()).toBe("1/3");
    expect(byLabel("Previous page") && byLabel("Next page") && byLabel("Grid view") && byLabel("Zoom out") && byLabel("Zoom in") && byLabel("Full screen")).toBeTruthy();
    const slider = $<HTMLInputElement>('input[type="range"][aria-label="Zoom"]')!;
    expect([slider.min, slider.max, slider.className.includes("accent-violet-600")]).toEqual(["25", "200", true]);
    const sel = $<HTMLSelectElement>('select[aria-label="Zoom level"]')!;
    expect(sel.value).toBe("fit");
    expect([...sel.options].map((o) => o.textContent)).toEqual(expect.arrayContaining(["50%", "75%", "100%", "125%", "150%"]));
    expect(sel.options[0].textContent).toMatch(/^Fit \(\d+%\)$/);
    // the slider zooms (the select follows), 0 resets to Fit
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(slider, "150");
      slider.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(sel.value).toBe("1.5");
    expect($("[data-viewer-artboard]")?.getAttribute("style")).toContain("width: 2880px");
    await key("0");
    expect(sel.value).toBe("fit");
  });

  it("page strip: white, the editor's 72 px thumbs, violet ring on the current page, numbered, no '+' or duplicate / delete; Pages collapses it", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const strip = $("[data-viewer-filmstrip]")!;
    expect(strip.className).toContain("bg-white");
    const tiles = () => [...document.querySelectorAll('ol[aria-label="Page thumbnails"] button')];
    expect(tiles()).toHaveLength(3);
    expect(tiles()[0].className).toContain("border-violet-600");
    expect(tiles()[1].className).toContain("ring-neutral-200");
    expect(strip.textContent).toBe("123");
    await click(byLabel("Go to page 2"));
    expect(counter()).toBe("2/3");
    await click(byLabel("Pages"));
    expect(tiles()).toHaveLength(0);
    expect(byLabel("Pages")?.getAttribute("aria-pressed")).toBe("false");
  });

  it("phones (< 768 px): the strip starts collapsed for canvas space; one page: no Pages toggle, no strip, no arrows", async () => {
    wide = false;
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    expect($("[data-viewer-filmstrip]")).toBeNull();
    expect(byLabel("Pages")?.getAttribute("aria-expanded")).toBe("false");
    act(() => root!.unmount());
    root = null;
    wide = true;
    await mount(createElement(Viewer, { source: sourceOf(deck(1)) }));
    expect(byLabel("Pages")).toBeNull();
    expect($("[data-viewer-filmstrip]")).toBeNull();
    expect(document.querySelectorAll(".kv-view-float")).toHaveLength(0);
    expect(counter()).toBe("1/1");
  });
});

// ------------------------------------------------------------------ 2. strictly view-only

describe("strictly view-only (Canva parity)", () => {
  it("no editor rail or tools, no add page, no selection handles, no menubar, no undo / redo / share / text editing", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const all = names().join(" | ");
    for (const tool of ["Elements", "Templates", "Text", "Uploads", "Tools", "Brand", "Add page", "Duplicate page", "Delete page", "Undo", "Redo", "Share", "Resize", "Comments"])
      expect(all, tool).not.toMatch(new RegExp(`\\b${tool}\\b`));
    expect(document.querySelectorAll('[role="menubar"], [data-kv-topbar], [data-kv-rail], [data-kv-toolbar], [data-handle], [contenteditable="true"], input[type="text"], textarea')).toHaveLength(0);
    expect(document.querySelectorAll('[aria-label*="Add page" i], [aria-label*="Delete" i]')).toHaveLength(0);
  });
});

// ------------------------------------------------------------------ 3. Grid view

describe("Grid view", () => {
  it("opens an overview of every page (current one ringed); clicking page 2 jumps there and closes it", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck(4)) }));
    await click(byLabel("Grid view"));
    const grid = $('[data-viewer-grid][aria-label="All pages"]')!;
    expect(grid).toBeTruthy();
    expect(grid.textContent).toContain("4 pages");
    const cards = [...grid.querySelectorAll("button[aria-label^='Open page']")];
    expect(cards).toHaveLength(4);
    expect(cards[0].getAttribute("aria-current")).toBe("page");
    expect(cards[0].className).toContain("border-violet-600");
    expect($("[data-viewer-artboard]")).toBeNull(); // the overview replaces the page
    expect($("[data-viewer-filmstrip]")).toBeNull();
    expect($("[data-viewer-bottombar] button[aria-label='Close grid view']")?.getAttribute("aria-pressed")).toBe("true");
    await click(byLabel("Open page 2"));
    expect($("[data-viewer-grid]")).toBeNull();
    expect(counter()).toBe("2/4");
    expect($("[data-viewer-artboard]")?.getAttribute("aria-label")).toBe("Page 2: Slide 2");
  });

  it("Esc closes it (other keys don't page behind it); the close button closes it", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck(4)) }));
    await click(byLabel("Grid view"));
    await key("ArrowRight");
    expect(counter()).toBe("1/4");
    await key("Escape");
    expect($("[data-viewer-grid]")).toBeNull();
    await click(byLabel("Grid view"));
    await click($("[data-viewer-grid] button[aria-label='Close grid view']"));
    expect($("[data-viewer-grid]")).toBeNull();
    await key("ArrowRight");
    expect(counter()).toBe("2/4");
  });

  it("Present (F or Full screen) is the dark cinema; Esc returns to the light studio on the presented page", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck(3)) }));
    await click(byLabel("Full screen"));
    const dlg = $('[role="dialog"][aria-label="Presentation"]')!;
    expect(dlg.className).toContain("kv-cinema");
    await key("ArrowRight");
    await key("Escape");
    expect($('[role="dialog"][aria-label="Presentation"]')).toBeNull();
    expect(counter()).toBe("2/3");
    expect($("[data-viewer-stage]")?.className).toContain("bg-neutral-200/70");
  });
});

// ------------------------------------------------------------------ 4. roles, Home and the light cards

describe("/view/<id> roles and light cards (Batch 19–23 rules unchanged)", () => {
  const doc = deck(2, "Shared deck");
  const view = () => createElement(SharedDesignView, { fileId: "FILE_b24_0001" });
  const signedIn = () => useDrive.getState().set({ status: "signedIn", user: { displayName: "MIS", emailAddress: "mis@kahanievents.in" } });

  it("public link, signed out: View only, no Edit / Copy (even if Drive said canEdit), no Home", async () => {
    shared.next = async () => ({ kind: "doc", doc, via: "public", canEdit: true, canCopy: true });
    await mount(view());
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
    expect(text()).not.toMatch(/Edit in Kanvas|Make a copy to my Drive/);
    expect($("[data-viewer-home]")).toBeNull();
  });

  it("signed in, Can view: translucent 'Make a copy to my Drive', 0 Edit in Kanvas, Home link to /", async () => {
    signedIn();
    shared.next = async () => ({ kind: "doc", doc, via: "token", canEdit: false, canCopy: true });
    await mount(view());
    expect($("[data-view-copy]")?.className).toContain("bg-white/15");
    expect(document.querySelectorAll("[data-view-edit]")).toHaveLength(0);
    expect($("[data-viewer-home]")?.getAttribute("href")).toBe("/");
    expect($("[data-viewer-home]")?.getAttribute("aria-label")).toBe("Kanvas home");
  });

  it("signed in, Can edit on the account's own token: white primary 'Edit in Kanvas' (opens /?file=<id>), Can edit badge, PDF secondary", async () => {
    signedIn();
    shared.next = async () => ({ kind: "doc", doc, via: "token", canEdit: true, canCopy: true });
    await mount(view());
    const edit = $<HTMLButtonElement>("[data-view-edit]")!;
    expect(edit.className).toMatch(/\bbg-white\b.*text-violet-700/);
    expect($("[data-viewer-role]")?.textContent).toBe("Can edit");
    expect(byLabel("Download PDF")?.className).toContain("bg-white/15");
    await click(edit);
    expect(router.push).toHaveBeenCalledWith("/?file=FILE_b24_0001");
  });

  it("signed in but loaded with the API key (not the account's token): never Edit in Kanvas", async () => {
    signedIn();
    shared.next = async () => ({ kind: "doc", doc, via: "key", canEdit: true, canCopy: true });
    await mount(view());
    expect(document.querySelectorAll("[data-view-edit]")).toHaveLength(0);
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
  });

  it("private, signed out: light card (soft canvas, white card, purple strip, logo), @kahanievents.in copy, violet Sign in with Google on the click's tick, same-tab fallback", async () => {
    shared.next = async () => ({ kind: "signin", reason: "private" });
    await mount(view());
    const gate = $("[data-view-gate='signin']")!;
    expect(gate.className).toContain("bg-[#f4f5f8]");
    expect($("[data-view-card]")?.className).toContain("bg-white");
    expect($("[data-view-card] [aria-hidden='true'].from-violet-700")).toBeTruthy();
    expect($<HTMLImageElement>("[data-view-card] img")?.getAttribute("src")).toBe("/brand/kanvas-logo.png");
    expect($("h1")?.textContent).toBe(SIGNIN_TITLE);
    expect(text()).toContain(SIGNIN_SUBTITLE);
    expect(SIGNIN_SUBTITLE).toContain("@kahanievents.in");
    const signin = $<HTMLButtonElement>("[data-view-signin]")!;
    expect(signin.className).toContain("bg-violet-600");
    act(() => signin.click());
    expect(shared.signIn).toHaveBeenCalledTimes(1); // synchronously, nothing awaited before the popup
    const here = $<HTMLButtonElement>("[data-view-redirect]")!;
    expect(here.textContent).toBe(REDIRECT_LABEL);
    expect(REDIRECT_LABEL).toBe("Pop-up blocked on laptop? Sign in in this tab");
  });

  it("same-tab fallback asks for drive.readonly and returns to /view/<id>", async () => {
    shared.next = async () => ({ kind: "signin", reason: "private" });
    await mount(view());
    act(() => $<HTMLButtonElement>("[data-view-redirect]")!.click());
    expect(shared.redirect).toHaveBeenCalledWith("/view/FILE_b24_0001", expect.objectContaining({ scopes: ["https://www.googleapis.com/auth/drive.readonly"] }));
  });

  it("no access: light card with the signed-in email, Switch account (violet), Open Kanvas", async () => {
    signedIn();
    shared.next = async () => ({ kind: "noAccess" });
    await mount(view());
    expect($("[data-view-gate='no-access']")?.className).toContain("bg-[#f4f5f8]");
    expect(text()).toContain("Signed in as mis@kahanievents.in");
    const sw = [...document.querySelectorAll("button")].find((b) => b.textContent?.trim() === "Switch account")!;
    expect(sw.className).toContain("bg-violet-600");
    expect([...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Open Kanvas")).toBe(true);
  });

  it("loading: the light skeleton (purple bar, light stage, white bottom bar)", async () => {
    await mount(createElement(ViewerSkeleton));
    const sk = $("[data-viewer-loading]")!;
    expect(sk.innerHTML).toContain("from-violet-700");
    expect(sk.innerHTML).toContain("bg-neutral-200/70");
    expect($("[role=status]")?.textContent).toBe("Loading design…");
  });
});

// ------------------------------------------------------------------ 5. no packages, no dark theme, motion

describe("no new packages, no dark viewer theme, motion discipline", () => {
  it("package.json: dependencies unchanged since Batch 23", () => {
    const p = JSON.parse(src("package.json")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(Object.keys(p.dependencies).sort()).toEqual(["@imgly/background-removal", "@tesseract.js-data/eng", "dompurify", "gifenc", "jszip", "lucide-react", "nanoid", "next", "nodemailer", "pdf-lib", "pdfjs-dist", "pptxgenjs", "react", "react-dom", "tesseract.js", "zod", "zundo", "zustand"]); // Batch 35: + pdfjs-dist (lazy, self-hosted PDF import; the only package added)
    expect(Object.keys(p.devDependencies).sort()).toEqual(["@playwright/test", "@tailwindcss/turbopack", "@types/node", "@types/react", "@types/react-dom", "eslint", "eslint-config-next", "jsdom", "tailwindcss", "typescript", "vitest"]);
  });

  it("viewer sources: no dark obsidian tokens outside Present, no DOM-injection, storage or console", () => {
    for (const f of ["components/viewer/Viewer.tsx", "components/viewer/ViewerChrome.tsx", "components/viewer/SharedDesignView.tsx", "components/viewer/ClientViewer.tsx", "app/view/[fileId]/page.tsx"]) {
      const s = src(f);
      expect(s, f).not.toMatch(/#0d0e17|#131522|kv-view-bar|kv-view-dock|kv-view-primary|kv-view-pill|kv-login|kv-card|kv-aurora|text-white\/(55|60|70)/);
      expect(s, f).not.toMatch(/dangerouslySetInnerHTML|localStorage\.setItem|console\.|framer-motion|gsap/);
    }
    expect(src("components/viewer/CinemaPresent.tsx")).toContain("kv-cinema");
  });

  it("CSS: the Batch 22 dark block is gone; Batch 24 layer is static and reduced motion stops the shimmer and cinema", () => {
    const css = src("app/globals.css");
    expect(css).not.toMatch(/#131522|\.kv-view-bar|\.kv-view-dock|\.kv-view-pill/);
    const b24 = css.slice(css.indexOf("Batch 24: /view/<id> as Canva-style view-only"));
    expect(b24).toMatch(/@layer components \{/);
    expect(b24).toMatch(/\.kv-cinema \{\s*background: #07070c;/);
    expect(b24).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.kv-view-shimmer::after,\s*\.kv-cinema,\s*\.kv-cinema-slide \{\s*animation: none;/);
    expect(b24).not.toMatch(/@import|url\(https?:/);
  });
});
