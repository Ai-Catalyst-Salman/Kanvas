"use client";

import { createContext, memo, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { Check, ChevronRight, Trash2, Upload } from "lucide-react";
import type { TextElement } from "@/lib/schema";
import { defaultShapeText } from "@/lib/shapeStyle";
import { CUSTOM_FONT_MAX_BYTES, CUSTOM_FONTS_MAX } from "@/lib/schema";
import {
  FONT_PAIRINGS,
  FONT_TABS,
  displayName,
  ensureFontCss,
  ensureFontPreview,
  findFont,
  fontCatalogueVersion,
  fontStack,
  hasItalic,
  loadFontManifest,
  previewStack,
  searchFonts,
  subscribeFontCatalogue,
  type FontCategory,
} from "@/lib/fonts";
import { browserCanLoad, checkFontFile, makeCustomFont, sanitizeFamilyName } from "@/lib/customFonts";
import { newId } from "@/lib/factory";
import { useActivePage, useEditor } from "@/store/editor";
import { useBrand } from "@/store/brand";
import { applyFont, applyFontStyle, applyPairing, selectedShapeText, selectedText } from "../actions";
import { insertAtCenter } from "./insert";
import { SearchBox, cx } from "../ui";

/**
 * Batch 4E-2: the Font drawer (opened from the text toolbar's font button).
 * Layout follows the captured editor (specs/parity/batch4e2-text-fonts.md):
 * Font | Text styles tabs; search; category tabs; Recently used, Document,
 * Brand Kit and uploaded fonts; then every font. Rows render in their own face
 * and hovering / focusing one previews it on the selected text (no undo step);
 * a click commits it as one step.
 *
 * Batch 7F: with nothing selected the drawer still lists the whole catalogue
 * (clicking a font adds a text box in it), and a failed manifest fetch offers
 * Retry and retries by itself when the browser comes back online.
 */

/** Apply to the selected text, or (nothing selected) add a new text box in that font: one undo step either way. */
function pickFont(family: string, weight?: number): void {
  if (selectedText().length || selectedShapeText().length) void applyFont(family, weight);
  else insertAtCenter({ kind: "text", preset: "subheading", family });
}

type Tab = (typeof FONT_TABS)[number]["id"];

function useSelectedText(): TextElement[] {
  const page = useActivePage();
  const ids = useEditor((s) => s.selectedIds);
  const editingId = useEditor((s) => s.editingId);
  // Batch 6S: text typed inside a shape (or a line label) is restyled here too; only its face fields are read.
  return page.elements.flatMap((e): TextElement[] => {
    if (!ids.includes(e.id)) return [];
    if (e.type === "text") return [e];
    if (e.type === "shape" && (e.text || editingId === e.id)) {
      const t = e.text ?? defaultShapeText(e);
      return [{ id: e.id, fontFamily: t.fontFamily, fontWeight: t.fontWeight, italic: t.italic, fontSize: t.fontSize, color: t.color } as TextElement];
    }
    return [];
  });
}

/** Stable empty list: a fresh `[]` in a zustand selector re-renders forever (React #185). */
const NO_FONTS: NonNullable<ReturnType<typeof useEditor.getState>["doc"]["fonts"]> = [];

let hoverTimer: ReturnType<typeof setTimeout> | undefined;
/**
 * Canvas preview. Pointer hover waits a moment (hover intent) so sweeping the
 * pointer down the list does not fetch a full font for every row it crosses.
 * Only real pointer movement previews: the hovers browsers synthesize while the
 * list scrolls under a still pointer carry no movement, and scrolling cancels a
 * pending preview, so scrolling the drawer never restyles the canvas.
 */
let pending: string | null = null;
const cancelHover = () => {
  clearTimeout(hoverTimer);
  pending = null;
};
const preview = (family: string | null, delay = 0) => {
  if (family && delay && pending === family) return; // already waiting for this row
  cancelHover();
  if (family && delay) {
    pending = family;
    hoverTimer = setTimeout(() => {
      pending = null;
      useEditor.getState().setFontPreview(family);
    }, delay);
  } else useEditor.getState().setFontPreview(family);
};

/** Re-render when the extended catalogue (manifest) registers. */
const useFontCatalogue = () => useSyncExternalStore(subscribeFontCatalogue, fontCatalogueVersion, () => 0);

/**
 * Batch 4E-3: rows load their (tiny, text-subset) preview face only when they
 * scroll near the drawer viewport. One IntersectionObserver per drawer.
 */
type Observe = (el: Element, family: string) => () => void;
const PreviewObserver = createContext<Observe | null>(null);

function usePreviewObserver(root: RefObject<HTMLElement | null>): Observe {
  const io = useRef<IntersectionObserver | null>(null);
  const families = useRef(new WeakMap<Element, string>());
  /** Rows currently near the viewport: a queued preview whose row has left is skipped. */
  const near = useRef(new Set<Element>());
  useEffect(() => () => io.current?.disconnect(), []);
  return useCallback<Observe>(
    (el, family) => {
      if (typeof IntersectionObserver === "undefined") {
        void ensureFontPreview(family);
        return () => {};
      }
      io.current ??= new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            const f = families.current.get(e.target);
            if (!e.isIntersecting || !f) {
              near.current.delete(e.target);
              continue;
            }
            near.current.add(e.target);
            const target = e.target;
            void ensureFontPreview(f, () => near.current.has(target)).then((ok) => ok && io.current?.unobserve(target));
          }
        },
        { root: root.current?.closest("[data-rail-body]") ?? null, rootMargin: "240px 0px" },
      );
      families.current.set(el, family);
      io.current.observe(el);
      return () => {
        near.current.delete(el);
        io.current?.unobserve(el);
      };
    },
    [root],
  );
}

const FontRow = memo(function FontRow({ family, current, custom }: { family: string; current: boolean; custom?: boolean }) {
  const def = findFont(family);
  const weights = def?.weights ?? [];
  const [open, setOpen] = useState(false);
  const stack = fontStack(family);
  const observe = useContext(PreviewObserver);
  const lazy = !!def && !custom;
  const rowRef = useCallback((n: HTMLLIElement | null) => (n && lazy && observe ? observe(n, family) : undefined), [observe, family, lazy]);
  return (
    <li data-font-row={family} ref={rowRef}>
      <div className={cx("group flex items-center rounded-lg pr-2", current ? "bg-violet-50" : "hover:bg-neutral-100")}>
        <button
          type="button"
          aria-label={`Show the font styles for ${family}`}
          aria-expanded={open}
          disabled={weights.length < 2}
          onClick={() => {
            if (!open) void ensureFontCss(family); // the weight list renders the real faces: load them on demand
            setOpen((o) => !o);
          }}
          className="flex h-10 w-7 shrink-0 items-center justify-center text-neutral-500 disabled:opacity-0"
        >
          <ChevronRight size={14} className={cx("transition-transform", open && "rotate-90")} />
        </button>
        <button
          type="button"
          aria-pressed={current}
          aria-label={family}
          onPointerMove={(e) => {
            if ((e.movementX || e.movementY || e.pointerType !== "mouse") && useEditor.getState().fontPreview !== family) preview(family, 90);
          }}
          onPointerLeave={cancelHover}
          onFocus={() => preview(family)}
          onBlur={() => preview(null)}
          onClick={() => {
            cancelHover();
            pickFont(family);
          }}
          className="flex h-10 min-w-0 flex-1 items-center justify-between gap-2 text-left text-[17px] leading-6"
          style={{ fontFamily: lazy ? previewStack(family) : stack }}
        >
          {/* Fixed line box: a preview face arriving never changes the row's text metrics (no layout shift). */}
          <span className="block h-6 truncate leading-6">{family}</span>
          {custom && <span className="shrink-0 rounded bg-neutral-100 px-1 font-sans text-[10px] text-neutral-500">Uploaded</span>}
          {current && <Check size={16} className="shrink-0 text-violet-700" aria-hidden />}
        </button>
      </div>
      {open && (
        <ul className="ml-7 border-l border-neutral-200 pl-2">
          {weights.map((w) => (
            <li key={w}>
              <button
                type="button"
                onClick={() => pickFont(family, w)}
                className="block w-full rounded px-2 py-1 text-left text-sm hover:bg-neutral-100"
                style={{ fontFamily: stack, fontWeight: w }}
              >
                {family} {w}
              </button>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
});

function Section({ label, children, count }: { label: string; children: React.ReactNode; count?: number }) {
  return (
    <section aria-label={label} className="border-t border-neutral-200 pt-2 first:border-t-0 first:pt-0">
      <h3 className="mb-1 text-sm font-semibold">{count !== undefined ? `${label} (${count})` : label}</h3>
      {children}
    </section>
  );
}

/** Category tabs: one fixed-height row, ←/→ move between tabs. */
function CategoryTabs({ value, onChange }: { value: Tab; onChange: (t: Tab) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Font categories"
      className="-mx-1 flex h-9 items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      onKeyDown={(e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const i = FONT_TABS.findIndex((t) => t.id === value);
        const next = FONT_TABS[(i + (e.key === "ArrowRight" ? 1 : FONT_TABS.length - 1)) % FONT_TABS.length];
        onChange(next.id);
        (e.currentTarget.querySelector(`[data-font-tab="${next.id}"]`) as HTMLElement | null)?.focus();
      }}
    >
      {FONT_TABS.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          data-font-tab={t.id}
          aria-selected={value === t.id}
          tabIndex={value === t.id ? 0 : -1}
          onClick={() => onChange(t.id)}
          className={cx(
            "h-8 shrink-0 rounded-full border px-3 text-[13px]",
            value === t.id ? "border-neutral-900 bg-neutral-900 text-white" : "border-neutral-300 text-neutral-800 hover:bg-neutral-100",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** Weight + italic of the selected text's current font. */
function CurrentStyle({ el }: { el: TextElement }) {
  const def = findFont(el.fontFamily);
  // Uploaded fonts: any weight (the browser synthesizes the ones the file lacks).
  const weights = def?.weights ?? [100, 200, 300, 400, 500, 600, 700, 800, 900];
  const canItalic = hasItalic(el.fontFamily);
  return (
    <section aria-label="Font style" className="flex items-center gap-2 rounded-lg bg-neutral-50 p-2">
      <span className="min-w-0 flex-1 truncate text-sm" style={{ fontFamily: el.fontFamily }}>
        {displayName(el.fontFamily)}
      </span>
      <label className="flex items-center gap-1 text-xs text-neutral-500">
        <span className="sr-only">Font weight</span>
        <select
          aria-label="Font weight"
          value={weights.includes(el.fontWeight) ? el.fontWeight : weights[0]}
          onChange={(e) => void applyFontStyle(Number(e.target.value))}
          className="h-8 rounded-md border border-neutral-300 bg-white px-1 text-sm text-neutral-800"
        >
          {weights.map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        aria-label="Italic style"
        aria-pressed={el.italic}
        disabled={!canItalic && !el.italic}
        title={canItalic ? "Italic" : "This font has no italic"}
        onClick={() => void applyFontStyle(el.fontWeight, !el.italic)}
        className={cx("h-8 w-8 rounded-md border text-sm italic disabled:opacity-40", el.italic ? "border-violet-600 bg-violet-50 text-violet-700" : "border-neutral-300 hover:bg-neutral-100")}
      >
        I
      </button>
    </section>
  );
}

/** Upload with guardrails: licence confirmation, real font signature, size and count caps, browser decode. */
function UploadFont() {
  const fonts = useEditor((s) => s.doc.fonts ?? NO_FONTS);
  const [agreed, setAgreed] = useState(false);
  const [status, setStatus] = useState<{ kind: "error" | "ok"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const full = fonts.length >= CUSTOM_FONTS_MAX;

  async function onFile(file: File) {
    setStatus(null);
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.slice(0, CUSTOM_FONT_MAX_BYTES + 1).arrayBuffer());
      const check = checkFontFile(file.size > CUSTOM_FONT_MAX_BYTES ? new Uint8Array(CUSTOM_FONT_MAX_BYTES + 1) : bytes, fonts.length);
      if (!check.ok) return setStatus({ kind: "error", text: check.error });
      await loadFontManifest(); // so an upload is never named like a catalogue font
      const family = sanitizeFamilyName(file.name, fonts.map((f) => f.family));
      if (!family) return setStatus({ kind: "error", text: "Rename the file using letters or numbers, then try again." });
      if (!(await browserCanLoad(bytes, family))) return setStatus({ kind: "error", text: "This font file is damaged or not supported by your browser." });
      useEditor.getState().addCustomFont(makeCustomFont({ id: newId("font"), bytes, format: check.format, family, fileName: file.name }));
      setStatus({ kind: "ok", text: `“${family}” added to this design.` });
    } catch {
      setStatus({ kind: "error", text: "That font could not be read." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Upload a font" className="space-y-2 rounded-lg border border-dashed border-neutral-300 p-3 text-xs text-neutral-600">
      <p>
        WOFF2, WOFF, TTF or OTF · up to {CUSTOM_FONT_MAX_BYTES / 1024 / 1024} MB · {CUSTOM_FONTS_MAX} per design. Uploaded fonts are embedded in this design and its exports.
      </p>
      <label className="flex items-start gap-2">
        <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} className="mt-0.5 accent-violet-600" />
        <span>I own this font or its licence lets me use and embed it.</span>
      </label>
      <label
        className={cx(
          "flex h-9 items-center justify-center gap-2 rounded-lg text-sm font-medium",
          agreed && !full && !busy ? "cursor-pointer bg-violet-600 text-white hover:bg-violet-700" : "cursor-not-allowed bg-neutral-100 text-neutral-400",
        )}
      >
        <Upload size={15} aria-hidden /> {busy ? "Checking…" : full ? "Font limit reached" : "Choose font file"}
        <input
          type="file"
          aria-label="Choose font file"
          accept=".woff2,.woff,.ttf,.otf,font/woff2,font/woff,font/ttf,font/otf"
          disabled={!agreed || full || busy}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) void onFile(f);
          }}
        />
      </label>
      {status && (
        <p role={status.kind === "error" ? "alert" : "status"} className={status.kind === "error" ? "text-red-600" : "text-emerald-700"}>
          {status.text}
        </p>
      )}
    </section>
  );
}

function FontTab({ el }: { el: TextElement | null }) {
  const pages = useEditor((s) => s.doc.pages);
  const custom = useEditor((s) => s.doc.fonts);
  const recent = useEditor((s) => s.recentFonts);
  const kit = useBrand((s) => s.kits.find((k) => k.id === s.activeKitId) ?? s.kits[0]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const [uploading, setUploading] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const observe = usePreviewObserver(root);
  const catalogue = useFontCatalogue();
  useEffect(() => {
    const body = root.current?.closest("[data-rail-body]");
    if (!body) return;
    const onScroll = cancelHover;
    body.addEventListener("scroll", onScroll, { passive: true });
    return () => body.removeEventListener("scroll", onScroll);
  }, []);
  const { status: manifest, retry: retryManifest } = useManifestStatus();

  const current = el ? displayName(el.fontFamily).toLowerCase() : "";
  const customNames = useMemo(() => (custom ?? []).map((f) => f.family), [custom]);
  const available = (f: string) => !!findFont(f) || customNames.some((c) => c.toLowerCase() === f.toLowerCase());
  const inDocument = useMemo(() => {
    const set = new Set<string>();
    for (const p of pages) for (const e of p.elements) if (e.type === "text") set.add(displayName(e.fontFamily));
    return [...set].filter(available).sort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages, customNames, catalogue]);
  const brandFonts = [...new Set([kit.fonts.heading, kit.fonts.subheading, kit.fonts.body].filter((f): f is string => !!f))];
  const recents = recent.map((r) => r.family).filter(available);

  const q = query.trim().toLowerCase();
  const filtering = !!q || tab !== "all";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const results = useMemo(() => searchFonts(query, tab === "all" ? "all" : (tab as FontCategory)), [query, tab, catalogue]);
  const customHits = tab === "all" ? customNames.filter((f) => !q || f.toLowerCase().includes(q)) : [];

  // Render the (up to ~1,250-row) list in pages: more rows are appended below as the
  // sentinel nears the drawer viewport, so nothing above the fold ever moves.
  const listKey = `${q}|${tab}`;
  const [paging, setPaging] = useState({ key: listKey, limit: ROW_PAGE });
  const limit = paging.key === listKey ? paging.limit : ROW_PAGE;
  const shown = results.slice(0, limit);
  const sentinel = useRef<HTMLLIElement>(null);
  useEffect(() => {
    const node = sentinel.current;
    if (!node || shown.length >= results.length || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      (entries) => entries.some((e) => e.isIntersecting) && setPaging({ key: listKey, limit: limit + ROW_PAGE * 2 }),
      { root: root.current?.closest("[data-rail-body]") ?? null, rootMargin: "600px 0px" },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [listKey, limit, shown.length, results.length]);

  const switchTab = (t: Tab) => {
    setTab(t);
    const body = root.current?.closest("[data-rail-body]");
    if (body) body.scrollTop = 0;
  };

  const row = (f: string, isCustom = false) => <FontRow key={f} family={f} current={f.toLowerCase() === current} custom={isCustom || customNames.includes(f)} />;

  return (
    <PreviewObserver.Provider value={observe}>
    <div ref={root} className="space-y-3" data-font-tab-panel={tab}>
      <div className="sticky top-0 z-[1] -mx-4 space-y-2 bg-white px-4 pb-2 pt-0.5">
        <SearchBox label="Search fonts" placeholder="Try “Script” or “Open Sans”" value={query} onChange={setQuery} />
        <CategoryTabs value={tab} onChange={switchTab} />
      </div>
      {el ? <CurrentStyle el={el} /> : <p className="text-xs text-neutral-500">Nothing selected: click a font to add a text box in it.</p>}
      <button
        type="button"
        aria-expanded={uploading}
        onClick={() => setUploading((u) => !u)}
        className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 text-sm hover:bg-neutral-50"
      >
        <Upload size={15} aria-hidden /> Upload a font
      </button>
      {uploading && <UploadFont />}
      {/* Rows preview on hover; leaving the list (or the drawer) restores the real font. */}
      <div role="group" aria-label="Fonts" className="space-y-3" onPointerLeave={() => preview(null)}>
        {!filtering && (
          <>
            {recents.length > 0 && (
              <Section label="Recently used">
                <ul>{recents.map((f) => row(f))}</ul>
              </Section>
            )}
            <Section label="Document fonts">
              <ul>{inDocument.map((f) => row(f))}</ul>
            </Section>
            <Section label="Brand Kit">
              {brandFonts.length ? (
                <ul>{brandFonts.map((f) => row(f))}</ul>
              ) : (
                <button type="button" onClick={() => useEditor.getState().setRailTab("brand")} className="w-full rounded-md px-2 py-2 text-left text-xs text-neutral-500 hover:bg-neutral-100">
                  No brand fonts. Add your brand fonts in Brand Kit
                </button>
              )}
            </Section>
            {(custom ?? []).length > 0 && <UploadedFonts />}
          </>
        )}
        <Section label={filtering ? "Results" : "All fonts"} count={filtering ? results.length + customHits.length : undefined}>
          {results.length + customHits.length ? (
            <ul data-font-list-total={results.length}>
              {filtering && customHits.map((f) => row(f, true))}
              {shown.map((f) => row(f.family))}
              {shown.length < results.length && <li ref={sentinel} aria-hidden className="h-10" data-font-sentinel />}
            </ul>
          ) : manifest !== "loading" ? (
            <p className="px-2 py-3 text-sm text-neutral-500">No fonts match “{query.trim()}”. Try a category such as “Serif” or “Script”.</p>
          ) : null}
          <ManifestStatus status={manifest} retry={retryManifest} />
        </Section>
      </div>
    </div>
    </PreviewObserver.Provider>
  );
}

const ROW_PAGE = 60;

type ManifestState = "loading" | "ready" | "offline";
/**
 * Starts the manifest fetch and reports its state. A failure is never final:
 * Retry (or the browser coming back online) fetches again (lib/fonts resets its promise).
 */
function useManifestStatus(): { status: ManifestState; retry: () => void } {
  const catalogue = useFontCatalogue();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setFailed(false);
    setAttempt((a) => a + 1);
  }, []);
  useEffect(() => {
    let alive = true;
    void loadFontManifest().then((ok) => alive && setFailed(!ok));
    return () => {
      alive = false;
    };
  }, [attempt]);
  useEffect(() => {
    if (!failed) return;
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, [failed, retry]);
  return { status: catalogue > 0 ? "ready" : failed ? "offline" : "loading", retry };
}

function ManifestStatus({ status, retry }: { status: ManifestState; retry: () => void }) {
  if (status === "ready") return null;
  return (
    <p role="status" className="flex h-10 items-center gap-2 px-2 text-xs text-neutral-500">
      <span className="min-w-0 flex-1">{status === "loading" ? "Loading more Google Fonts…" : "Couldn’t load the Google Fonts list. Showing built-in fonts."}</span>
      {status === "offline" && (
        <button type="button" onClick={retry} className="h-7 shrink-0 rounded-md border border-neutral-300 px-2 font-medium text-neutral-700 hover:bg-neutral-50">
          Retry
        </button>
      )}
    </p>
  );
}

function UploadedFonts() {
  const fonts = useEditor((s) => s.doc.fonts ?? NO_FONTS);
  return (
    <Section label="Uploaded fonts">
      <ul>
        {fonts.map((f) => (
          <li key={f.id} className="flex items-center">
            <div className="min-w-0 flex-1">
              <ul>
                <FontRow family={f.family} current={false} custom />
              </ul>
            </div>
            <button
              type="button"
              aria-label={`Remove ${f.family}`}
              title="Remove from this design (text using it falls back to a system font)"
              onClick={() => useEditor.getState().removeCustomFont(f.id)}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-neutral-100"
            >
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

/** Text styles: curated heading / body pairings applied to the selection in one step. */
function TextStylesTab() {
  // The samples render in the real faces (10 pairings, bundled fonts): load their stylesheets on demand.
  useEffect(() => {
    for (const p of FONT_PAIRINGS) {
      void ensureFontCss(p.heading);
      void ensureFontCss(p.body);
    }
  }, []);
  return (
    <div className="space-y-2">
      <p className="text-xs text-neutral-500">Applies the heading font to the largest selected text and the body font to the rest.</p>
      <ul className="space-y-2" aria-label="Font pairings">
        {FONT_PAIRINGS.map((p) => (
          <li key={p.id}>
            <button
              type="button"
              aria-label={`Apply ${p.heading} and ${p.body} pairing`}
              data-pairing={p.id}
              onClick={() => void applyPairing(p.heading, p.body, p.headingWeight)}
              className="block w-full rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2 text-left hover:border-neutral-300 hover:bg-neutral-100"
            >
              <span className="block text-[10px] uppercase tracking-wider text-neutral-500" style={{ fontFamily: fontStack(p.body) }}>
                {p.sample.kicker}
              </span>
              <span className="block truncate text-xl leading-tight" style={{ fontFamily: fontStack(p.heading), fontWeight: p.headingWeight }}>
                {p.sample.title}
              </span>
              <span className="block truncate text-xs text-neutral-600" style={{ fontFamily: fontStack(p.body) }}>
                {p.sample.body}
              </span>
              <span className="mt-1 block font-sans text-[10px] text-neutral-400">
                {p.heading} · {p.body}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function FontPanel() {
  const sel = useSelectedText();
  const [tab, setTab] = useState<"font" | "styles">("font");

  // Batch 4E-3: no font CSS is loaded up front; rows fetch tiny preview subsets as they scroll into view.
  useEffect(() => () => preview(null), []); // closing the drawer ends any preview

  if (!sel.length) return <FontTab el={null} />;
  return (
    <div className="space-y-3">
      <div role="tablist" aria-label="Font drawer" className="grid grid-cols-2 border-b border-neutral-200">
        {(
          [
            ["font", "Font"],
            ["styles", "Text styles"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => {
              preview(null);
              setTab(id);
            }}
            className={cx("-mb-px h-9 border-b-2 text-sm", tab === id ? "border-violet-600 font-semibold text-neutral-900" : "border-transparent text-neutral-500 hover:text-neutral-800")}
          >
            {label}
          </button>
        ))}
      </div>
      {tab === "font" ? <FontTab el={sel[0]} /> : <TextStylesTab />}
    </div>
  );
}
