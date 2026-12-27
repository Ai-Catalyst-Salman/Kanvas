"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Download, GalleryHorizontalEnd, Link2, Loader2, Minus, MonitorPlay, Plus, TriangleAlert } from "lucide-react";
import type { EditorDocument } from "@/lib/schema";
import { loadDocumentFonts } from "@/lib/fonts";
import { syncCustomFonts } from "@/lib/customFonts";
import { viewSourceFor, type ViewSource } from "@/lib/viewSource";
import { ScaledPage } from "@/components/editor/PageView";
import { SlidePlayer } from "@/components/editor/SlidePlayer";
import { CinemaPresent } from "./CinemaPresent";
import { VIEWER_LOGO, ViewerCard, ViewerSkeleton } from "./ViewerChrome";

/**
 * Client view-only mode (parity spec batch 4 §5.6): no editor chrome, a
 * responsive slide, page switcher, zoom and an optional "Download PDF".
 * The document comes from a ViewSource (local autosave or the Share preview
 * snapshot; Drive via /view/[driveFileId]). Batch 4C: page changes play
 * animations and transitions (SlidePlayer).
 *
 * Batch 22 (Kanvas Studio Viewer): obsidian glass header (logo, title, role
 * pill, page switcher, zoom, Copy link, Present, Download PDF, role actions),
 * a recessed dark-slate stage with the elevated artboard, a collapsible
 * filmstrip dock (≥ 768 px; phones get a floating Prev / Page / Next dock),
 * cinema Present mode and keys: ← / → pages, + / − zoom, 0 fit, F present.
 */

const ZOOMS = [0.25, 0.5, 0.75, 1, 1.5, 2];

export type ViewerRole = "view" | "edit";

/** Batch 19: `actions` adds buttons to the header (Edit in Kanvas / Make a copy on shared Drive designs). Batch 22: `role` picks the pill and the primary action. */
export default function Viewer({ driveFileId, source, actions, role = "view" }: { driveFileId?: string; source?: ViewSource; actions?: ReactNode; role?: ViewerRole }) {
  const [doc, setDoc] = useState<EditorDocument | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [box, setBox] = useState({ w: 0, h: 0 });
  const [presenting, setPresenting] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [stripOpen, setStripOpen] = useState(true);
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
  }, [doc]);

  useEffect(() => () => clearTimeout(copyTimer.current), []);

  const count = doc?.pages.length ?? 0;
  const fitScale = doc && box.w ? Math.max(0.05, Math.min((box.w - 48) / doc.size.width, (box.h - 48) / doc.size.height)) : 0;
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
      if (k === "ArrowRight" || k === "PageDown") go(index + 1);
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
  }, [presenting, doc, go, index, count, zoomIn, zoomOut]);

  if (error)
    return (
      <ViewerCard icon={<TriangleAlert size={22} />} title="This design can’t be shown" text="The link may be incomplete, or the design is no longer available." notice={error} />
    );
  if (!doc) return <ViewerSkeleton />;

  const { width, height } = doc.size;
  const page = doc.pages[Math.min(index, count - 1)];
  const multi = count > 1;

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

  return (
    <div data-viewer-root="" className="kv-view flex h-dvh flex-col overflow-hidden text-white">
      <header data-viewer-header="" className="kv-view-bar relative z-20 flex h-14 shrink-0 items-center gap-1.5 px-2 sm:gap-2 sm:px-4">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img data-viewer-logo="" src={VIEWER_LOGO} alt="Kanvas" width={28} height={28} className="h-7 w-7 shrink-0 rounded-md object-contain" draggable={false} />
          <span aria-hidden="true" className="hidden text-[15px] font-semibold tracking-tight lg:inline">
            Kanvas
          </span>
          <span aria-hidden="true" className="hidden h-5 w-px shrink-0 bg-white/15 lg:block" />
          <h1 className="min-w-0 truncate text-sm font-medium text-white/90" title={doc.title || "Untitled design"}>
            {doc.title || "Untitled design"}
          </h1>
          <span data-viewer-role={role} className={`kv-view-pill hidden shrink-0 sm:inline-flex ${role === "edit" ? "kv-view-pill-edit" : ""}`}>
            {role === "edit" ? "Can edit" : "View only"}
          </span>
        </div>
        <nav aria-label="Pages" data-viewer-pages="" className="kv-view-pages kv-view-dock">
          <button type="button" aria-label="Previous page" disabled={index === 0} onClick={() => go(index - 1)} className="kv-view-icon">
            <ChevronLeft size={18} />
          </button>
          <span className="min-w-20 text-center text-sm tabular-nums" aria-live="polite">
            Page {index + 1} / {count}
          </span>
          <button type="button" aria-label="Next page" disabled={index >= count - 1} onClick={() => go(index + 1)} className="kv-view-icon">
            <ChevronRight size={18} />
          </button>
        </nav>
        <div className="hidden shrink-0 items-center gap-1 md:flex" role="group" aria-label="Zoom">
          <button type="button" aria-label="Zoom out" onClick={zoomOut} className="kv-view-icon">
            <Minus size={16} />
          </button>
          <select aria-label="Zoom level" value={zoom === "fit" ? "fit" : String(zoom)} onChange={(e) => setZoom(e.target.value === "fit" ? "fit" : Number(e.target.value))} className="kv-view-zoom">
            <option value="fit">Fit ({Math.round(fitScale * 100)}%)</option>
            {ZOOMS.map((z) => (
              <option key={z} value={String(z)}>
                {Math.round(z * 100)}%
              </option>
            ))}
          </select>
          <button type="button" aria-label="Zoom in" onClick={zoomIn} className="kv-view-icon">
            <Plus size={16} />
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button type="button" aria-label="Copy link" data-viewer-copy-link="" data-copied={copied} onClick={copyLink} className="kv-view-btn">
            {copied ? <Check size={15} className="text-emerald-300" /> : <Link2 size={15} />}
            <span className={copied ? "inline" : "hidden xl:inline"}>{copied ? "Copied!" : "Copy link"}</span>
          </button>
          <span role="status" className="sr-only">
            {copied ? "Link copied" : ""}
          </span>
          {actions}
          <button type="button" aria-label="Present" onClick={() => setPresenting(true)} className="kv-view-btn">
            <MonitorPlay size={15} /> <span className="hidden xl:inline">Present</span>
          </button>
          {allowDownload && (
            <button type="button" disabled={!!busy} onClick={() => void downloadPdf()} aria-label={busy ?? "Download PDF"} className={`kv-view-btn ${role === "edit" ? "" : "kv-view-primary"}`}>
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Download size={15} />} <span className="hidden xl:inline">{busy ?? "Download PDF"}</span>
            </button>
          )}
        </div>
      </header>
      <div className="kv-view-stage relative min-h-0 flex-1">
        {/* The bottom padding keeps the fitted artboard clear of the docks (phone page dock; filmstrip from 768 px). */}
        <main ref={stageRef} aria-label="Design preview" className={`absolute inset-0 overflow-auto pb-16 ${multi ? (stripOpen ? "md:pb-24" : "md:pb-16") : "md:pb-0"}`}>
          {scale > 0 && (
            <div className="flex min-h-full min-w-full items-center justify-center p-6" style={{ width: zoom === "fit" ? undefined : width * scale + 48 }}>
              <div data-viewer-artboard="" className="kv-view-artboard shrink-0" style={{ width: width * scale, height: height * scale }} role="img" aria-label={`Page ${index + 1}${page.title ? `: ${page.title}` : ""}`}>
                <div style={{ transform: `scale(${scale})`, transformOrigin: "0 0", width, height }}>
                  <SlidePlayer pages={doc.pages} index={Math.min(index, count - 1)} width={width} height={height} />
                </div>
              </div>
            </div>
          )}
        </main>
        {multi && (
          <>
            {/* Mouse-only arrows (hover); keyboard and screen readers use the Pages switcher. */}
            <button type="button" aria-hidden="true" tabIndex={-1} disabled={index === 0} onClick={() => go(index - 1)} className="kv-view-float kv-view-dock left-3 hidden md:flex">
              <ChevronLeft size={20} />
            </button>
            <button type="button" aria-hidden="true" tabIndex={-1} disabled={index >= count - 1} onClick={() => go(index + 1)} className="kv-view-float kv-view-dock right-3 hidden md:flex">
              <ChevronRight size={20} />
            </button>
            <footer data-viewer-filmstrip="" className="pointer-events-none absolute inset-x-3 bottom-3 z-10 hidden justify-center md:flex">
              <div className="kv-view-dock pointer-events-auto flex min-w-0 max-w-full items-center gap-2 rounded-2xl p-1.5">
                <button type="button" aria-expanded={stripOpen} aria-controls="kv-view-strip" onClick={() => setStripOpen((o) => !o)} className="kv-view-btn shrink-0">
                  <GalleryHorizontalEnd size={15} /> Pages ({count}) {stripOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                </button>
                {stripOpen && (
                  <ol id="kv-view-strip" aria-label="Page thumbnails" className="flex min-w-0 gap-2 overflow-x-auto p-1">
                    {doc.pages.map((p, i) => (
                      <li key={p.id} className="shrink-0">
                        <button type="button" aria-label={`Go to page ${i + 1}`} aria-current={i === index ? "page" : undefined} onClick={() => go(i)} className="kv-view-tile relative block overflow-hidden">
                          <ScaledPage page={p} width={width} height={height} boxWidth={Math.round((52 * width) / height)} />
                          <span className="absolute bottom-0.5 left-0.5 rounded bg-black/65 px-1 text-[10px] text-white">{i + 1}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </footer>
          </>
        )}
      </div>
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
