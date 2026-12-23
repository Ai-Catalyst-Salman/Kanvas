"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, BookmarkPlus, ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { getActivePage, useEditor } from "@/store/editor";
import type { Page } from "@/lib/schema";
import { loadDocumentFonts } from "@/lib/fonts";
import { materializePages, materializeTemplate, type Template } from "@/lib/templates";
import {
  TEMPLATE_CHIPS,
  TEMPLATE_SHELVES,
  builtinEntries,
  importedTemplates,
  loadTemplateManifest,
  loadTemplatePack,
  searchCatalogTemplates,
  subscribeTemplateCatalog,
  templateCatalogVersion,
  type CatalogTemplate,
  type TemplateChip,
  type TemplateShelf,
} from "@/lib/templateCatalog";
import { searchSavedTemplates, templatePages, type SavedTemplateEntry } from "@/lib/savedTemplates";
import { deleteSavedTemplate, loadSavedTemplates, openSaveTemplateDialog, useSavedTemplates } from "@/store/savedTemplates";
import { useDrive } from "@/store/drive";
import { showToast } from "@/store/app";
import { ScaledPage } from "../PageView";
import { SearchBox, cx } from "../ui";
import { useIncremental } from "./elements/CatalogGrid";

/**
 * Templates drawer. Batch 3: search, categories, per-template page view,
 * every apply one undo step, fonts loaded before pages land.
 *
 * Batch 7T (Canva-Pro parity): one catalogue over the 10 built-ins, the
 * imported Figma packs (index + packs fetched only once this panel opens)
 * and Brand / Saved templates. Home shows a carousel per category
 * (Previous / Next, "See all" drill-down with a sticky "Back to Templates"
 * header); cards keep a fixed size (thumbnail, title, size / page badge,
 * a hover "Use template"), so nothing shifts as previews load (CLS 0).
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

function useImportedTemplates(): CatalogTemplate[] | null {
  const v = useSyncExternalStore(subscribeTemplateCatalog, templateCatalogVersion, templateCatalogVersion);
  return useMemo(() => {
    void v;
    return importedTemplates();
  }, [v]);
}

const sizeBadge = (w: number, h: number, pages: number) => (pages > 1 ? `${pages} pages` : `${Math.round(w)} × ${Math.round(h)}`);

// ---------------------------------------------------------------- cards

const THUMB_H = 118;

function Thumb({ t }: { t: CatalogTemplate }) {
  if (t.builtin) {
    const first = previewPages(t.builtin)[0];
    return <ScaledPage page={first} width={t.width} height={t.height} boxWidth={Math.min(150, (THUMB_H * t.width) / t.height)} />;
  }
  if (t.thumbUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- static same-origin preview in a fixed box
    return <img src={t.thumbUrl} alt="" loading="lazy" decoding="async" draggable={false} className="h-full w-full object-contain" />;
  }
  return <span className="text-xs text-neutral-400">{t.title}</span>;
}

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

function CatalogCard({ t, onOpen, wide }: { t: CatalogTemplate; onOpen: (t: CatalogTemplate) => void; wide?: boolean }) {
  const use = () => {
    if (t.pageCount > 1) return onOpen(t); // decks: choose all pages or one page
    void applyCatalogTemplate(t, { page: 0 });
  };
  return <Card title={t.title} badge={sizeBadge(t.width, t.height, t.pageCount)} thumb={<Thumb t={t} />} onOpen={() => onOpen(t)} onUse={use} wide={wide} />;
}

async function applyCatalogTemplate(t: CatalogTemplate, which: ApplyWhich) {
  try {
    if (t.builtin) await applyTemplate(t.builtin, which);
    else await applyPagesFrom({ pages: await loadTemplatePack(t), width: t.width, height: t.height }, which);
  } catch (e) {
    showToast(e instanceof Error ? e.message : "Couldn't apply this template.");
  }
}

function SavedThumb({ t }: { t: SavedTemplateEntry }) {
  if (t.thumb) {
    // eslint-disable-next-line @next/next/no-img-element -- data URL preview in a fixed box
    return <img src={t.thumb} alt="" draggable={false} className="h-full w-full object-contain" />;
  }
  const { width, height } = t.doc.size;
  return <ScaledPage page={t.doc.pages[0]} width={width} height={height} boxWidth={Math.min(150, (THUMB_H * width) / height)} />;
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

// ---------------------------------------------------------------- views

function TemplateDetail({ t, onBack }: { t: CatalogTemplate; onBack: () => void }) {
  const [pages, setPages] = useState<Page[] | null>(t.builtin ? previewPages(t.builtin) : null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (t.builtin) {
      void loadDocumentFonts(previewPages(t.builtin));
      return;
    }
    let alive = true;
    loadTemplatePack(t)
      .then((p) => {
        void loadDocumentFonts(p);
        if (alive) setPages(p);
      })
      .catch((e) => alive && setError(e instanceof Error ? e.message : "Couldn't load this template."));
    return () => {
      alive = false;
    };
  }, [t]);
  const run = async (which: ApplyWhich) => {
    setBusy(true);
    try {
      await applyCatalogTemplate(t, which);
    } finally {
      setBusy(false);
    }
  };
  const n = pages?.length ?? t.pageCount;
  return (
    <div className="space-y-3">
      <button type="button" aria-label="Go back" onClick={onBack} className="-ml-1 flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
        <ArrowLeft size={18} />
      </button>
      <div>
        <h3 className="text-lg font-semibold leading-snug">{t.title}</h3>
        <p className="text-xs text-neutral-500">
          {t.shelf} · {t.width} × {t.height} px · {n} page{n > 1 ? "s" : ""}
          {t.source && <> · from Figma “{t.source.name}”</>}
        </p>
      </div>
      {n > 1 ? (
        <div className="flex gap-2">
          <button type="button" disabled={busy || !pages} onClick={() => void run("all-replace")} className="flex-1 rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
            Apply all {n} pages
          </button>
          <button type="button" disabled={busy || !pages} onClick={() => void run("all-append")} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm font-medium hover:bg-neutral-50 disabled:opacity-60">
            Add all
          </button>
        </div>
      ) : (
        <button type="button" disabled={busy || !pages} onClick={() => void run({ page: 0 })} className="w-full rounded-lg bg-violet-600 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
          Use this template
        </button>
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
              <span className="flex h-[104px] items-center justify-center overflow-hidden bg-neutral-50">{p && <ScaledPage page={p} width={t.width} height={t.height} boxWidth={Math.min(148, (104 * t.width) / t.height)} />}</span>
              <span className="block truncate px-2 py-1 text-[11px] text-neutral-600">
                {i + 1}. {p?.title || "Page"}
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

export function TemplatesPanel() {
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<TemplateChip>("All");
  const [seeAll, setSeeAll] = useState<TemplateShelf | "saved" | null>(null);
  const [open, setOpen] = useState<CatalogTemplate | null>(null);
  const imported = useImportedTemplates();
  const saved = useSavedTemplates((s) => s.items);
  const signedIn = useDrive((s) => s.status === "signedIn");

  // Lazy: the imported index and the saved list load only once Templates opens.
  useEffect(() => {
    void loadTemplateManifest();
  }, []);
  useEffect(() => {
    void loadSavedTemplates();
  }, [signedIn]);

  const all = useMemo(() => [...builtinEntries((t) => previewPages(t).length), ...(imported ?? [])], [imported]);
  const builtinShown = useMemo(() => all.filter((t) => t.builtin).map((t) => t.builtin!), [all]);
  useTemplateFonts(builtinShown);

  if (open) return <TemplateDetail t={open} onBack={() => setOpen(null)} />;
  if (seeAll === "saved") {
    return (
      <SeeAll title="Brand / Saved" onBack={() => setSeeAll(null)}>
        <SavedView q="" />
      </SeeAll>
    );
  }
  if (seeAll) {
    const list = searchCatalogTemplates(all, "", seeAll);
    return (
      <SeeAll title={seeAll} onBack={() => setSeeAll(null)}>
        <TemplateGrid key={seeAll} count={list.length} label={`${seeAll} templates`} render={(i) => <CatalogCard t={list[i]} onOpen={setOpen} wide />} />
      </SeeAll>
    );
  }

  const shelf = chip === "All" || chip === "Brand / Saved" ? "All" : chip;
  const results = chip === "Brand / Saved" ? [] : searchCatalogTemplates(all, q, shelf);
  const browsing = chip === "All" && !q.trim();
  const savedHits = chip === "All" && q.trim() ? searchSavedTemplates(saved, q) : [];

  return (
    <div className="space-y-3">
      <SearchBox label="Search templates" value={q} onChange={setQ} />
      <div role="group" aria-label="Template categories" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
        {TEMPLATE_CHIPS.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={chip === c}
            onClick={() => setChip(c)}
            className={cx("shrink-0 rounded-full border px-3 py-1.5 text-xs font-medium", chip === c ? "border-violet-600 bg-violet-600 text-white" : "border-neutral-300 text-neutral-700 hover:bg-neutral-100")}
          >
            {c}
          </button>
        ))}
      </div>
      {chip === "Brand / Saved" ? (
        <SavedView q={q} />
      ) : browsing ? (
        <div className="space-y-4">
          {saved.length > 0 && (
            <Carousel title="Brand / Saved" count={saved.length} onSeeAll={() => setSeeAll("saved")}>
              {saved.map((t) => (
                <SavedCard key={t.id} t={t} />
              ))}
            </Carousel>
          )}
          {TEMPLATE_SHELVES.map((s) => {
            const list = all.filter((t) => t.shelf === s);
            if (!list.length) return null;
            return (
              <Carousel key={s} title={s} count={list.length} onSeeAll={() => setSeeAll(s)}>
                {list.map((t) => (
                  <CatalogCard key={t.id} t={t} onOpen={setOpen} />
                ))}
              </Carousel>
            );
          })}
        </div>
      ) : results.length || savedHits.length ? (
        <div className="space-y-4">
          {savedHits.length > 0 && <TemplateGrid key={`s|${q}|${savedHits.length}`} count={savedHits.length} label="Saved template results" render={(i) => <SavedCard t={savedHits[i]} wide />} />}
          {results.length > 0 && <TemplateGrid key={`${chip}|${q}|${results.length}`} count={results.length} label="Template results" render={(i) => <CatalogCard t={results[i]} onOpen={setOpen} wide />} />}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">No templates match “{q}”.</p>
      )}
    </div>
  );
}
