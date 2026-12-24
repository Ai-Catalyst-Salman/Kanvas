"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronLeft, ChevronRight, ImageOff, Loader2, RotateCw } from "lucide-react";
import { useEditor } from "@/store/editor";
import { sanitizeSvg } from "@/lib/sanitize";
import { svgPalette } from "@/lib/svgPalette";
import { fetchIconMarkup, isAbortError, supersededReason, type StockIcon, type StockStatus } from "@/lib/stock";
import {
  GRAPHIC_SHELVES,
  ICON_SHELVES,
  PHOTO_SHELVES,
  PIXABAY_HOME,
  clearPixabayCooldown,
  hitCredit,
  hitTitle,
  pixabayConfigured,
  probePixabay,
  proxied,
  resolvePixabayHit,
  searchPixabay,
  type IconShelf,
  type PixabayHit,
  type PixabayParams,
  type PixabayResult,
  type PixabayShelf,
} from "@/lib/pixabay";
import { DND_MIME, type InsertPayload } from "../../Stage";
import { SectionTitle, cx } from "../../ui";
import { SeeAll } from "../GraphicsLibrary";
import { insertAtCenter, placeMedia } from "../insert";
import { useNearViewport } from "./GraphicsBrowser";

/**
 * Batch 6P: studio-grade shelves for Elements › Graphics and › Photos.
 * Pixabay transparent illustrations / vectors and photos (through our server
 * route: no key in the browser, 24 h cached, SafeSearch), plus curated
 * Iconify 3D and full-colour designer sets. Every row has a fixed height
 * (skeleton → tiles → status in the same box) so loading never shifts layout.
 * Inserts are embedded (proxy → data URL) and are one undo step.
 */

const PAGE = 4;
const ROW = "h-[76px]";

/** Whether the server has a Pixabay key (null until the local probe answers). */
export function usePixabayConfigured(): boolean | null {
  const [v, setV] = useState<boolean | null>(() => pixabayConfigured());
  useEffect(() => {
    if (v !== null) return;
    let live = true;
    void probePixabay().then((c) => live && setV(c));
    return () => {
      live = false;
    };
  }, [v]);
  return v;
}

/** Cancellable Pixabay search for a component (null params = idle). */
function usePixabay(params: PixabayParams | null): { res: PixabayResult | null; retry: () => void; retrying: boolean } {
  const key = params ? JSON.stringify(params) : "";
  const [state, setState] = useState<{ key: string; attempt: number; res: PixabayResult } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    const ctrl = new AbortController();
    searchPixabay(JSON.parse(key) as PixabayParams, ctrl.signal).then(
      (res) => !ctrl.signal.aborted && setState({ key, attempt, res }),
      (e: unknown) => {
        if (!isAbortError(e) && !ctrl.signal.aborted) console.warn("Pixabay request failed", e);
      },
    );
    return () => ctrl.abort(supersededReason());
  }, [key, attempt]);
  const fresh = state?.key === key ? state : null;
  return {
    res: fresh?.res ?? null,
    retrying: fresh !== null && fresh.attempt !== attempt,
    retry: () => {
      clearPixabayCooldown();
      setAttempt((n) => n + 1);
    },
  };
}

export function PoweredByPixabay({ className }: { className?: string }) {
  return (
    <p className={cx("text-[11px] text-neutral-500", className)} data-pixabay-credit="">
      <a href={PIXABAY_HOME} target="_blank" rel="noopener noreferrer" className="underline hover:text-neutral-800">
        Powered by Pixabay
      </a>
    </p>
  );
}

const statusText = (s: StockStatus) => (s === "offline" ? "Offline" : s === "rate-limited" ? "Pixabay is busy" : "Preview unavailable");

/** Smaller Pixabay rendition for tiles ("_640" → "_340"), always through the same-origin proxy. */
const tileUrl = (h: PixabayHit) => proxied(h.webformatURL.replace(/_640(\.\w+)$/, "_340$1"));

/** Synchronous snapshot of a loaded tile (same-origin, so never tainted) for drag & drop. */
function snapshot(img: HTMLImageElement | null, alpha: boolean): { src: string; width: number; height: number } | null {
  if (!img?.complete || !img.naturalWidth) return null;
  try {
    const c = document.createElement("canvas");
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext("2d")!;
    if (!alpha) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, c.width, c.height);
    }
    ctx.drawImage(img, 0, 0);
    return { src: alpha ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.88), width: c.width, height: c.height };
  } catch {
    return null;
  }
}

function PixabayTile({ hit, kind, onError, fill }: { hit: PixabayHit; kind: "graphic" | "photo"; onError: (m: string) => void; fill?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);
  const alpha = kind === "graphic";
  const label = hitTitle(hit);
  const credit = hitCredit(hit);
  const use = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await resolvePixabayHit(hit, { alpha });
      const payload: InsertPayload = { kind: "image", ...r, name: label, credit };
      if (kind === "photo") {
        placeMedia({ ...r, name: label, credit });
        useEditor.getState().pushRecent({ key: `pixabay:${hit.id}`, label, payload });
      } else void insertAtCenter(payload, { key: `pixabay:${hit.id}`, label });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      data-pixabay={hit.id}
      title={`${label} by ${hit.user || "Pixabay"}: click to add or drag onto the page`}
      aria-label={`Add ${kind === "photo" ? "photo" : "graphic"} ${label} from Pixabay`}
      aria-busy={busy}
      draggable
      onDragStart={(e) => {
        const snap = snapshot(img.current, alpha);
        if (!snap) return e.preventDefault();
        // Batch 8: the snapshot is only the fallback; the drop places the full-resolution image.
        e.dataTransfer.setData(DND_MIME, JSON.stringify({ kind: "image", ...snap, name: label, credit, hiRes: [hit.largeImageURL, hit.webformatURL].filter(Boolean), alpha } satisfies InsertPayload));
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => void use()}
      className={cx("relative block w-full overflow-hidden rounded-lg hover:ring-2 hover:ring-violet-500", alpha ? "bg-[repeating-conic-gradient(#f5f5f5_0_25%,#fff_0_50%)] bg-[length:12px_12px]" : "bg-neutral-100", fill ? "h-full" : "aspect-square")}
    >
      {failed ? (
        <span className="absolute inset-0 flex flex-col items-center justify-center gap-0.5 text-center text-[10px] leading-tight text-neutral-500" data-tile-failed="">
          <ImageOff size={14} aria-hidden />
          Preview unavailable
        </span>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img ref={img} src={tileUrl(hit)} alt={label} loading="lazy" decoding="async" draggable={false} onError={() => setFailed(true)} className={cx("h-full w-full", alpha ? "object-contain p-1" : "object-cover")} />
      )}
      {busy && (
        <span className="absolute inset-0 flex items-center justify-center bg-white/60">
          <Loader2 size={18} className="animate-spin text-violet-700" />
        </span>
      )}
    </button>
  );
}

function RowStatus({ status, onRetry, retrying }: { status: StockStatus; onRetry: () => void; retrying: boolean }) {
  return (
    <div role="status" className={cx(ROW, "flex items-center justify-center gap-2 rounded-lg border border-dashed border-neutral-300 text-xs text-neutral-500")}>
      <ImageOff size={14} aria-hidden /> {statusText(status)}
      <button type="button" onClick={onRetry} disabled={retrying} aria-label="Retry Pixabay" className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-white px-1.5 py-0.5 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50">
        <RotateCw size={11} className={retrying ? "animate-spin" : undefined} /> Retry
      </button>
    </div>
  );
}

function Carousel<T>({ label, items, render, keyOf, id, kind, onSeeAll, status }: { label: string; items: T[] | null; render: (t: T) => React.ReactNode; keyOf: (t: T) => string | number; id: string; kind: string; onSeeAll?: () => void; status?: React.ReactNode }) {
  const [page, setPage] = useState(0);
  const list = items ?? [];
  const pages = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, pages - 1);
  const shown = list.slice(at * PAGE, at * PAGE + PAGE);
  const arrow = "absolute top-1/2 z-[1] flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-white text-neutral-800 shadow-md ring-1 ring-black/10 hover:bg-neutral-50";
  return (
    <section aria-label={label} data-studio-shelf={id} data-shelf-kind={kind} data-page={at} data-pages={pages}>
      <SectionTitle action={onSeeAll ? <SeeAll onClick={onSeeAll} label={`See all ${label}`} /> : undefined}>
        <span className="block max-w-[220px] truncate">{label}</span>
      </SectionTitle>
      <div className="relative">
        {status ?? (
          <div className={cx("grid grid-cols-4 gap-2", ROW)} role="list" aria-label={`${label} page ${at + 1} of ${pages}`}>
            {items === null
              ? Array.from({ length: PAGE }, (_, n) => <div key={n} aria-hidden className={cx(ROW, "animate-pulse rounded-lg bg-neutral-100 motion-reduce:animate-none")} />)
              : shown.length
                ? shown.map((t) => (
                    <div role="listitem" key={keyOf(t)} className={cx(ROW, "overflow-hidden")}>
                      {render(t)}
                    </div>
                  ))
                : <p className={cx("col-span-4 flex items-center justify-center text-xs text-neutral-500", ROW)}>Nothing here yet.</p>}
          </div>
        )}
        {!status && at > 0 && (
          <button type="button" aria-label={`Previous page of ${label}`} title="Previous page" onClick={() => setPage(Math.max(0, at - 1))} className={cx(arrow, "-left-2")}>
            <ChevronLeft size={16} aria-hidden />
          </button>
        )}
        {!status && at < pages - 1 && (
          <button type="button" aria-label={`Next page of ${label}`} title="Next page" onClick={() => setPage(Math.min(pages - 1, at + 1))} className={cx(arrow, "-right-2")}>
            <ChevronRight size={16} aria-hidden />
          </button>
        )}
      </div>
    </section>
  );
}

function PixabayShelfRow({ shelf, kind, extra, onSeeAll, onError }: { shelf: PixabayShelf; kind: "graphic" | "photo"; extra?: PixabayParams; onSeeAll: () => void; onError: (m: string) => void }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const { res, retry, retrying } = usePixabay(near ? { ...shelf.params, ...extra, per_page: 24 } : null);
  const bad = res && res.status !== "ok" ? <RowStatus status={res.status} onRetry={retry} retrying={retrying} /> : undefined;
  return (
    <div ref={ref}>
      <Carousel
        id={shelf.id}
        kind={`pixabay-${kind}`}
        label={shelf.label}
        items={res ? res.hits : null}
        keyOf={(h) => h.id}
        render={(h) => <PixabayTile hit={h} kind={kind} onError={onError} fill />}
        onSeeAll={onSeeAll}
        status={bad}
      />
    </div>
  );
}

/** "See all" / search results: a 24-at-a-time Pixabay grid with Load more. */
export function PixabayGrid({ params, kind, label, fallback }: { params: PixabayParams; kind: "graphic" | "photo"; label: string; fallback?: React.ReactNode }) {
  const [pages, setPages] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const base = JSON.stringify(params);
  // A new query starts again at page 1.
  const [seen, setSeen] = useState(base);
  if (seen !== base) {
    setSeen(base);
    setPages(1);
  }
  return (
    <section aria-label={label} data-pixabay-grid={kind} className="space-y-2">
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {Array.from({ length: pages }, (_, i) => (
        <PixabayPage key={`${base}|${i}`} params={{ ...params, page: i + 1, per_page: 24 }} kind={kind} label={label} last={i === pages - 1} onMore={() => setPages((n) => Math.min(25, n + 1))} onError={setError} fallback={i === 0 ? fallback : undefined} />
      ))}
      <PoweredByPixabay />
    </section>
  );
}

function PixabayPage({ params, kind, label, last, onMore, onError, fallback }: { params: PixabayParams; kind: "graphic" | "photo"; label: string; last: boolean; onMore: () => void; onError: (m: string) => void; fallback?: React.ReactNode }) {
  const { res, retry, retrying } = usePixabay(params);
  const cols = kind === "photo" ? "grid-cols-2" : "grid-cols-3";
  if (!res)
    return (
      <div aria-hidden className={cx("grid gap-2", cols)}>
        {Array.from({ length: 6 }, (_, n) => (
          <div key={n} className="aspect-square animate-pulse rounded-lg bg-neutral-100 motion-reduce:animate-none" />
        ))}
      </div>
    );
  if (res.status !== "ok")
    return (
      <>
        <RowStatus status={res.status} onRetry={retry} retrying={retrying} />
        {fallback}
      </>
    );
  if (!res.hits.length && (params.page ?? 1) === 1) return <p className="text-sm text-neutral-500" data-empty-results>No Pixabay results for this search.</p>;
  return (
    <>
      <div className={cx("grid gap-2", cols)} role="list" aria-label={`${label} results page ${params.page ?? 1}`}>
        {res.hits.map((h) => (
          <div role="listitem" key={h.id}>
            <PixabayTile hit={h} kind={kind} onError={onError} />
          </div>
        ))}
      </div>
      {last && res.hasMore && (
        <button type="button" onClick={onMore} className="w-full rounded-lg border border-neutral-300 py-2 text-sm hover:bg-neutral-50">
          Load more
        </button>
      )}
    </>
  );
}

// ---------------------------------------------------------------- Iconify designer shelves

const svgUrl = (m: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(m)}`;

/** Sanitized, colour-concrete markup: single-colour sets get a real hex so the 5-slot recolouring applies. */
export function designerMarkup(raw: string): string | null {
  const clean = sanitizeSvg(raw);
  if (!clean) return null;
  return svgPalette(clean).length ? clean : clean.replace(/currentColor/g, "#1f2937");
}

function aspectOf(markup: string): number {
  const m = /viewBox="[-\d.]+ [-\d.]+ ([\d.]+) ([\d.]+)"/.exec(markup);
  const a = m ? Number(m[1]) / Number(m[2]) : 1;
  return Number.isFinite(a) && a > 0 ? a : 1;
}

export function iconPayload(icon: StockIcon, markup: string): InsertPayload {
  return { kind: "svg", markup, name: icon.label, recolor: false, aspect: aspectOf(markup) };
}

function IconTile({ icon, markup }: { icon: StockIcon; markup: string }) {
  const payload = iconPayload(icon, markup);
  return (
    <button
      type="button"
      data-iconify={icon.id}
      title={`${icon.label} (${icon.set})`}
      aria-label={`Add ${icon.label} graphic from ${icon.set}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_MIME, JSON.stringify(payload));
        e.dataTransfer.effectAllowed = "copy";
      }}
      onClick={() => void insertAtCenter(payload, { key: `iconify:${icon.id}`, label: icon.label })}
      className="flex h-full w-full items-center justify-center rounded-lg bg-neutral-50 hover:bg-neutral-100 hover:ring-2 hover:ring-violet-500"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={svgUrl(markup)} alt="" width={48} height={48} decoding="async" draggable={false} className="h-12 w-12 object-contain" />
    </button>
  );
}

function useIconShelf(shelf: IconShelf, active: boolean) {
  const [state, setState] = useState<{ attempt: number; items: { icon: StockIcon; markup: string }[]; status: StockStatus } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    fetchIconMarkup(shelf.ids, ctrl.signal).then(
      (r) => {
        if (ctrl.signal.aborted) return;
        const items = r.items.flatMap((icon) => {
          const markup = icon.svg ? designerMarkup(icon.svg) : null;
          return markup ? [{ icon, markup }] : [];
        });
        setState({ attempt, items, status: r.status });
      },
      (e: unknown) => {
        if (!isAbortError(e) && !ctrl.signal.aborted) console.warn("Icon shelf failed", e);
      },
    );
    return () => ctrl.abort(supersededReason());
  }, [shelf, active, attempt]);
  return { state, retry: () => setAttempt((n) => n + 1), retrying: state !== null && state.attempt !== attempt };
}

function IconShelfRow({ shelf, onSeeAll }: { shelf: IconShelf; onSeeAll: () => void }) {
  const [ref, near] = useNearViewport<HTMLDivElement>();
  const { state, retry, retrying } = useIconShelf(shelf, near);
  const bad = state && (state.status !== "ok" || !state.items.length) ? <RowStatus status={state.status === "ok" ? "error" : state.status} onRetry={retry} retrying={retrying} /> : undefined;
  return (
    <div ref={ref}>
      <Carousel id={shelf.id} kind="iconify" label={shelf.label} items={state ? state.items : null} keyOf={(t) => t.icon.id} render={(t) => <IconTile icon={t.icon} markup={t.markup} />} onSeeAll={onSeeAll} status={bad} />
    </div>
  );
}

function IconShelfAll({ shelf }: { shelf: IconShelf }) {
  const { state, retry, retrying } = useIconShelf(shelf, true);
  if (!state)
    return (
      <div aria-hidden className="grid grid-cols-4 gap-2">
        {Array.from({ length: 8 }, (_, n) => (
          <div key={n} className="aspect-square animate-pulse rounded-lg bg-neutral-100 motion-reduce:animate-none" />
        ))}
      </div>
    );
  if (state.status !== "ok") return <RowStatus status={state.status} onRetry={retry} retrying={retrying} />;
  return (
    <section aria-label={`All ${shelf.label}`}>
      <div className="grid grid-cols-4 gap-2" role="list" aria-label={`${shelf.label} results`}>
        {state.items.map((t) => (
          <div role="listitem" key={t.icon.id} className="aspect-square">
            <IconTile icon={t.icon} markup={t.markup} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-neutral-500">
        Open-source designer sets via{" "}
        <a href="https://iconify.design" target="_blank" rel="noopener noreferrer" className="underline">
          Iconify
        </a>{" "}
        ({shelf.prefixes.join(", ")}). Check each set&apos;s licence before commercial use.
      </p>
    </section>
  );
}

/** Batch 10: the Iconify 3D designer set, shown inside the standalone Elements › 3D section too. */
const GLOSSY = () => ICON_SHELVES.find((s) => s.id === "ic-3d")!;
export function Glossy3DRow({ onSeeAll }: { onSeeAll: () => void }) {
  return <IconShelfRow shelf={GLOSSY()} onSeeAll={onSeeAll} />;
}
export function Glossy3DAll() {
  return <IconShelfAll shelf={GLOSSY()} />;
}

// ---------------------------------------------------------------- Graphics + Photos homes

function SeeAllView({ title, back, onBack, children }: { title: string; back: string; onBack: () => void; children: React.ReactNode }) {
  return (
    <div className="space-y-3" data-studio-see-all={title}>
      <div className="flex h-8 items-center gap-1">
        <button type="button" aria-label={back} title="Back" onClick={onBack} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-neutral-100">
          <ArrowLeft size={18} aria-hidden />
        </button>
        <h3 className="truncate text-sm font-semibold text-neutral-900">{title}</h3>
      </div>
      {children}
    </div>
  );
}

const scrollTop = (n: HTMLElement | null) => {
  const body = n?.closest("[data-rail-body]");
  if (body) body.scrollTop = 0;
};

/**
 * Graphics browse view: Pixabay illustration + vector shelves (when configured),
 * the Iconify designer shelves, then the 6B library as "Basic Vectors (Offline)".
 */
export function GraphicsStudio({ basic, colors }: { basic: React.ReactNode; colors?: string }) {
  const configured = usePixabayConfigured();
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [basicOpen, setBasicOpen] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const go = (id: string | null) => {
    setOpen(id);
    scrollTop(root.current);
  };
  const extra = useMemo<PixabayParams | undefined>(() => (colors ? { colors } : undefined), [colors]);
  const px = GRAPHIC_SHELVES.find((s) => s.id === open);
  const ic = ICON_SHELVES.find((s) => s.id === open);
  if (px || ic)
    return (
      <div ref={root}>
        <SeeAllView title={(px ?? ic)!.label} back="Back to Graphics" onBack={() => go(null)}>
          {px ? <PixabayGrid params={{ ...px.params, ...extra }} kind="graphic" label={px.label} /> : <IconShelfAll shelf={ic!} />}
        </SeeAllView>
      </div>
    );
  return (
    <div ref={root} className="space-y-5" data-graphics-studio="">
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {configured && (
        <div className="space-y-5" data-studio-group="pixabay">
          {GRAPHIC_SHELVES.map((s) => (
            <PixabayShelfRow key={s.id} shelf={s} kind="graphic" extra={extra} onSeeAll={() => go(s.id)} onError={setError} />
          ))}
          <PoweredByPixabay className="-mt-3" />
        </div>
      )}
      <div className="space-y-5" data-studio-group="iconify">
        {ICON_SHELVES.map((s) => (
          <IconShelfRow key={s.id} shelf={s} onSeeAll={() => go(s.id)} />
        ))}
      </div>
      <section aria-label="Basic Vectors (Offline)" data-basic-vectors="" className="space-y-5 border-t border-neutral-200 pt-3">
        <button type="button" aria-expanded={basicOpen} onClick={() => setBasicOpen((v) => !v)} className="flex w-full items-center justify-between text-left">
          <span className="text-sm font-semibold text-neutral-800">Basic Vectors (Offline)</span>
          <span className="text-xs text-neutral-500">{basicOpen ? "Hide" : "Show"}</span>
        </button>
        {basicOpen && basic}
      </section>
    </div>
  );
}

/** Photos browse view (Pixabay configured): themed carousels; filters / search switch to the results grid. */
export function PhotosStudio({ params, browsing, fallback }: { params: PixabayParams; browsing: boolean; fallback?: React.ReactNode }) {
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const go = (id: string | null) => {
    setOpen(id);
    scrollTop(root.current);
  };
  const shelf = PHOTO_SHELVES.find((s) => s.id === open);
  const filters: PixabayParams = { orientation: params.orientation, colors: params.colors, editors_choice: params.editors_choice || undefined };
  if (shelf)
    return (
      <div ref={root}>
        <SeeAllView title={shelf.label} back="Back to Photos" onBack={() => go(null)}>
          <PixabayGrid params={{ ...shelf.params, ...filters, editors_choice: shelf.params.editors_choice || params.editors_choice || undefined }} kind="photo" label={shelf.label} />
        </SeeAllView>
      </div>
    );
  if (!browsing) return <PixabayGrid params={params} kind="photo" label="Pixabay photos" fallback={fallback} />;
  return (
    <div ref={root} className="space-y-5" data-photos-studio="">
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {PHOTO_SHELVES.map((s) => (
        <PixabayShelfRow key={s.id} shelf={s} kind="photo" onSeeAll={() => go(s.id)} onError={setError} />
      ))}
      <PoweredByPixabay className="-mt-3" />
    </div>
  );
}
