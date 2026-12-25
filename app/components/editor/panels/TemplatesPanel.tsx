"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, BookmarkPlus, ChevronLeft, ChevronRight, Star, Trash2 } from "lucide-react";
import { getActivePage, useEditor } from "@/store/editor";
import type { Page } from "@/lib/schema";
import { loadDocumentFonts } from "@/lib/fonts";
import { materializePages, materializeTemplate, type Template } from "@/lib/templates";
import {
  builtinEntries,
  importedTemplates,
  loadTemplateManifest,
  loadTemplatePack,
  subscribeTemplateCatalog,
  templateCatalogVersion,
  type CatalogTemplate,
} from "@/lib/templateCatalog";
import {
  LEGACY_CATEGORY,
  STUDIO_CATEGORIES,
  TEMPLATE_FORMATS,
  filterGallery,
  loadStudioIndex,
  loadStudioPages,
  starredTemplates,
  studioIndex,
  studioIndexVersion,
  studioPagesNow,
  subscribeStudioIndex,
  subscribeTemplateStars,
  templateStarsVersion,
  toggleTemplateStar,
  type GalleryLike,
  type StudioCategory,
  type StudioMeta,
  type TemplateFormat,
} from "@/lib/templates/index";
import { applyBrandStyle, canApplyBrandStyle } from "@/lib/templates/brandStyle";
import type { BrandKit } from "@/lib/brand";
import { searchSavedTemplates, templatePages, type SavedTemplateEntry } from "@/lib/savedTemplates";
import { deleteSavedTemplate, loadSavedTemplates, openSaveTemplateDialog, useSavedTemplates } from "@/store/savedTemplates";
import { useBrand } from "@/store/brand";
import { useDrive } from "@/store/drive";
import { showToast } from "@/store/app";
import { ScaledPage } from "../PageView";
import { SearchBox, cx } from "../ui";
import { useIncremental } from "./elements/CatalogGrid";

/**
 * Templates drawer. Batch 3: search, categories, per-template page view,
 * every apply one undo step, fonts loaded before pages land.
 *
 * Batch 7T (Canva-Pro parity): one catalogue over the built-ins, the
 * imported Figma packs and Brand / Saved templates, as carousels with
 * "See all" drill-downs; cards keep a fixed size (CLS 0).
 *
 * Batch 15: the studio library (lib/templates/index): 8 categories, format
 * chips, stars, a chunked "See all" grid (24 cards, then "Load more") and a
 * multi-page preview where all pages, one page, or the pages as new pages
 * apply in one undo step, optionally restyled with the active Brand Kit.
 * Its index loads when this panel opens; a category's pages load when one of
 * its cards scrolls into view (or is previewed / applied).
 */

const previewCache = new Map<string, Page[]>();
export function previewPages(t: Template): Page[] {
  let p = previewCache.get(t.id);
  if (!p) {
    p = t.build();
    previewCache.set(t.id, p);
  }
  return p;
}

export type ApplyWhich = "all-replace" | "all-append" | { page: number; replace?: boolean };

/**
 * Apply pages authored at `src` size. A blank one-page design adopts that
 * size; otherwise pages are scaled to fit. One undo step; the store clones
 * the pages (fresh ids), so the source is never shared with the document.
 */
export async function applyPagesFrom(src: { pages: Page[]; width: number; height: number }, which: ApplyWhich): Promise<void> {
  const s = useEditor.getState();
  const blank = s.doc.pages.length === 1 && s.doc.pages[0].elements.length === 0;
  const target = blank ? { width: src.width, height: src.height } : s.doc.size;
  const pages = materializePages(src.pages, src, target);
  await loadDocumentFonts(pages);
  commit(pages, blank ? target : undefined, which);
}

/** Apply a built-in template (Batch 3 signature, used by Home and tests). */
export async function applyTemplate(t: Template, which: ApplyWhich): Promise<void> {
  const s = useEditor.getState();
  const blank = s.doc.pages.length === 1 && s.doc.pages[0].elements.length === 0;
  const target = blank ? { width: t.width, height: t.height } : s.doc.size;
  const pages = materializeTemplate(t, target);
  await loadDocumentFonts(pages);
  commit(pages, blank ? target : undefined, which);
}

/** Batch 15: apply a studio template (optionally in the Brand Kit's colours and fonts). Always one undo step. */
export async function applyStudioTemplate(meta: StudioMeta, which: ApplyWhich, brand?: Pick<BrandKit, "colors" | "fonts"> | null): Promise<void> {
  const pages = await loadStudioPages(meta);
  const styled = brand && canApplyBrandStyle(brand) ? applyBrandStyle(pages, meta, brand) : pages;
  await applyPagesFrom({ pages: styled, width: meta.width, height: meta.height }, which);
}

function commit(pages: Page[], size: { width: number; height: number } | undefined, which: ApplyWhich) {
  const st = useEditor.getState();
  const blank = st.doc.pages.length === 1 && st.doc.pages[0].elements.length === 0;
  if (which === "all-replace") st.applyTemplatePages(pages, "replace-all", size);
  else if (which === "all-append") st.applyTemplatePages(pages, blank ? "replace-all" : "append-all", size);
  else {
    const p = pages[which.page];
    if (!p) return;
    const empty = getActivePage().elements.length === 0;
    st.applyTemplatePages([p], which.replace || empty ? "replace-current" : "insert-after", size);
  }
}

/** Batch 7T: "Use template" on a saved template: always a fresh copy of every page. */
export async function applySavedTemplate(t: SavedTemplateEntry): Promise<void> {
  const s = useEditor.getState();
  const blank = s.doc.pages.length === 1 && s.doc.pages[0].elements.length === 0;
  await applyPagesFrom({ pages: templatePages(t), width: t.doc.size.width, height: t.doc.size.height }, blank ? "all-replace" : "all-append");
}

export function useTemplateFonts(templates: Template[]) {
  useEffect(() => {
    void loadDocumentFonts(templates.flatMap((t) => previewPages(t)));
  }, [templates]);
}

// ---------------------------------------------------------------- the gallery (built-ins + studio + Figma imports)

export interface GalleryItem extends GalleryLike {
  category: StudioCategory;
  kind: "builtin" | "studio" | "imported";
  builtin?: Template;
  studio?: StudioMeta;
  catalog?: CatalogTemplate;
}

export function galleryItems(studio: StudioMeta[] | null, imported: CatalogTemplate[] | null, pageCount: (t: Template) => number = (t) => previewPages(t).length): GalleryItem[] {
  // Built-ins first (stable positions for existing users), then the studio library, then Figma imports.
  const out: GalleryItem[] = builtinEntries(pageCount).map((b) => ({ id: b.id, title: b.title, category: LEGACY_CATEGORY[b.id] ?? b.shelf, tags: b.tags, width: b.width, height: b.height, pageCount: b.pageCount, kind: "builtin", builtin: b.builtin }));
  for (const m of studio ?? []) out.push({ id: m.id, title: m.title, category: m.category, tags: m.tags, width: m.width, height: m.height, pageCount: m.pageCount, print: m.print, kind: "studio", studio: m });
  const seen = new Set(out.map((t) => t.id));
  for (const t of imported ?? []) if (!seen.has(t.id)) out.push({ id: t.id, title: t.title, category: t.shelf, tags: t.tags, width: t.width, height: t.height, pageCount: t.pageCount, kind: "imported", catalog: t });
  return out;
}

async function applyGalleryItem(t: GalleryItem, which: ApplyWhich, brand?: BrandKit | null) {
  try {
    if (t.builtin) await applyTemplate(t.builtin, which);
    else if (t.studio) await applyStudioTemplate(t.studio, which, brand);
    else if (t.catalog) await applyPagesFrom({ pages: await loadTemplatePack(t.catalog), width: t.width, height: t.height }, which);
  } catch (e) {
    showToast(e instanceof Error ? e.message : "Couldn't apply this template.");
  }
}

function useStore<T>(subscribe: (l: () => void) => () => void, version: () => number, read: () => T): T {
  const v = useSyncExternalStore(subscribe, version, version);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `v` is the change signal for `read`
  return useMemo(() => read(), [v]);
}

const sizeBadge = (w: number, h: number, pages: number) => (pages > 1 ? `${pages} pages` : `${Math.round(w)} × ${Math.round(h)}`);

// ---------------------------------------------------------------- thumbnails

const THUMB_H = 118;
const CARD_W = 150;
const boxW = (w: number, h: number, maxW = CARD_W, maxH = THUMB_H) => Math.min(maxW, (maxH * w) / h);

/** Mounts children once the box has scrolled into view (then keeps them). */
function useSeen<T extends Element>(): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined");
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    }, { rootMargin: "120px" });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

const fontsRequested = new Set<string>();
function useStudioPages(meta: StudioMeta | undefined, active: boolean): Page[] | null {
  const [pages, setPages] = useState<Page[] | null>(() => (meta ? studioPagesNow(meta.id) ?? null : null));
  useEffect(() => {
    if (!meta || !active || pages) return;
    let alive = true;
    loadStudioPages(meta)
      .then((p) => {
        if (!fontsRequested.has(meta.id)) {
          fontsRequested.add(meta.id);
          void loadDocumentFonts(p);
        }
        if (alive) setPages(p);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [meta, active, pages]);
  return pages;
}

/** Placeholder drawn from the template's colour story (same box as the real preview). */
function SpecThumb({ t, w }: { t: GalleryItem; w: number }) {
  const pal = t.studio?.palette;
  const h = (w * t.height) / t.width;
  return (
    <span aria-hidden className="relative block overflow-hidden" style={{ width: w, height: h, background: pal ? `linear-gradient(135deg, ${pal[0]}, ${pal[1]})` : "#f5f5f5" }}>
      {pal && <span className="absolute left-[10%] top-[18%] h-[6%] w-[40%] rounded-full" style={{ background: pal[2] }} />}
      {pal && <span className="absolute left-[10%] top-[32%] h-[10%] w-[70%] rounded" style={{ background: pal[4], opacity: 0.85 }} />}
      {pal && <span className="absolute bottom-[14%] right-[10%] h-[22%] w-[22%] rounded-full" style={{ background: pal[3], opacity: 0.9 }} />}
    </span>
  );
}

function Thumb({ t }: { t: GalleryItem }) {
  const [ref, seen] = useSeen<HTMLSpanElement>();
  const pages = useStudioPages(t.studio, seen);
  const w = boxW(t.width, t.height);
  let inner: React.ReactNode;
  if (!seen) inner = <SpecThumb t={t} w={w} />;
  else if (t.builtin) inner = <ScaledPage page={previewPages(t.builtin)[0]} width={t.width} height={t.height} boxWidth={w} />;
  else if (t.studio) inner = pages ? <ScaledPage page={pages[0]} width={t.width} height={t.height} boxWidth={w} /> : <SpecThumb t={t} w={w} />;
  else if (t.catalog?.thumbUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- static same-origin preview in a fixed box
    inner = <img src={t.catalog.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-contain" />;
  } else inner = <span className="text-xs text-neutral-400">{t.title}</span>;
  return (
    <span ref={ref} className="flex h-full w-full items-center justify-center" data-thumb-ready={seen && (!t.studio || !!pages) ? "1" : undefined}>
      {inner}
    </span>
  );
}

// ---------------------------------------------------------------- cards

function Card({ title, badge, thumb, onOpen, onUse, extra, wide }: { title: string; badge: string; thumb: React.ReactNode; onOpen: () => void; onUse: () => void; extra?: React.ReactNode; wide?: boolean }) {
  return (
    <div role="group" aria-label={title} className={cx("group relative", wide ? "w-full" : "w-[150px] shrink-0 snap-start")} data-template-card>
      <button
        type="button"
        aria-label={`Open template ${title}`}
        title={title}
        onClick={onOpen}
        className="block w-full overflow-hidden rounded-md border border-neutral-200 bg-neutral-50 text-left hover:ring-2 hover:ring-violet-500"
      >
        <span className="flex items-center justify-center overflow-hidden" style={{ height: THUMB_H }}>
          {thumb}
        </span>
      </button>
      <span className="pointer-events-none absolute right-1.5 top-1.5 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">{badge}</span>
      {extra}
      <button
        type="button"
        aria-label={`Use template ${title}`}
        onClick={onUse}
        className="absolute inset-x-1.5 h-7 rounded-md bg-violet-600 text-xs font-semibold text-white opacity-0 shadow transition-opacity hover:bg-violet-700 focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
        style={{ top: THUMB_H - 34 }}
      >
        Use template
      </button>
      <p className="mt-1 h-4 truncate text-xs leading-4 text-neutral-600">{title}</p>
    </div>
  );
}

function StarButton({ t, starred }: { t: GalleryItem; starred: boolean }) {
  return (
    <button
      type="button"
      aria-label={`${starred ? "Unstar" : "Star"} template ${t.title}`}
      aria-pressed={starred}
      title={starred ? "Unstar" : "Star"}
      onClick={() => toggleTemplateStar(t.id)}
      className={cx(
        "absolute left-1.5 top-1.5 flex h-6 w-6 items-center justify-center rounded bg-white/90 shadow hover:bg-white focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100",
        starred ? "text-amber-500 opacity-100" : "text-neutral-600 opacity-0",
      )}
    >
      <Star size={13} fill={starred ? "currentColor" : "none"} />
    </button>
  );
}

function GalleryCard({ t, onOpen, wide, starred }: { t: GalleryItem; onOpen: (t: GalleryItem) => void; wide?: boolean; starred: boolean }) {
  const use = () => {
    if (t.pageCount > 1) return onOpen(t); // decks: choose all pages or one page
    void applyGalleryItem(t, { page: 0 });
  };
  return <Card title={t.title} badge={sizeBadge(t.width, t.height, t.pageCount)} thumb={<Thumb t={t} />} onOpen={() => onOpen(t)} onUse={use} wide={wide} extra={<StarButton t={t} starred={starred} />} />;
}

function SavedThumb({ t }: { t: SavedTemplateEntry }) {
  if (t.thumb) {
    // eslint-disable-next-line @next/next/no-img-element -- data URL preview in a fixed box
    return <img src={t.thumb} alt="" draggable={false} className="h-full w-full object-contain" />;
  }
  const { width, height } = t.doc.size;
  return <ScaledPage page={t.doc.pages[0]} width={width} height={height} boxWidth={boxW(width, height)} />;
}

function SavedCard({ t, wide }: { t: SavedTemplateEntry; wide?: boolean }) {
  const remove = () => {
    if (!confirm(`Delete the template “${t.title}”? Designs made from it are not affected.`)) return;
    void deleteSavedTemplate(t.id).catch((e) => showToast(e instanceof Error ? e.message : "Couldn't delete the template."));
  };
  const use = () => void applySavedTemplate(t).then(() => showToast(`Added a copy of “${t.title}”`));
  return (
    <Card
      title={t.title}
      badge={sizeBadge(t.doc.size.width, t.doc.size.height, t.doc.pages.length)}
      thumb={<SavedThumb t={t} />}
      onOpen={use}
      onUse={use}
      wide={wide}
      extra={
        <>
          {t.brand && <span className="pointer-events-none absolute left-1.5 top-1.5 rounded bg-amber-400 px-1.5 py-0.5 text-[10px] font-bold text-amber-950">Brand</span>}
          <button
            type="button"
            aria-label={`Delete template ${t.title}`}
            title="Delete template"
            onClick={remove}
            className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded bg-white/90 text-neutral-700 opacity-0 shadow hover:bg-white focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100"
            style={{ top: 24 }}
          >
            <Trash2 size={13} />
          </button>
        </>
      }
    />
  );
}

// ---------------------------------------------------------------- carousels and grids

function Carousel({ title, count, onSeeAll, children }: { title: string; count: number; onSeeAll?: () => void; children: React.ReactNode }) {
  const track = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: false });
  const sync = () => {
    const el = track.current;
    if (el) setEdge({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
  };
  useEffect(sync, [count]);
  const go = (dir: 1 | -1) => track.current?.scrollBy({ left: dir * (track.current.clientWidth - 40), behavior: "smooth" });
  return (
    <section aria-label={title} data-template-shelf={title}>
      <div className="mb-1.5 flex h-8 items-center gap-1">
        <h3 className="min-w-0 flex-1 truncate text-sm font-semibold text-neutral-900">
          {title} <span className="font-normal text-neutral-500">· {count}</span>
        </h3>
        <button type="button" aria-label={`Previous ${title}`} disabled={edge.start} onClick={() => go(-1)} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-neutral-100 disabled:opacity-30">
          <ChevronLeft size={16} />
        </button>
        <button type="button" aria-label={`Next ${title}`} disabled={edge.end} onClick={() => go(1)} className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-neutral-100 disabled:opacity-30">
          <ChevronRight size={16} />
        </button>
        {onSeeAll && (
          <button type="button" aria-label={`See all ${title}`} onClick={onSeeAll} className="h-7 rounded-md px-2 text-xs font-medium text-violet-700 hover:bg-violet-50">
            See all
          </button>
        )}
      </div>
      <div ref={track} onScroll={sync} data-carousel-track className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" style={{ height: THUMB_H + 24 }}>
        {children}
      </div>
    </section>
  );
}

/** Two-column grid rendered in chunks; unrendered cells keep their size (CLS 0). */
function TemplateGrid({ count, label, render }: { count: number; label: string; render: (i: number) => React.ReactNode }) {
  const { shown, sentinel } = useIncremental(count, 12);
  return (
    <div role="list" aria-label={label} data-template-grid={count} className="grid grid-cols-2 gap-x-2 gap-y-3">
      {Array.from({ length: count }, (_, i) =>
        i < shown ? (
          <div role="listitem" key={i}>
            {render(i)}
          </div>
        ) : (
          <div key={i} ref={i === shown ? sentinel : undefined} aria-hidden data-pending className="rounded-md bg-neutral-50" style={{ height: THUMB_H + 20 }} />
        ),
      )}
    </div>
  );
}

export const CHUNK = 24;

/**
 * Batch 15 ChunkedCatalogGrid: the first 24 cards, then "Load more (N remaining)".
 * Every cell has a fixed height and the button sits below the grid, so adding
 * a chunk only grows the list downwards (nothing above it moves).
 */
function ChunkedCatalogGrid({ count, label, render }: { count: number; label: string; render: (i: number) => React.ReactNode }) {
  const [shown, setShown] = useState(Math.min(CHUNK, count));
  const n = Math.min(shown, count);
  return (
    <div className="space-y-3">
      <div role="list" aria-label={label} data-template-grid={count} data-template-shown={n} className="grid grid-cols-2 gap-x-2 gap-y-3">
        {Array.from({ length: n }, (_, i) => (
          <div role="listitem" key={i} style={{ height: THUMB_H + 20 }}>
            {render(i)}
          </div>
        ))}
      </div>
      {count > n && (
        <button type="button" onClick={() => setShown((s) => s + CHUNK)} className="h-9 w-full rounded-lg border border-neutral-300 text-sm font-medium hover:bg-neutral-50" data-load-more>
          Load more ({count - n} remaining)
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- views

function Swatches({ colors }: { colors: readonly string[] }) {
  return (
    <span className="flex items-center gap-1" aria-label="Colour palette">
      {colors.map((c, i) => (
        <span key={i} className="h-4 w-4 rounded-full border border-black/10" style={{ background: c }} title={c} />
      ))}
    </span>
  );
}

function usePages(t: GalleryItem): { pages: Page[] | null; error: string | null } {
  const [pages, setPages] = useState<Page[] | null>(() => (t.builtin ? previewPages(t.builtin) : t.studio ? studioPagesNow(t.studio.id) ?? null : null));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    const load = t.builtin ? Promise.resolve(previewPages(t.builtin)) : t.studio ? loadStudioPages(t.studio) : t.catalog ? loadTemplatePack(t.catalog) : Promise.reject(new Error("Couldn't load this template."));
    load
      .then((p) => {
        void loadDocumentFonts(p);
        if (alive) setPages(p);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Couldn't load this template."));
    return () => {
      alive = false;
    };
  }, [t]);
  return { pages, error };
}

function TemplateDetail({ t, onBack, starred }: { t: GalleryItem; onBack: () => void; starred: boolean }) {
  const { pages, error } = usePages(t);
  const [busy, setBusy] = useState(false);
  const kit = useBrand((s) => s.kits.find((k) => k.id === s.activeKitId) ?? s.kits[0]);
  const brandable = !!t.studio && canApplyBrandStyle(kit);
  const [brand, setBrand] = useState(false);
  const run = async (which: ApplyWhich) => {
    setBusy(true);
    try {
      await applyGalleryItem(t, which, brand && brandable ? kit : null);
    } finally {
      setBusy(false);
    }
  };
  const n = pages?.length ?? t.pageCount;
  const thumbW = boxW(t.width, t.height, 148, 104);
  return (
    <div className="space-y-3" data-template-detail={t.id}>
      <div className="flex h-8 items-center justify-between">
        <button type="button" aria-label="Go back" onClick={onBack} className="-ml-1 flex h-8 items-center gap-1 rounded-md px-1 text-sm font-medium text-neutral-700 hover:bg-neutral-100">
          <ArrowLeft size={18} />
          Templates
        </button>
        <button
          type="button"
          aria-label={`${starred ? "Unstar" : "Star"} template ${t.title}`}
          aria-pressed={starred}
          onClick={() => toggleTemplateStar(t.id)}
          className={cx("flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100", starred ? "text-amber-500" : "text-neutral-500")}
        >
          <Star size={16} fill={starred ? "currentColor" : "none"} />
        </button>
      </div>
      <div className="space-y-1.5">
        <h3 className="text-lg font-semibold leading-snug">{t.title}</h3>
        <p className="text-xs text-neutral-500">
          {t.category} · {t.width} × {t.height} px · {n} page{n > 1 ? "s" : ""}
          {t.catalog?.source && <> · from Figma “{t.catalog.source.name}”</>}
        </p>
        <div className="flex h-5 items-center gap-2">
          {n > 1 && <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-semibold text-violet-800">{n} pages</span>}
          {t.studio && <Swatches colors={t.studio.palette} />}
        </div>
      </div>
      {brandable && (
        <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-neutral-200 px-2.5 text-sm">
          <input type="checkbox" checked={brand} onChange={(e) => setBrand(e.target.checked)} className="h-4 w-4 accent-violet-600" />
          <span className="min-w-0 flex-1 truncate">Apply Brand Kit style</span>
          <Swatches colors={kit.colors.slice(0, 4).map((c) => c.hex)} />
        </label>
      )}
      {n > 1 ? (
        <div className="flex gap-2">
          <button type="button" disabled={busy || !pages} onClick={() => void run("all-replace")} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
            Apply all {n} pages
          </button>
          <button type="button" disabled={busy || !pages} onClick={() => void run("all-append")} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60">
            Add as new pages
          </button>
        </div>
      ) : (
        <div className="flex gap-2">
          <button type="button" disabled={busy || !pages} onClick={() => void run({ page: 0 })} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
            Use this template
          </button>
          <button type="button" disabled={busy || !pages} onClick={() => void run("all-append")} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60">
            Add as new page
          </button>
        </div>
      )}
      <p className="text-xs text-neutral-500">Click a page to add it after the current page (it fills the current page when that page is empty). Shift+click replaces the current page.</p>
      {error && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{error}</p>}
      <div className="grid grid-cols-2 gap-2" aria-busy={!pages}>
        {Array.from({ length: n }, (_, i) => {
          const p = pages?.[i];
          return (
            <button
              key={p?.id ?? i}
              type="button"
              disabled={busy || !p}
              aria-label={`Apply page ${i + 1} of ${t.title}`}
              title={p?.title || `Page ${i + 1}`}
              onClick={(e) => void run({ page: i, replace: e.shiftKey })}
              className="overflow-hidden rounded-md border border-neutral-200 text-left hover:ring-2 hover:ring-violet-500"
            >
              <span className="flex h-[104px] items-center justify-center overflow-hidden bg-neutral-50">{p && <ScaledPage page={p} width={t.width} height={t.height} boxWidth={thumbW} />}</span>
              <span className="block truncate px-2 py-1 text-[11px] text-neutral-600">
                Page {i + 1} · {p?.title || "Page"}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SeeAll({ title, onBack, children }: { title: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="space-y-3" data-template-see-all={title}>
      <div className="sticky top-0 z-[1] -mx-4 flex h-11 items-center gap-1 bg-white px-4">
        <button type="button" aria-label="Back to Templates" title="Back to Templates" onClick={onBack} className="-ml-1 flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
          <ArrowLeft size={18} />
        </button>
        <h3 className="truncate text-sm font-semibold text-neutral-900">{title}</h3>
      </div>
      {children}
    </div>
  );
}

function SavedView({ q }: { q: string }) {
  const items = useSavedTemplates((s) => s.items);
  const loading = useSavedTemplates((s) => s.loading);
  const error = useSavedTemplates((s) => s.error);
  const signedIn = useDrive((s) => s.status === "signedIn");
  const shown = useMemo(() => searchSavedTemplates(items, q), [items, q]);
  return (
    <section aria-label="Brand and saved templates" className="space-y-3">
      <div className="flex h-9 items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-xs text-neutral-500">{signedIn ? "Synced to Google Drive › .easel › templates" : "Saved in this browser · sign in to sync to Drive"}</p>
        <button type="button" onClick={() => openSaveTemplateDialog()} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-neutral-300 px-2.5 text-xs font-medium hover:bg-neutral-50">
          <BookmarkPlus size={14} /> Save current design
        </button>
      </div>
      {error && <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">{error}</p>}
      {shown.length ? (
        <TemplateGrid key={`${q}|${shown.length}`} count={shown.length} label="Saved templates" render={(i) => <SavedCard t={shown[i]} wide />} />
      ) : (
        <p className="rounded-xl border border-dashed border-neutral-300 p-4 text-sm text-neutral-600">{loading ? "Loading templates…" : q.trim() ? `No saved templates match “${q.trim()}”.` : "No saved templates yet. Use File › Save as template to keep a design as a reusable template."}</p>
      )}
    </section>
  );
}

function Chips<T extends string>({ label, items, value, onChange, small }: { label: string; items: readonly T[]; value: T; onChange: (v: T) => void; small?: boolean }) {
  return (
    <div role="group" aria-label={label} className="-mx-1 flex h-9 items-center gap-1.5 overflow-x-auto px-1 [scrollbar-width:none]">
      {items.map((c) => (
        <button
          key={c}
          type="button"
          aria-pressed={value === c}
          onClick={() => onChange(c)}
          className={cx(
            "shrink-0 rounded-full border font-medium",
            small ? "h-7 px-2.5 text-[11px]" : "h-8 px-3 text-xs",
            value === c ? "border-violet-600 bg-violet-600 text-white" : "border-neutral-300 text-neutral-700 hover:bg-neutral-100",
          )}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

export const TEMPLATE_PANEL_CHIPS = ["All", ...STUDIO_CATEGORIES, "Brand / Saved", "Starred"] as const;
type PanelChip = (typeof TEMPLATE_PANEL_CHIPS)[number];

export function TemplatesPanel() {
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<PanelChip>("All");
  const [format, setFormat] = useState<TemplateFormat>("All sizes");
  const [seeAll, setSeeAll] = useState<StudioCategory | "saved" | "starred" | null>(null);
  const [open, setOpen] = useState<GalleryItem | null>(null);
  const imported = useStore(subscribeTemplateCatalog, templateCatalogVersion, importedTemplates);
  const studio = useStore(subscribeStudioIndex, studioIndexVersion, studioIndex);
  const stars = useStore(subscribeTemplateStars, templateStarsVersion, () => new Set(starredTemplates()));
  const saved = useSavedTemplates((s) => s.items);
  const signedIn = useDrive((s) => s.status === "signedIn");

  // Lazy: the studio index, the imported index and the saved list load only once Templates opens.
  useEffect(() => {
    void loadStudioIndex().catch(() => showToast("Couldn't load the template library. Check your connection."));
    void loadTemplateManifest();
  }, []);
  useEffect(() => {
    void loadSavedTemplates();
  }, [signedIn]);

  const all = useMemo(() => galleryItems(studio, imported), [studio, imported]);
  const builtinShown = useMemo(() => all.filter((t) => t.builtin).map((t) => t.builtin!), [all]);
  useTemplateFonts(builtinShown);

  const card = (t: GalleryItem, wide?: boolean) => <GalleryCard key={t.id} t={t} onOpen={setOpen} wide={wide} starred={stars.has(t.id)} />;

  if (open) return <TemplateDetail t={open} onBack={() => setOpen(null)} starred={stars.has(open.id)} />;
  if (seeAll === "saved") {
    return (
      <SeeAll title="Brand / Saved" onBack={() => setSeeAll(null)}>
        <SavedView q="" />
      </SeeAll>
    );
  }
  if (seeAll) {
    const list = filterGallery(all, "", seeAll === "starred" ? "Starred" : seeAll, "All sizes", stars);
    const title = seeAll === "starred" ? "Starred" : seeAll;
    return (
      <SeeAll title={title} onBack={() => setSeeAll(null)}>
        <ChunkedCatalogGrid key={title} count={list.length} label={`${title} templates`} render={(i) => card(list[i], true)} />
      </SeeAll>
    );
  }

  const browsing = chip === "All" && !q.trim() && format === "All sizes";
  const results = chip === "Brand / Saved" || browsing ? [] : filterGallery(all, q, chip, format, stars);
  const savedHits = chip === "All" && q.trim() ? searchSavedTemplates(saved, q) : [];
  const starredList = browsing ? all.filter((t) => stars.has(t.id)) : [];

  return (
    <div className="space-y-2">
      <SearchBox label="Search templates" value={q} onChange={setQ} />
      <Chips label="Template categories" items={TEMPLATE_PANEL_CHIPS} value={chip} onChange={setChip} />
      {chip !== "Brand / Saved" && <Chips label="Template formats" items={TEMPLATE_FORMATS} value={format} onChange={setFormat} small />}
      {chip === "Brand / Saved" ? (
        <SavedView q={q} />
      ) : browsing ? (
        <div className="space-y-4 pt-1">
          {saved.length > 0 && (
            <Carousel title="Brand / Saved" count={saved.length} onSeeAll={() => setSeeAll("saved")}>
              {saved.map((t) => (
                <SavedCard key={t.id} t={t} />
              ))}
            </Carousel>
          )}
          {starredList.length > 0 && (
            <Carousel title="Starred" count={starredList.length} onSeeAll={() => setSeeAll("starred")}>
              {starredList.map((t) => card(t))}
            </Carousel>
          )}
          {!studio && (
            <p className="h-5 text-xs text-neutral-500" aria-live="polite">
              Loading the template library…
            </p>
          )}
          {STUDIO_CATEGORIES.map((s) => {
            const list = all.filter((t) => t.category === s);
            if (!list.length) return null;
            return (
              <Carousel key={s} title={s} count={list.length} onSeeAll={() => setSeeAll(s)}>
                {list.map((t) => card(t))}
              </Carousel>
            );
          })}
        </div>
      ) : results.length || savedHits.length ? (
        <div className="space-y-4 pt-1">
          {savedHits.length > 0 && <TemplateGrid key={`s|${q}|${savedHits.length}`} count={savedHits.length} label="Saved template results" render={(i) => <SavedCard t={savedHits[i]} wide />} />}
          {results.length > 0 && (
            <>
              <p className="h-4 text-xs text-neutral-500" data-template-count={results.length}>
                {results.length} template{results.length > 1 ? "s" : ""}
              </p>
              <ChunkedCatalogGrid key={`${chip}|${format}|${q}|${results.length}`} count={results.length} label="Template results" render={(i) => card(results[i], true)} />
            </>
          )}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">{chip === "Starred" && !q.trim() ? "No starred templates yet. Star a template to keep it here." : `No templates match${q.trim() ? ` “${q.trim()}”` : ""}${format !== "All sizes" ? ` in ${format}` : ""}.`}</p>
      )}
    </div>
  );
}
