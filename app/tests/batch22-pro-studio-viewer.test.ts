import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";

/**
 * Batch 22 (B22-PRO-STUDIO-VIEWER-REDESIGN): /view/<id> Kanvas Studio Viewer.
 * Obsidian header (logo, title, role pill, zoom, Copy link, Present, Download
 * PDF), elevated stage, filmstrip dock, keyboard, cinema Present mode and the
 * branded loading / sign-in / no-access cards, with the Batch 19–21 role rules
 * (Edit in Kanvas only for a signed-in Can edit) unchanged.
 * Canvas rendering (SlidePlayer / ScaledPage) runs in the browser checks; here they are stand-ins.
 */

const router = { replace: vi.fn(), push: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => new URLSearchParams(window.location.search) }));
vi.mock("@/components/editor/SlidePlayer", () => ({ SlidePlayer: ({ index }: { index: number }) => createElement("div", { "data-mock-slide": index }) }));
vi.mock("@/components/editor/PageView", () => ({ ScaledPage: () => createElement("div", { "data-mock-thumb": "" }) }));
vi.mock("@/lib/fonts", () => ({ loadDocumentFonts: async () => undefined }));
vi.mock("@/lib/customFonts", () => ({ syncCustomFonts: () => undefined }));

const shared = vi.hoisted(() => ({ next: null as null | (() => Promise<unknown>), signIn: vi.fn(), switchAccount: vi.fn(), grantScopes: vi.fn() }));
vi.mock("@/lib/sharedDesign", () => ({ loadSharedDesign: () => (shared.next ? shared.next() : new Promise(() => {})) }));
vi.mock("@/lib/drive/auth", () => ({ gisReady: () => true, loadGis: async () => undefined }));
vi.mock("@/lib/drive/redirect", () => ({ startRedirectSignIn: () => true }));
vi.mock("@/components/editor/drive/driveRuntime", () => ({
  initDrive: async () => "none",
  signIn: (...a: unknown[]) => shared.signIn(...a),
  switchAccount: (...a: unknown[]) => shared.switchAccount(...a),
  grantScopes: (...a: unknown[]) => shared.grantScopes(...a),
  hasSessionScope: () => true,
  sessionClient: () => null,
  saveCopyToDrive: async () => "copyId",
}));

import Viewer from "@/components/viewer/Viewer";
import SharedDesignView, { REDIRECT_LABEL, SIGNIN_TITLE } from "@/components/viewer/SharedDesignView";
import { VIEWER_LOGO } from "@/components/viewer/ViewerChrome";
import { useDrive } from "@/store/drive";
import { createDocument } from "@/lib/factory";
import type { EditorDocument } from "@/lib/schema";
import type { ViewSource } from "@/lib/viewSource";

const ROOT = join(__dirname, "..");
const src = (p: string) => readFileSync(join(ROOT, p), "utf8");

function deck(pages = 3, title = "Kahani Studio Deck"): EditorDocument {
  const d = createDocument();
  return { ...d, title, pages: Array.from({ length: pages }, (_, i) => ({ ...d.pages[0], id: `pg${i + 1}`, title: `Slide ${i + 1}` })) };
}
const sourceOf = (doc: EditorDocument): ViewSource => ({ id: "test", label: "test", load: async () => doc });

let root: Root | null = null;
let host: HTMLDivElement;
const writeText = vi.fn<(text: string) => Promise<void>>(async () => undefined);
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
const key = async (k: string, target: EventTarget = window, init: KeyboardEventInit = {}) => {
  await act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init })));
};
const click = async (el: Element | null | undefined) => {
  expect(el, "element to click").toBeTruthy();
  await act(async () => (el as HTMLElement).click());
  await flush(20);
};

beforeEach(() => {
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
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  writeText.mockClear();
  shared.next = null;
  shared.signIn.mockReset().mockReturnValue(new Promise(() => {}));
  shared.switchAccount.mockReset().mockResolvedValue(undefined);
  shared.grantScopes.mockReset().mockResolvedValue(null);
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

// ------------------------------------------------------------------ studio header and stage

describe("Kanvas Studio header and stage", () => {
  it("logo, title, View only pill, page switcher, zoom pill, Copy link, Present, Download PDF (primary when view-only)", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    expect($("[data-viewer-root]")?.className).toContain("kv-view");
    expect($("[data-viewer-header]")?.className).toContain("kv-view-bar");
    expect($<HTMLImageElement>("[data-viewer-logo]")?.getAttribute("src")).toBe(VIEWER_LOGO);
    expect(VIEWER_LOGO).toBe("/brand/kanvas-logo.png");
    const h1 = $("h1")!;
    expect(h1.textContent).toBe("Kahani Studio Deck");
    expect(h1.getAttribute("title")).toBe("Kahani Studio Deck");
    expect(h1.className).toContain("truncate");
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
    expect($("[data-viewer-role]")?.getAttribute("data-viewer-role")).toBe("view");
    expect(counter()).toBe("1/3");
    expect(byLabel("Zoom out") && byLabel("Zoom in") && $('select[aria-label="Zoom level"]')).toBeTruthy();
    expect($<HTMLSelectElement>('select[aria-label="Zoom level"]')!.value).toBe("fit");
    expect(byLabel("Present")).toBeTruthy();
    expect(byLabel("Download PDF")?.className).toContain("kv-view-primary");
    expect(byLabel("Copy link")).toBeTruthy();
    expect(text()).not.toMatch(/Edit in Kanvas|Make a copy to my Drive/);
    // The elevated artboard on the recessed studio stage.
    const art = $("[data-viewer-artboard]")!;
    expect(art.className).toContain("kv-view-artboard");
    expect(art.getAttribute("role")).toBe("img");
    expect(art.getAttribute("aria-label")).toBe("Page 1: Slide 1");
    expect(art.closest(".kv-view-stage")).toBeTruthy();
  });

  it("Copy link copies this page's URL and confirms with 'Copied!'", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    await click(byLabel("Copy link"));
    expect(writeText).toHaveBeenCalledWith(location.href);
    const b = byLabel("Copy link")!;
    expect(b.getAttribute("data-copied")).toBe("true");
    expect(b.textContent).toContain("Copied!");
    expect(text()).toContain("Link copied");
  });

  it("Can edit: violet/gold 'Can edit' pill and Download PDF becomes a secondary action", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()), role: "edit" }));
    expect($("[data-viewer-role]")?.textContent).toBe("Can edit");
    expect($("[data-viewer-role]")?.className).toContain("kv-view-pill-edit");
    expect(byLabel("Download PDF")?.className).not.toContain("kv-view-primary");
  });

  it("a single-page design: no filmstrip, no stage arrows, the counter still shows Page 1 / 1", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck(1)) }));
    expect(counter()).toBe("1/1");
    expect($("[data-viewer-filmstrip]")).toBeNull();
    expect(document.querySelectorAll(".kv-view-float")).toHaveLength(0);
  });

  it("a load error shows the branded card with the reason (role=alert)", async () => {
    await mount(createElement(Viewer, { source: { id: "x", label: "x", load: async () => Promise.reject(new Error("No shared preview")) } }));
    expect($("[data-view-gate]")?.getAttribute("data-view-gate")).toBe("error");
    expect($("[data-view-card]")?.className).toContain("kv-card");
    expect($("h1")?.textContent).toBe("This design can’t be shown");
    expect($('[role="alert"]')?.textContent).toBe("No shared preview");
  });
});

// ------------------------------------------------------------------ filmstrip, keyboard, present

describe("filmstrip, keyboard and cinema Present", () => {
  it("filmstrip dock: one tile per page, active ring, click to jump, Pages (N) collapses and expands", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const tiles = () => [...document.querySelectorAll('ol[aria-label="Page thumbnails"] button')];
    expect(tiles()).toHaveLength(3);
    expect(tiles()[0].getAttribute("aria-current")).toBe("page");
    expect(tiles()[0].className).toContain("kv-view-tile");
    await click(byLabel("Go to page 3"));
    expect(counter()).toBe("3/3");
    expect(tiles()[2].getAttribute("aria-current")).toBe("page");
    const toggle = [...document.querySelectorAll("button")].find((b) => /^Pages \(3\)/.test(b.textContent?.trim() ?? ""))!;
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    await click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(tiles()).toHaveLength(0);
    await click(toggle);
    expect(tiles()).toHaveLength(3);
    // Stage arrows are mouse-only: hidden from assistive tech and the tab order.
    const floats = [...document.querySelectorAll(".kv-view-float")];
    expect(floats).toHaveLength(2);
    expect(floats.every((f) => f.getAttribute("aria-hidden") === "true" && f.getAttribute("tabindex") === "-1")).toBe(true);
  });

  it("keys: → / ← switch pages, + / − zoom, 0 resets to Fit; ignored in form fields and with Ctrl", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    const zoom = () => $<HTMLSelectElement>('select[aria-label="Zoom level"]')!.value;
    await key("ArrowRight");
    expect(counter()).toBe("2/3");
    await key("ArrowRight");
    await key("ArrowRight");
    expect(counter()).toBe("3/3");
    await key("ArrowLeft");
    await key("ArrowLeft");
    expect(counter()).toBe("1/3");
    await key("+");
    expect(zoom()).not.toBe("fit");
    const zoomed = Number(zoom());
    await key("-");
    expect(Number(zoom())).toBeLessThan(zoomed);
    await key("0");
    expect(zoom()).toBe("fit");
    await key("ArrowRight", $('select[aria-label="Zoom level"]')!);
    expect(counter()).toBe("1/3");
    await key("ArrowRight", window, { ctrlKey: true });
    await key("0", window, { ctrlKey: true });
    expect(counter()).toBe("1/3");
  });

  it("F opens the cinema Present dialog (HUD: Prev, Page X of Y, Next, Exit (Esc)); Esc exits back on the presented page", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    expect($('[role="dialog"][aria-label="Presentation"]')).toBeNull();
    await key("f");
    const dlg = $('[role="dialog"][aria-label="Presentation"]')!;
    expect(dlg).toBeTruthy();
    expect(dlg.className).toContain("kv-cinema");
    expect(dlg.getAttribute("aria-modal")).toBe("true");
    expect($('[role="toolbar"][aria-label="Presentation controls"]')).toBeTruthy();
    expect(byLabel("Previous slide") && byLabel("Next slide") && byLabel("Exit presentation")).toBeTruthy();
    expect($("[data-cinema-counter]")?.textContent).toBe("Page 1 of 3");
    expect(byLabel("Exit presentation")?.textContent).toContain("Esc");
    await key("ArrowRight");
    expect($("[data-cinema-counter]")?.textContent).toBe("Page 2 of 3");
    expect(counter()).toBe("1/3"); // the presentation pages on its own…
    await key("Escape");
    expect($('[role="dialog"][aria-label="Presentation"]')).toBeNull();
    expect(counter()).toBe("2/3"); // …and the viewer follows on exit
  });

  it("the Present button opens it too; Exit closes it", async () => {
    await mount(createElement(Viewer, { source: sourceOf(deck()) }));
    await click(byLabel("Present"));
    expect($('[role="dialog"][aria-label="Presentation"]')).toBeTruthy();
    await click(byLabel("Exit presentation"));
    expect($('[role="dialog"][aria-label="Presentation"]')).toBeNull();
  });
});

// ------------------------------------------------------------------ /view/<id> states and role integrity

describe("/view/<id> states: branded cards and role integrity", () => {
  const doc = deck(2, "Shared deck");
  const view = () => createElement(SharedDesignView, { fileId: "FILE_b22_0001" });
  const signedIn = () => useDrive.getState().set({ status: "signedIn", user: { displayName: "MIS", emailAddress: "mis@kahanievents.in" } });

  it("loading: the branded studio skeleton (no white flash)", async () => {
    await mount(view());
    expect($("[data-viewer-loading]")?.className).toContain("kv-view");
    expect($("[data-viewer-loading] .kv-view-shimmer")).toBeTruthy();
    expect(text()).toContain("Loading design…");
  });

  it("signed out, public link: View only, 0 'Edit in Kanvas', 0 'Make a copy to my Drive' (even if Drive said canEdit)", async () => {
    shared.next = async () => ({ kind: "doc", doc, via: "public", canEdit: true, canCopy: true });
    await mount(view());
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
    expect(byLabel("Edit in Kanvas")).toBeNull();
    expect(byLabel("Make a copy to my Drive")).toBeNull();
    expect(text()).not.toMatch(/Edit in Kanvas|Make a copy to my Drive/);
  });

  it("signed in, Can view: read-only + 'Make a copy to my Drive', 0 'Edit in Kanvas'", async () => {
    signedIn();
    shared.next = async () => ({ kind: "doc", doc, via: "token", canEdit: false, canCopy: true });
    await mount(view());
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
    expect($("[data-view-copy]")?.getAttribute("aria-label")).toBe("Make a copy to my Drive");
    expect(document.querySelectorAll("[data-view-edit]")).toHaveLength(0);
    expect(byLabel("Download PDF")?.className).toContain("kv-view-primary");
  });

  it("signed in but loaded through the public link (not the account's own token): never 'Edit in Kanvas'", async () => {
    signedIn();
    shared.next = async () => ({ kind: "doc", doc, via: "key", canEdit: true, canCopy: true });
    await mount(view());
    expect(document.querySelectorAll("[data-view-edit]")).toHaveLength(0);
    expect($("[data-viewer-role]")?.textContent).toBe("View only");
    expect($("[data-view-copy]")).toBeTruthy();
  });

  it("signed in, Can edit: prominent 'Edit in Kanvas' (opens /?file=<id>), Can edit pill, no copy button", async () => {
    signedIn();
    shared.next = async () => ({ kind: "doc", doc, via: "token", canEdit: true, canCopy: true });
    await mount(view());
    const edit = $<HTMLButtonElement>("[data-view-edit]")!;
    expect(edit.getAttribute("aria-label")).toBe("Edit in Kanvas");
    expect(edit.className).toContain("kv-view-edit");
    expect($("[data-viewer-role]")?.textContent).toBe("Can edit");
    expect($("[data-view-copy]")).toBeNull();
    await click(edit);
    expect(router.push).toHaveBeenCalledWith("/?file=FILE_b22_0001");
  });

  it("private: branded frosted-glass sign-in card; Sign in with Google opens the popup on the click itself; same-tab fallback kept", async () => {
    shared.next = async () => ({ kind: "signin", reason: "private" });
    await mount(view());
    expect($("[data-view-gate]")?.getAttribute("data-view-gate")).toBe("signin");
    expect($("[data-view-gate]")?.className).toContain("kv-login");
    expect($("[data-view-card]")?.className).toContain("kv-card");
    expect($<HTMLImageElement>("[data-view-card] img")?.getAttribute("src")).toBe("/brand/kanvas-logo.png");
    expect($("h1")?.textContent).toBe(SIGNIN_TITLE);
    const signin = $<HTMLButtonElement>("[data-view-signin]")!;
    expect(signin.textContent).toContain("Sign in with Google");
    expect($("[data-view-redirect]")?.textContent).toBe(REDIRECT_LABEL);
    act(() => signin.click());
    expect(shared.signIn).toHaveBeenCalledTimes(1); // synchronously, in the click's tick
  });

  it("no access: signed-in email, Switch account, Open Kanvas", async () => {
    signedIn();
    shared.next = async () => ({ kind: "noAccess" });
    await mount(view());
    expect($("[data-view-gate]")?.getAttribute("data-view-gate")).toBe("no-access");
    expect(text()).toContain("Signed in as mis@kahanievents.in — ask the owner to share this design with you, or switch accounts");
    const b = [...document.querySelectorAll("button")].map((x) => x.textContent?.trim());
    expect(b).toEqual(expect.arrayContaining(["Switch account", "Open Kanvas"]));
    await click([...document.querySelectorAll("button")].find((x) => x.textContent?.trim() === "Open Kanvas"));
    expect(router.push).toHaveBeenCalledWith("/");
  });
});

// ------------------------------------------------------------------ zero new deps, CSS discipline

describe("no new packages, motion discipline", () => {
  it("package.json: the same dependencies as Batch 21 plus Batch 23's server-only nodemailer (no animation / UI library added)", () => {
    const p = JSON.parse(src("package.json")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(Object.keys(p.dependencies).sort()).toEqual(["@imgly/background-removal", "@tesseract.js-data/eng", "dompurify", "gifenc", "jszip", "lucide-react", "nanoid", "next", "nodemailer", "pdf-lib", "pptxgenjs", "react", "react-dom", "tesseract.js", "zod", "zundo", "zustand"]);
    expect(Object.keys(p.devDependencies).sort()).toEqual(["@playwright/test", "@tailwindcss/turbopack", "@types/node", "@types/react", "@types/react-dom", "eslint", "eslint-config-next", "jsdom", "tailwindcss", "typescript", "vitest"]);
    for (const f of ["components/viewer/Viewer.tsx", "components/viewer/CinemaPresent.tsx", "components/viewer/ViewerChrome.tsx", "components/viewer/SharedDesignView.tsx"])
      expect(src(f), f).not.toMatch(/framer-motion|gsap|from "three"|dangerouslySetInnerHTML|localStorage\.setItem|console\./);
  });

  it("viewer CSS: layered, static stage, reduced motion turns off the shimmer and cinema animations", () => {
    const css = src("app/globals.css");
    const b22 = css.slice(css.indexOf("Batch 22: /view/<id> Kanvas Studio Viewer"));
    expect(b22).toMatch(/@layer components \{/);
    expect(b22).toMatch(/\.kv-view-artboard \{[^}]*box-shadow:[^}]*0 24px 64px rgba\(0, 0, 0, 0\.45\)/);
    expect(b22).toMatch(/\.kv-view-stage \{[^}]*#131522/);
    expect(/\.kv-view-stage \{[^}]*animation/.test(b22)).toBe(false);
    expect(b22).toMatch(/@media \(prefers-reduced-motion: reduce\) \{\s*\.kv-view-shimmer::after,\s*\.kv-cinema,\s*\.kv-cinema-slide \{\s*animation: none;/);
    expect(b22).not.toMatch(/@import|url\(https?:/);
  });
});
