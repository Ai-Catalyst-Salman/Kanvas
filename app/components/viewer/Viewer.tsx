"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Check, ChevronLeft, ChevronRight, Download, Grid2x2, House, Link2, Loader2, Maximize, Minus, PanelBottom, Play, Plus, TriangleAlert, X } from "lucide-react";
import { getPageSize, type EditorDocument } from "@/lib/schema";
import { loadDocumentFonts } from "@/lib/fonts";
import { syncCustomFonts } from "@/lib/customFonts";
import { viewSourceFor, type ViewSource } from "@/lib/viewSource";
import { ScaledPage } from "@/components/editor/PageView";
import { SlidePlayer } from "@/components/editor/SlidePlayer";
import { CinemaPresent } from "./CinemaPresent";
import { BOTTOMBAR, STAGE_BG, TOPBAR, ViewerCard, ViewerSkeleton, barBtn, barPrimary, iconBtn } from "./ViewerChrome";

/**
 * Client view-only mode (parity spec batch 4 §5.6): no editor tools, a
 * responsive slide, page switcher, zoom and an optional "Download PDF".
 * The document comes from a ViewSource (local autosave or the Share preview
 * snapshot; Drive via /view/[driveFileId]). Batch 4C: page changes play
 * animations and transitions (SlidePlayer).
 *
 * Batch 24 (Canva-style view-only inside the Kanvas studio): the editor's own
 * chrome without a single editing tool. Purple TopBar (Kanvas wordmark, Home
 * when signed in, role badge, centred title, role actions, Present, Copy link,
 * Download PDF), the light-gray Stage with the white page, the white PageStrip
 * (no "+" page, collapsible via Pages; open from 768 px) and the white
 * BottomBar (Pages, Page X / Y, ‹ ›, Grid view, zoom slider 25–200 %, Fit /
 * zoom menu, Full screen). Grid view is a light overview of every page.
 * Present stays the dark cinema mode. Keys: ← / → pages, + / − zoom, 0 fit,
 * F present, Esc closes Grid view.
 */

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2];
const ZOOM_MIN = 25;
const ZOOM_MAX = 200;
const THUMB_H = 72;

export type ViewerRole = "view" | "edit";

/** Strip open by default from 768 px (collapsed on phones for canvas space). */
const wideScreen = () => typeof window === "undefined" || (window.matchMedia?.("(min-width: 768px)").matches ?? true);

/**
 * Batch 19: `actions` adds buttons to the top bar (Edit in Kanvas / Make a copy on shared Drive designs).
 * Batch 22: `role` picks the badge and the primary action. Batch 24: `home` shows the Home link (signed in).
 */
export default function Viewer({ driveFileId, source, actions, role = "view", home = false }: { driveFileId?: string; source?: ViewSource; actions?: ReactNode; role?: ViewerRole; home?: boolean }) {
  const [doc, setDoc] = useState<EditorDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [presenting, setPresenting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [stripOpen, setStripOpen] = useState(wideScreen);
  const [grid, setGrid] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const stageRef = useRef<HTMLElement>(null);
  const allowDownload = typeof location === "undefined" || new URLSearchParams(location.search).get("download") !== "0";

  useEffect(() => {
    const src = source ?? viewSourceFor(location.search, driveFileId);
    let alive = true;
    src
      .load()
      .then(async (d) => {
        syncCustomFonts(d.fonts); // Batch 4E-2: uploaded fonts embedded in the design
        await loadDocumentFonts(d.pages);
        if (!alive) return;
        setDoc(d);
        document.title = `${d.title || "Design"} · View only`;
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [driveFileId, source]);

  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(node);
    return () => ro.disconnect();
  }, [doc, grid]);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const count = doc?.pages.length ?? 0;
  // Batch 27: fit the current page by its own size.
  const cur = doc ? getPageSize(doc, doc.pages[Math.min(index, Math.max(0, (doc.pages.length ?? 1) - 1))]) : null;
  const fitScale = cur && box.w ? Math.max(0.05, Math.min((box.w - 48) / cur.width, (box.h - 48) / cur.height)) : 0;
  const scale = zoom === "fit" ? fitScale : zoom;
  const go = useCallback((i: number) => setIndex(Math.max(0, Math.min(count - 1, i))), [count]);
  const zoomIn = useCallback(() => setZoom((z) => ZOOMS.find((v) => v > (z === "fit" ? fitScale : z) + 0.001) ?? ZOOMS[ZOOMS.length - 1]), [fitScale]);
  const zoomOut = useCallback(() => setZoom((z) => [...ZOOMS].reverse().find((v) => v < (z === "fit" ? fitScale : z) - 0.001) ?? ZOOMS[0]), [fitScale]);

  useEffect(() => {
    if (presenting || !doc) return;
    const onKey = (e: KeyboardEvent) => {
      // Browser shortcuts (Ctrl+F, Ctrl+0…) and typing in a field are left alone.
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement)?.closest?.("input,select,textarea,[contenteditable='true']")) return;
      const k = e.key;
      if (grid) {
        if (k !== "Escape") return;
        setGrid(false);
      } else if (k === "ArrowRight" || k === "PageDown") go(index + 1);
      else if (k === "ArrowLeft" || k === "PageUp") go(index - 1);
      else if (k === "Home") go(0);
      else if (k === "End") go(count - 1);
      else if (k === "+" || k === "=") zoomIn();
      else if (k === "-" || k === "_") zoomOut();
      else if (k === "0") setZoom("fit");
      else if (k === "f" || k === "F") setPresenting(true);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [presenting, doc, grid, go, index, count, zoomIn, zoomOut]);

  if (error)
    return (
      <ViewerCard icon={<TriangleAlert size={22} />} title="This design can’t be shown" text="The link may be incomplete, or the design is no longer available." notice={error} />
    );
  if (!doc) return <ViewerSkeleton />;

  const page = doc.pages[Math.min(index, count - 1)];
  const { width, height } = getPageSize(doc, page);
  const multi = count > 1;
  const pct = Math.round(scale * 100);
  const title = doc.title || "Untitled design";

  const downloadPdf = async () => {
    setBusy("Preparing PDF…");
    try {
      const { exportDesign, downloadBlob } = await import("@/lib/export");
      const res = await exportDesign(doc, { format: "pdf", pages: doc.pages.map((_, i) => i), pdfPreset: "compressed" }, { onProgress: (p) => setBusy(p.label) });
      downloadBlob(res.filename, res.blob);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const copyLink = () => {
    void navigator.clipboard
      ?.writeText(location.href)
      .then(() => {
        setCopied(true);
        clearTimeout(copyTimer.current);
        copyTimer.current = setTimeout(() => setCopied(false), 1800);
      })
      .catch(() => setCopied(false));
  };

  const pick = (i: number) => {
    go(i);
    setGrid(false);
  };

  return (
    <div data-viewer-root="" className="flex h-dvh flex-col overflow-hidden bg-white text-neutral-900">
      {/* Top bar: the editor's TopBar tokens, read-only content. */}
      <header data-viewer-header="" className={`${TOPBAR} relative z-20`}>
        <div className="flex min-w-0 shrink-0 items-center gap-1 sm:flex-1">
          {home && (
            <Link href="/" aria-label="Kanvas home" title="Kanvas home" data-viewer-home="" className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md hover:bg-white/15">
              <House size={17} />
            </Link>
          )}
          <span data-viewer-wordmark="" className="mr-1 select-none font-semibold tracking-tight sm:mr-2">
            Kanvas
          </span>
          <span data-viewer-role={role} className="hidden h-6 shrink-0 items-center rounded-md bg-white/15 px-2 text-xs font-medium sm:inline-flex">
            {role === "edit" ? "Can edit" : "View only"}
          </span>
        </div>
        <div data-viewer-title="" className="flex min-w-0 flex-1 justify-center px-1">
          <h1 className="min-w-0 max-w-72 truncate rounded-md px-2 py-1 text-center text-sm" title={title}>
            {title}
          </h1>
        </div>
        <div className="flex min-w-0 shrink-0 items-center justify-end gap-1 sm:flex-1 sm:gap-2">
          {actions}
          <button type="button" aria-label="Present" onClick={() => setPresenting(true)} className={barBtn}>
            <Play size={16} /> <span className="hidden lg:inline">Present</span>
          </button>
          <button type="button" aria-label="Copy link" data-viewer-copy-link="" data-copied={copied} onClick={copyLink} className={barBtn}>
            {copied ? <Check size={16} /> : <Link2 size={16} />}
            <span className={copied ? "inline" : "hidden xl:inline"}>{copied ? "Copied!" : "Copy link"}</span>
          </button>
          <span role="status" className="sr-only">
            {copied ? "Link copied" : ""}
          </span>
          {allowDownload && (
            <button type="button" disabled={!!busy} onClick={() => void downloadPdf()} aria-label={busy ?? "Download PDF"} className={role === "edit" ? barBtn : barPrimary}>
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />} <span className="hidden lg:inline">{busy ?? "Download PDF"}</span>
            </button>
          )}
        </div>
      </header>

      {/* Stage: the editor's light-gray workspace with the white page. */}
      <div data-viewer-stage="" className={`kv-view-stage relative min-h-0 flex-1 ${STAGE_BG}`}>
        <main ref={stageRef} aria-label="Design preview" className="absolute inset-0 overflow-auto [overflow-anchor:none]">
          {scale > 0 && !grid && (
            <div className="flex min-h-full min-w-full items-center justify-center p-6" style={{ width: zoom === "fit" ? undefined : width * scale + 48 }}>
              <div
                data-viewer-artboard=""
                className="relative shrink-0 overflow-hidden bg-white shadow-[0_2px_12px_rgba(0,0,0,0.12)]"
                style={{ width: width * scale, height: height * scale }}
                role="img"
                aria-label={`Page ${index + 1}${page.title ? `: ${page.title}` : ""}`}
              >
                <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width, height }}>
                  <SlidePlayer pages={doc.pages} index={Math.min(index, count - 1)} width={doc.size.width} height={doc.size.height} />
                </div>
              </div>
            </div>
          )}
        </main>
        {multi && !grid && (
          <>
            {/* Mouse-only arrows (hover); keyboard and screen readers use the bottom bar. */}
            <button type="button" aria-hidden="true" tabIndex={-1} disabled={index === 0} onClick={() => go(index - 1)} className="kv-view-float left-3 hidden md:flex">
              <ChevronLeft size={20} />
            </button>
            <button type="button" aria-hidden="true" tabIndex={-1} disabled={index >= count - 1} onClick={() => go(index + 1)} className="kv-view-float right-3 hidden md:flex">
              <ChevronRight size={20} />
            </button>
          </>
        )}
        {grid && (
          <section aria-label="All pages" data-viewer-grid="" className="absolute inset-0 z-10 overflow-auto p-4 sm:p-8">
            <div className="mx-auto mb-4 flex max-w-6xl items-center justify-between">
              <h2 className="text-sm font-semibold text-neutral-700">
                {count} {count === 1 ? "page" : "pages"}
              </h2>
              <button type="button" aria-label="Close grid view" onClick={() => setGrid(false)} className={`${iconBtn()} bg-white shadow-sm`}>
                <X size={16} />
              </button>
            </div>
            <ol className="mx-auto grid max-w-6xl grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 sm:gap-6">
              {doc.pages.map((p, i) => (
                <li key={p.id} className="min-w-0">
                  <button
                    type="button"
                    aria-label={`Open page ${i + 1}`}
                    aria-current={i === index ? "page" : undefined}
                    onClick={() => pick(i)}
                    className={`block w-full overflow-hidden rounded-md border-2 bg-white text-left shadow-[0_2px_12px_rgba(0,0,0,0.08)] ${i === index ? "border-violet-600" : "border-transparent ring-1 ring-neutral-200 hover:ring-neutral-400"}`}
                  >
                    <span className="block" style={{ aspectRatio: `${getPageSize(doc, p).width} / ${getPageSize(doc, p).height}` }}>
                      <GridThumb page={p} {...getPageSize(doc, p)} />
                    </span>
                  </button>
                  <span className="mt-1.5 block truncate text-xs text-neutral-600">
                    {i + 1}
                    {p.title ? ` · ${p.title}` : ""}
                  </span>
                </li>
              ))}
            </ol>
          </section>
        )}
      </div>

      {/* Page strip: the editor's PageStrip look, read-only (no "+", no duplicate / delete). */}
      {multi && stripOpen && !grid && (
        <nav aria-label="Pages strip" data-viewer-filmstrip="" className="shrink-0 border-t border-neutral-200 bg-white">
          <ol id="kv-view-strip" aria-label="Page thumbnails" className="flex items-center gap-3 overflow-x-auto px-4 py-2">
            {doc.pages.map((p, i) => (
              <li key={p.id} className="relative shrink-0">
                <button
                  type="button"
                  aria-label={`Go to page ${i + 1}`}
                  aria-current={i === index ? "page" : undefined}
                  onClick={() => go(i)}
                  className={`block overflow-hidden rounded-md border-2 bg-white ${i === index ? "border-violet-600" : "border-transparent ring-1 ring-neutral-200 hover:ring-neutral-400"}`}
                >
                  <ScaledPage page={p} {...getPageSize(doc, p)} boxWidth={Math.round((THUMB_H * getPageSize(doc, p).width) / getPageSize(doc, p).height)} />
                </button>
                <span aria-hidden="true" className="absolute bottom-1 left-1.5 rounded bg-black/55 px-1 text-[10px] text-white">
                  {i + 1}
                </span>
              </li>
            ))}
          </ol>
        </nav>
      )}

      {/* Bottom bar: the editor's BottomBar tokens. */}
      <footer data-viewer-bottombar="" className={BOTTOMBAR}>
        {multi && !grid && (
          <button type="button" aria-label="Pages" title="Pages" aria-pressed={stripOpen} aria-expanded={stripOpen} aria-controls="kv-view-strip" onClick={() => setStripOpen((o) => !o)} className={iconBtn(stripOpen)}>
            <PanelBottom size={16} />
            <span className="ml-1 hidden text-xs sm:inline">Pages</span>
          </button>
        )}
        <nav aria-label="Pages" data-viewer-pages="" className="flex items-center gap-0.5">
          <button type="button" aria-label="Previous page" disabled={index === 0 || grid} onClick={() => go(index - 1)} className={iconBtn()}>
            <ChevronLeft size={16} />
          </button>
          <span className="min-w-[4.5rem] text-center text-xs tabular-nums text-neutral-500" aria-live="polite">
            Page {index + 1} / {count}
          </span>
          <button type="button" aria-label="Next page" disabled={index >= count - 1 || grid} onClick={() => go(index + 1)} className={iconBtn()}>
            <ChevronRight size={16} />
          </button>
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-1 sm:gap-2">
          <button type="button" aria-label={grid ? "Close grid view" : "Grid view"} title={grid ? "Close grid view" : "Grid view"} aria-pressed={grid} onClick={() => setGrid((g) => !g)} className={iconBtn(grid)}>
            <Grid2x2 size={16} />
          </button>
          {!grid && (
            <>
              <button type="button" aria-label="Zoom out" title="Zoom out (−)" onClick={zoomOut} className={iconBtn(false, "hidden sm:inline-flex")}>
                <Minus size={16} />
              </button>
              <input
                type="range"
                aria-label="Zoom"
                min={ZOOM_MIN}
                max={ZOOM_MAX}
                step={5}
                value={Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, pct))}
                onChange={(e) => setZoom(Number(e.target.value) / 100)}
                onKeyDown={(e) => e.stopPropagation()}
                data-viewer-zoom-slider=""
                className="hidden w-28 accent-violet-600 md:block lg:w-40"
              />
              <select
                aria-label="Zoom level"
                value={zoom === "fit" ? "fit" : String(zoom)}
                onChange={(e) => setZoom(e.target.value === "fit" ? "fit" : Number(e.target.value))}
                className="h-8 max-w-[5.5rem] rounded-md border border-neutral-300 bg-white px-1 text-xs sm:max-w-none"
              >
                <option value="fit">Fit ({Math.round(fitScale * 100)}%)</option>
                {zoom !== "fit" && !ZOOMS.includes(zoom) && (
                  <option value={String(zoom)} hidden>
                    {pct}%
                  </option>
                )}
                {ZOOMS.map((z) => (
                  <option key={z} value={String(z)}>
                    {Math.round(z * 100)}%
                  </option>
                ))}
              </select>
              <button type="button" aria-label="Zoom in" title="Zoom in (+)" onClick={zoomIn} className={iconBtn(false, "hidden sm:inline-flex")}>
                <Plus size={16} />
              </button>
            </>
          )}
          <button type="button" aria-label="Full screen" title="Full screen (F)" onClick={() => setPresenting(true)} className={iconBtn()}>
            <Maximize size={16} />
          </button>
        </div>
      </footer>

      {presenting && (
        <CinemaPresent
          pages={doc.pages}
          size={doc.size}
          startIndex={index}
          onExit={(i) => {
            setPresenting(false);
            go(i);
          }}
        />
      )}
    </div>
  );
}

/** A grid tile: the page scaled to the tile's measured width. */
function GridThumb({ page, width, height }: { page: EditorDocument["pages"][number]; width: number; height: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(node);
    return () => ro.disconnect();
  }, []);
  return (
    <span ref={ref} className="block h-full w-full">
      {w > 0 && <ScaledPage page={page} width={width} height={height} boxWidth={w} />}
    </span>
  );
}
