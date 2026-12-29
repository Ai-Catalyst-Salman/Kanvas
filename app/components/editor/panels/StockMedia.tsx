"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, ImageOff, Info, Loader2, RotateCw, WifiOff } from "lucide-react";
import { useEditor } from "@/store/editor";
import { sanitizeSvg } from "@/lib/sanitize";
import { svgPalette } from "@/lib/svgPalette";
import { clearStockCooldown, creditLine, fetchIconSvg, isAbortError, resolveStockPhoto, searchIcons, searchPhotos, snapshotImage, supersededReason, tileSources, type StockIcon, type StockPhoto, type StockStatus } from "@/lib/stock";
import { DND_MIME, panelDrag, type InsertPayload } from "../Stage";
import { SectionTitle } from "../ui";
import { STOCK_DEBOUNCE_MS } from "@/lib/elementsSearch";
import { insertAtCenter, placeMedia } from "./insert";

/**
 * Stock media in the Elements panel (batch 4D §2): Photos (Openverse + the
 * curated offline set) and Iconify icons. One click inserts (or fills the
 * selected frame / grid slot); tiles drag onto the page, a frame or a slot.
 * Attribution is stored on the element (`credit`) and shown on every tile.
 */

export const PHOTO_TOPICS = ["Nature", "Business", "Travel", "Food", "Abstract", "City", "Party", "Technology"];

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

export interface PhotoSearch {
  items: StockPhoto[];
  status: StockStatus;
  loading: boolean;
  hasMore: boolean;
  loadMore: () => void;
  /** Batch 0: run the current query again (after an offline / busy / error status). */
  retry: () => void;
}

/**
 * Batch 0: run an abortable stock request for an effect. A newer query or an
 * unmount aborts it with a named reason; the cancellation is swallowed here
 * (it is not an error), and nothing after it touches state.
 */
function runStock<T>(start: (signal: AbortSignal) => Promise<T>, done: (r: T) => void): () => void {
  const ctrl = new AbortController();
  start(ctrl.signal).then(
    (r) => {
      if (!ctrl.signal.aborted) done(r);
    },
    (e: unknown) => {
      if (!isAbortError(e) && !ctrl.signal.aborted) console.warn("Stock request failed", e);
    },
  );
  return () => ctrl.abort(supersededReason());
}

/** Debounced, cancellable photo search; page 1 for an empty query is the curated set (instant). */
export function usePhotoSearch(query: string | null): PhotoSearch {
  const q = useDebounced(query?.trim() ?? null, STOCK_DEBOUNCE_MS);
  const key = q ?? "";
  const [state, setState] = useState<{ key: string; items: StockPhoto[]; status: StockStatus; hasMore: boolean; page: number; attempt: number }>({ key: "\u0000", items: [], status: "ok", hasMore: false, page: 0, attempt: 0 });
  const [paging, setPaging] = useState({ key: "", page: 1 });
  const [attempt, setAttempt] = useState(0);
  const page = paging.key === key ? paging.page : 1;
  useEffect(() => {
    if (q === null) return;
    return runStock(
      (signal) => searchPhotos(q, page, signal),
      (r) =>
        setState((prev) => ({
          key,
          page,
          attempt,
          status: r.status,
          hasMore: r.hasMore,
          items: page > 1 && prev.key === key ? [...prev.items, ...r.items.filter((it) => !prev.items.some((p) => p.id === it.id))] : r.items,
        })),
    );
  }, [q, page, key, attempt]);
  const fresh = state.key === key;
  const loading = q !== null && !(fresh && state.page === page && state.attempt === attempt);
  return {
    items: fresh ? state.items : [],
    status: fresh ? state.status : "ok",
    loading,
    hasMore: fresh && state.hasMore,
    loadMore: () => setPaging({ key, page: page + 1 }),
    retry: () => {
      clearStockCooldown();
      setAttempt((n) => n + 1);
    },
  };
}

export function StatusNote({ status, what, onRetry, busy }: { status: StockStatus; what: string; onRetry?: () => void; busy?: boolean }) {
  if (status === "ok") return null;
  const msg =
    status === "offline"
      ? `You're offline, so ${what} search is paused. Showing curated items that work offline.`
      : status === "rate-limited"
        ? `The free ${what} service is busy. Showing curated items; try again in a minute.`
        : `The ${what} service didn't respond. Showing curated items.`;
  return (
    <div role="status" className="flex items-start gap-1.5 rounded-lg bg-amber-50 p-2 text-xs text-amber-900">
      <WifiOff size={14} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">{msg}</span>
      {onRetry && (
        <button type="button" onClick={onRetry} disabled={busy} aria-label={`Retry ${what} search`} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-amber-300 bg-white px-1.5 py-0.5 font-medium hover:bg-amber-100 disabled:opacity-50">
          <RotateCw size={11} className={busy ? "animate-spin" : undefined} /> Retry
        </button>
      )}
    </div>
  );
}

function PhotoTile({ photo, onError }: { photo: StockPhoto; onError: (msg: string) => void }) {
  const [busy, setBusy] = useState(false);
  const sources = tileSources(photo);
  const [attempt, setAttempt] = useState(0);
  const source = sources[attempt];
  const failed = !source;
  const imgRef = useRef<HTMLImageElement>(null);
  const credit = creditLine(photo.credit);
  const label = photo.title || "Untitled photo";

  const use = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await resolveStockPhoto(photo);
      placeMedia({ ...r, name: label, credit: photo.credit });
      useEditor.getState().pushRecent({ key: `photo:${photo.id}`, label, payload: { kind: "image", src: r.src, width: r.width, height: r.height, name: label, credit: photo.credit } satisfies InsertPayload });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="group relative">
      <button
        type="button"
        title={`${label}: click to add or drag onto the page, a frame or a grid slot\n${credit}`}
        aria-label={`Add photo ${label}`}
        aria-busy={busy}
        draggable
        onDragStart={(e) => {
          const snap = photo.full.startsWith("data:") ? { src: photo.full, width: photo.width, height: photo.height } : imgRef.current && snapshotImage(imgRef.current);
          const src = snap ?? { src: photo.thumb, width: photo.width, height: photo.height };
          const payload: InsertPayload = { kind: "image", ...src, name: label, credit: photo.credit };
          e.dataTransfer.setData(DND_MIME, JSON.stringify(payload));
          e.dataTransfer.effectAllowed = "copy";
          panelDrag.payload = payload; // Batch 32: lights up the frame it is dragged over
        }}
        onDragEnd={() => (panelDrag.payload = null)}
        onClick={() => void use()}
        className="relative block w-full overflow-hidden rounded-md bg-neutral-100 hover:ring-2 hover:ring-violet-500"
        style={{ aspectRatio: `${Math.max(0.5, Math.min(2, photo.width / photo.height))}` }}
      >
        {failed ? (
          <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-1 text-center text-[10px] leading-tight text-neutral-500" data-tile-failed="">
            <ImageOff size={16} aria-hidden />
            Preview unavailable
          </span>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            ref={imgRef}
            key={attempt}
            src={source.src}
            alt={label}
            loading="lazy"
            decoding="async"
            draggable={false}
            crossOrigin={source.cors ? "anonymous" : undefined}
            referrerPolicy="no-referrer"
            onError={() => setAttempt((n) => n + 1)}
            className="h-full w-full object-cover"
          />
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-white/60">
            <Loader2 size={20} className="animate-spin text-violet-700" />
          </span>
        )}
      </button>
      <p className="mt-0.5 truncate text-[10px] leading-tight text-neutral-500" data-credit="">
        {photo.provider === "curated" ? "Curated · works offline" : `${photo.credit.creator || "Unknown"} · ${photo.credit.license || "Openverse"}`}
      </p>
      {photo.credit.sourceUrl && (
        <a
          href={photo.credit.sourceUrl}
          target="_blank"
          rel="noopener noreferrer nofollow"
          aria-label={`Source and licence for ${label}`}
          title={credit}
          className="absolute right-1 top-1 hidden h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white group-hover:flex focus:flex"
        >
          <Info size={13} />
        </a>
      )}
    </div>
  );
}

export function PhotoGrid({ search, limit }: { search: PhotoSearch; limit?: number }) {
  const [error, setError] = useState<string | null>(null);
  const list = limit ? search.items.slice(0, limit) : search.items;
  return (
    <div className="space-y-2">
      <StatusNote status={search.status} what="photo" onRetry={search.retry} busy={search.loading} />
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {search.loading && !list.length ? (
        <div className="grid grid-cols-2 gap-2" aria-label="Loading photos">
          {Array.from({ length: Math.min(6, limit ?? 6) }, (_, i) => (
            <div key={i} className="aspect-[3/2] animate-pulse rounded-md bg-neutral-100" />
          ))}
        </div>
      ) : list.length ? (
        <div className="grid grid-cols-2 gap-2" role="list" aria-label="Photo results">
          {list.map((p) => (
            <div role="listitem" key={p.id}>
              <PhotoTile photo={p} onError={setError} />
            </div>
          ))}
        </div>
      ) : (
        <p className="text-sm text-neutral-500">No photos found.</p>
      )}
      {!limit && search.hasMore && (
        <button type="button" onClick={search.loadMore} disabled={search.loading} className="w-full rounded-lg border border-neutral-300 py-2 text-sm hover:bg-neutral-50 disabled:opacity-50">
          {search.loading ? "Loading…" : "Load more"}
        </button>
      )}
      {!limit && list.some((p) => p.provider === "openverse") && (
        <p className="text-[11px] text-neutral-500">
          Photos from{" "}
          <a href="https://openverse.org" target="_blank" rel="noopener noreferrer" className="underline">
            Openverse
          </a>{" "}
          under their creators&apos; open licences. Credits are saved with each image; check the licence before commercial use.
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- icons

/** Sanitized markup per Iconify id (bounded: the oldest entries go first). */
const svgCache = new Map<string, string>();
const SVG_CACHE_MAX = 600;

/** Sanitized markup without a network call (the search delivered it); null if not available yet. */
function cachedMarkup(icon: StockIcon): string | null {
  const hit = svgCache.get(icon.id);
  if (hit) return hit;
  if (!icon.svg) return null;
  const clean = sanitizeSvg(icon.svg);
  if (!clean) return null;
  if (svgCache.size >= SVG_CACHE_MAX) svgCache.delete(svgCache.keys().next().value!);
  svgCache.set(icon.id, clean);
  return clean;
}

async function iconMarkup(icon: StockIcon): Promise<string | null> {
  const ready = cachedMarkup(icon);
  if (ready) return ready;
  const clean = sanitizeSvg(await fetchIconSvg(icon));
  if (clean) svgCache.set(icon.id, clean);
  return clean;
}

const svgDataUrl = (markup: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;

/** Batch 6P: multi-colour sets (3D / full-colour) insert with their palette (5-slot recolouring); single-colour icons tint. */
const iconPayload = (icon: StockIcon, markup: string, tint?: string | null): InsertPayload =>
  svgPalette(markup).length ? { kind: "svg", markup, name: icon.label, recolor: false } : { kind: "svg", markup, name: icon.label, recolor: true, ...(tint ? { color: tint } : {}) };

/** Iconify results for a query (shown after the bundled icon set). */
/**
 * Live Iconify icons (batched: one search + one request per icon set).
 * Batch 6B: `tint` (the Elements colour filter) previews and inserts the icons
 * in that colour instead of hiding them (stock icons have no fixed palette).
 */
export function StockIconResults({ query, limit, tint, prefixes, title = "More icons (Iconify)", region = "More icons" }: { query: string; limit?: number; tint?: string | null; prefixes?: readonly string[]; title?: string; region?: string }) {
  const prefixKey = prefixes?.join(",") ?? "";
  const q = useDebounced(query.trim(), STOCK_DEBOUNCE_MS);
  const [res, setRes] = useState<{ q: string; attempt: number; items: StockIcon[]; status: StockStatus } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!q) return;
    return runStock(
      (signal) => searchIcons(q, signal, prefixKey ? { prefixes: prefixKey.split(",") } : undefined),
      (r) => setRes({ q, attempt, items: r.items, status: r.status }),
    );
  }, [q, attempt, prefixKey]);
  // Sanitize once per result list (tiles render the sanitized markup as data-URL images: no per-icon requests).
  const tiles = useMemo(() => {
    const items = res?.items ?? [];
    return (limit ? items.slice(0, limit) : items).flatMap((icon) => {
      const m = cachedMarkup(icon);
      return m ? [{ icon, src: svgDataUrl(tint ? m.replace(/currentColor/g, tint) : m) }] : [];
    });
  }, [res, limit, tint]);
  if (!q) return null;
  const fresh = res?.q === q ? res : null;
  const list = fresh ? tiles : [];
  const retrying = fresh !== null && fresh.attempt !== attempt;
  return (
    <section aria-label={region}>
      <SectionTitle>{title}</SectionTitle>
      {!fresh ? (
        <p className="py-2 text-xs text-neutral-500">Searching open icon sets…</p>
      ) : fresh.status !== "ok" ? (
        <div role="status" className="flex items-start gap-2 text-xs text-neutral-500">
          <span className="min-w-0 flex-1">
            {fresh.status === "offline"
              ? "Offline: only the built-in icons are available."
              : fresh.status === "rate-limited"
                ? "The free icon service is busy; the built-in icons above still work. Try again in a minute."
                : "Online icon search is unavailable right now; the built-in icons above still work."}
          </span>
          <button
            type="button"
            aria-label={region === "More icons" ? "Retry icon search" : `Retry ${region.toLowerCase()} search`}
            disabled={retrying}
            onClick={() => {
              clearStockCooldown();
              setAttempt((n) => n + 1);
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-neutral-300 px-1.5 py-0.5 font-medium text-neutral-700 hover:bg-neutral-50 disabled:opacity-50"
          >
            <RotateCw size={11} className={retrying ? "animate-spin" : undefined} /> Retry
          </button>
        </div>
      ) : !list.length ? (
        <p className="text-xs text-neutral-500">No more icons for “{q}”.</p>
      ) : (
        <div className="grid grid-cols-6 gap-1">
          {list.map(({ icon, src }) => (
            <button
              key={icon.id}
              type="button"
              title={`${icon.label} (${icon.set}${icon.credit.license ? `, ${icon.credit.license}` : ""})`}
              aria-label={`Add ${icon.label} icon from ${icon.set}`}
              draggable
              onDragStart={(e) => {
                const m = svgCache.get(icon.id);
                if (!m) return e.preventDefault();
                e.dataTransfer.setData(DND_MIME, JSON.stringify(iconPayload(icon, m, tint)));
                e.dataTransfer.effectAllowed = "copy";
              }}
              onClick={async () => {
                setError(null);
                try {
                  const m = await iconMarkup(icon);
                  if (!m) throw new Error("That icon could not be used.");
                  void insertAtCenter(iconPayload(icon, m, tint), { key: `iconify:${icon.id}`, label: icon.label });
                } catch (e) {
                  setError((e as Error).message);
                }
              }}
              className="flex aspect-square items-center justify-center rounded-md hover:bg-neutral-100"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={src} alt="" width={22} height={22} decoding="async" draggable={false} />
            </button>
          ))}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1 text-xs text-red-600">
          {error}
        </p>
      )}
      {fresh?.status === "ok" && list.length > 0 && (
        <p className="mt-1 flex items-center gap-1 text-[11px] text-neutral-500">
          Open-source icon sets via{" "}
          <a href="https://iconify.design" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">
            Iconify <ExternalLink size={10} />
          </a>
        </p>
      )}
    </section>
  );
}
