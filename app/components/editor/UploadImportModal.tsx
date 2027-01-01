"use client";

/**
 * Batch 35 (lazy: loaded on the first File › Upload files, Projects › Upload, Uploads › Upload files, a dropped file
 * or `/?importTeamPdf=`): one Upload & Import dialog for every format.
 * - Images (PNG / JPEG / WebP / GIF / SVG): add to the current design, upload to Kahani Team, or start a new design.
 * - PDF (this computer, or a Kahani Team PDF streamed through /api/team-drive/file/<id>): page count, page-range
 *   picker (1–20 pre-selected for a long deck, <= 30 per import, quick 1–20 / 21–40 batches), previews, then every
 *   page becomes an editable slide (one image layer at the page's aspect). Or upload the PDF to Kahani Team.
 * - PowerPoint (.pptx): slides, pictures and text boxes become editable slides.
 * - Kanvas design (.kanvas.json): schemaVersion 1 + the document schema, opened as a new design, added, or saved
 *   to Kahani Team.
 * Every file is checked from its own bytes first (lib/uploadImport): a disguised file is refused, never decoded.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileText, FileUp, ImagePlus, Loader2, Presentation, Upload, X } from "lucide-react";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { showToast, useApp } from "@/store/app";
import { closeUploadImport, useWorkspaceNav, type UploadImportRequest } from "@/store/workspace";
import { getMediaStore } from "@/lib/media";
import { parseDocument } from "@/lib/io";
import { createImage, createPage } from "@/lib/factory";
import type { Page } from "@/lib/schema";
import { UPLOAD_ACCEPT, classifyUpload, defaultPageRange, pageBatches, parsePageRange, readHead, type UploadKind } from "@/lib/uploadImport";
import { TEAM_UPLOAD_TYPES, loadTeamPdf, teamDrive } from "@/lib/teamDrive/client";
import type { PdfHandle } from "@/lib/pdfImport";
import { placeMedia } from "./panels/insert";
import { createDesign, openPhotoEditor } from "../home/homeActions";
import { cx } from "./ui";

type Dest = "current" | "team" | "new";
interface Picked {
  key: string;
  file: File;
  kind: UploadKind;
}
interface PdfState {
  name: string;
  handle: PdfHandle;
  range: string;
  file?: File;
  teamId?: string;
}

const KIND_LABEL: Record<UploadKind, string> = { image: "Image", svg: "SVG", pdf: "PDF", pptx: "PowerPoint", kanvas: "Kanvas design" };
const DEST_LABEL: Record<Dest, string> = { current: "Add to current design", team: "Upload to Kahani Team", new: "Import as new design" };
const stem = (name: string) => name.replace(/\.kanvas\.json$/i, "").replace(/\.[A-Za-z0-9]{2,5}$/, "").slice(0, 120) || "Imported design";

function defaultDest(r: UploadImportRequest): Dest {
  if (r.teamPdf) return "new";
  if (r.source === "uploads-team" || r.source === "projects-team") return "team";
  if (r.source === "projects") return "new";
  return "current";
}

/** Imported pages, each with its own size when it differs from the design's (Batch 27 per-page sizes). */
function sized(pages: { page: Page; width: number; height: number }[], docSize: { width: number; height: number }): Page[] {
  return pages.map(({ page, width, height }) => (width === docSize.width && height === docSize.height ? page : { ...page, width, height }));
}

function PdfThumbs({ handle, pages }: { handle: PdfHandle; pages: number[] }) {
  const [thumbs, setThumbs] = useState<Record<number, string>>({});
  const shown = pages.slice(0, 6);
  const key = shown.join(",");
  useEffect(() => {
    let alive = true;
    void (async () => {
      for (const n of key.split(",").map(Number).filter(Boolean)) {
        if (!alive) return;
        try {
          const src = await handle.thumbnail(n, 140);
          if (alive) setThumbs((t) => ({ ...t, [n]: src }));
        } catch {
          /* a page that can't render shows its number only */
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [handle, key]);
  return (
    <ul aria-label="Page previews" className="grid grid-cols-3 gap-2 sm:grid-cols-6" data-pdf-thumbs="">
      {shown.map((n) => (
        <li key={n} className="flex aspect-[3/4] items-center justify-center overflow-hidden rounded-md border border-neutral-200 bg-neutral-50 text-[11px] text-neutral-500">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {thumbs[n] ? <img src={thumbs[n]} alt={`Page ${n}`} className="max-h-full max-w-full object-contain" /> : <span>p. {n}</span>}
        </li>
      ))}
    </ul>
  );
}

export function UploadImportModal() {
  const req = useWorkspaceNav((s) => s.uploadImport);
  if (!req) return null;
  return <Dialog req={req} />;
}

function Dialog({ req }: { req: UploadImportRequest }) {
  const signedIn = useDrive((s) => s.status === "signedIn");
  const [picked, setPicked] = useState<Picked[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const [dest, setDest] = useState<Dest>(() => defaultDest(req));
  const [pdf, setPdf] = useState<PdfState | null>(null);
  const [pdfLoading, setPdfLoading] = useState(!!req.teamPdf);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const seq = useRef(0);
  const close = useCallback(() => {
    if (!busy) closeUploadImport();
  }, [busy]);

  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("[data-upload-choose]")?.focus();
    const esc = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [close]);

  const handle = pdf?.handle;
  useEffect(() => () => handle?.destroy(), [handle]);

  const openPdfBytes = useCallback(async (bytes: Uint8Array, name: string, extra: Pick<PdfState, "file" | "teamId">) => {
    setPdfLoading(true);
    try {
      const { openPdf } = await import("@/lib/pdfImport");
      const handle = await openPdf(bytes);
      setPdf({ name, handle, range: defaultPageRange(handle.pageCount), ...extra });
    } catch {
      setError(`${name}: this PDF couldn't be read (damaged or password-protected).`);
    } finally {
      setPdfLoading(false);
    }
  }, []);

  const addFiles = useCallback(
    async (list: File[]) => {
      setError(null);
      const ok: Picked[] = [];
      const bad: string[] = [];
      for (const file of list.slice(0, 50)) {
        const c = classifyUpload(file, await readHead(file));
        if (c.ok) ok.push({ key: `${++seq.current}`, file, kind: c.kind });
        else bad.push(c.message);
      }
      setRejected(bad);
      setPicked((p) => [...p, ...ok]);
      const firstPdf = ok.find((p) => p.kind === "pdf");
      if (firstPdf && !pdf) await openPdfBytes(new Uint8Array(await firstPdf.file.arrayBuffer()), firstPdf.file.name, { file: firstPdf.file });
    },
    [pdf, openPdfBytes],
  );

  // Files handed over by the entry point, or a Kahani Team PDF.
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const files = req.files;
    if (files?.length) void Promise.resolve().then(() => addFiles(files));
    if (req.teamPdf) {
      const t = req.teamPdf;
      loadTeamPdf(t.id).then(
        (bytes) => openPdfBytes(bytes, t.name, { teamId: t.id }),
        (e: Error) => {
          setPdfLoading(false);
          setError(`${t.name}: ${e.message}`);
        },
      );
    }
  }, [req, addFiles, openPdfBytes]);

  const range = useMemo(() => (pdf ? parsePageRange(pdf.range, pdf.handle.pageCount) : null), [pdf]);
  const images = picked.filter((p) => p.kind === "image" || p.kind === "svg");
  const docs = picked.filter((p) => p.kind === "pptx" || p.kind === "kanvas");
  const hasPdf = !!pdf;
  const nothing = !images.length && !docs.length && !hasPdf;
  const teamOnly = !!pdf?.teamId && !images.length && !docs.length;
  const destOptions: Dest[] = teamOnly ? ["new", "current"] : ["current", "team", "new"];

  async function importPdfPages(p: PdfState, pages: number[]): Promise<{ pages: Page[]; width: number; height: number }> {
    const out: { page: Page; width: number; height: number }[] = [];
    for (let i = 0; i < pages.length; i++) {
      setBusy(`Rendering page ${pages[i]} (${i + 1} of ${pages.length})…`);
      const r = await p.handle.renderSlide(pages[i]);
      const { width, height } = r.slide;
      const img = { ...createImage(r.src, r.width, r.height, width / 2, height / 2, width, height), x: 0, y: 0, width, height, alt: `${p.name}, page ${pages[i]}` };
      out.push({ page: createPage({ elements: [img], title: `Page ${pages[i]}` }), width, height });
    }
    const first = out[0];
    return { pages: sized(out, { width: first.width, height: first.height }), width: first.width, height: first.height };
  }

  async function intoDesign(title: string, pages: Page[], size: { width: number; height: number }) {
    if (dest === "current" && useApp.getState().view === "editor") {
      const d = useEditor.getState().doc;
      const fixed = pages.map((pg) => ({ ...pg, width: pg.width ?? size.width, height: pg.height ?? size.height })).map((pg) => (pg.width === d.size.width && pg.height === d.size.height ? { ...pg, width: undefined, height: undefined } : pg));
      useEditor.getState().applyTemplatePages(fixed, "insert-after");
      return true;
    }
    return createDesign({ width: size.width, height: size.height, pages, title });
  }

  async function run() {
    setError(null);
    const done: string[] = [];
    try {
      // 1. Images.
      for (const p of images) {
        setBusy(`Uploading ${p.file.name}…`);
        if (dest === "team") {
          if (!(TEAM_UPLOAD_TYPES as readonly string[]).includes(p.file.type)) throw new Error(`${p.file.name}: only PNG, JPEG, WebP or GIF images can be shared with the team.`);
          await teamDrive.upload(p.file);
        } else if (dest === "new") {
          if (!(await openPhotoEditor(p.file))) throw new Error(`${p.file.name} couldn't be opened.`);
        } else {
          const asset = await getMediaStore().put(p.file);
          useEditor.getState().addUpload(asset);
          placeMedia(asset);
        }
        done.push(p.file.name);
      }
      // 2. The PDF.
      if (pdf) {
        if (dest === "team" && pdf.file) {
          setBusy(`Uploading ${pdf.name} to Kahani Team…`);
          await teamDrive.uploadPdf(pdf.file, req.teamFolderId ?? null);
        } else {
          if (!range?.ok) throw new Error(range?.message ?? "Pick the pages to import.");
          const r = await importPdfPages(pdf, range.pages);
          setBusy("Opening the slides…");
          await intoDesign(stem(pdf.name), r.pages, r);
        }
        done.push(pdf.name);
      }
      // 3. PowerPoint / Kanvas designs (one after another).
      for (const p of docs) {
        setBusy(`Reading ${p.file.name}…`);
        if (p.kind === "pptx") {
          const { importPptx } = await import("@/lib/pptxImport");
          const r = await importPptx(await p.file.arrayBuffer());
          if (dest === "team") throw new Error(`${p.file.name}: PowerPoint files are imported into a design (Import as new design), not stored in Kahani Team.`);
          await intoDesign(stem(p.file.name), r.pages, r);
          if (r.skippedImages) showToast(`${r.skippedImages} picture${r.skippedImages === 1 ? "" : "s"} in an unsupported format (EMF / WMF / TIFF) were skipped`);
        } else {
          const parsed = parseDocument(await p.file.text());
          if (!parsed.ok) throw new Error(`${p.file.name}: ${parsed.error}`);
          if (dest === "team") await teamDrive.saveDesign(req.teamFolderId ?? null, parsed.doc.title, parsed.doc);
          else await intoDesign(parsed.doc.title || stem(p.file.name), parsed.doc.pages, parsed.doc.size);
        }
        done.push(p.file.name);
      }
      showToast(done.length === 1 ? `Imported ${done[0]}` : `Imported ${done.length} files`);
      if (dest === "team") useWorkspaceNav.setState((s) => ({ teamListTick: s.teamListTick + 1 }));
      setBusy(null);
      closeUploadImport();
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : "Import failed.");
    }
  }

  const pdfCount = pdf?.handle.pageCount ?? 0;
  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-black/30 p-3 sm:p-4" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label="Upload & Import"
        data-upload-import=""
        onKeyDown={(e) => e.key !== "Escape" && e.stopPropagation()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) void addFiles(Array.from(e.dataTransfer.files));
        }}
        className={cx("flex max-h-[calc(100dvh-1.5rem)] w-[min(40rem,100%)] flex-col overflow-hidden rounded-2xl bg-white text-neutral-900 shadow-2xl", over && "ring-4 ring-violet-400")}
      >
        <div className="flex h-12 shrink-0 items-center gap-2 border-b border-neutral-100 px-4">
          <Upload size={18} className="text-violet-600" />
          <h2 className="flex-1 text-sm font-semibold">Upload &amp; Import</h2>
          <button type="button" aria-label="Close upload and import" onClick={close} disabled={!!busy} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100 disabled:opacity-40">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 space-y-4 overflow-y-auto p-4">
          <div className="flex flex-col items-center gap-2 rounded-xl border-2 border-dashed border-neutral-300 px-3 py-5 text-center">
            <FileUp className="text-violet-600" />
            <button type="button" data-upload-choose="" onClick={() => inputRef.current?.click()} disabled={!!busy} className="inline-flex h-10 items-center gap-2 rounded-lg bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-50">
              <Upload size={16} /> Choose files
            </button>
            <p className="text-xs text-neutral-500">or drop them here · images (PNG, JPEG, WebP, GIF, SVG ≤ 20 MB), PDF and PowerPoint (≤ 50 MB), .kanvas.json designs</p>
            <input ref={inputRef} type="file" multiple accept={UPLOAD_ACCEPT} aria-label="Choose files to upload or import" className="sr-only" tabIndex={-1} onChange={(e) => {
              const f = e.target.files;
              if (f?.length) void addFiles(Array.from(f));
              e.target.value = "";
            }} />
          </div>

          {(picked.length > 0 || pdf || pdfLoading) && (
            <ul aria-label="Files to import" className="space-y-1" data-upload-list="">
              {pdf?.teamId && (
                <li className="flex items-center gap-2 rounded-lg bg-neutral-50 px-2 py-1.5 text-sm" data-upload-item="pdf">
                  <FileText size={16} className="shrink-0 text-rose-600" />
                  <span className="min-w-0 flex-1 truncate">{pdf.name}</span>
                  <span className="rounded bg-rose-100 px-1.5 text-[11px] font-semibold text-rose-700">PDF</span>
                  <span className="text-xs text-neutral-500">Kahani Team</span>
                </li>
              )}
              {picked.map((p) => (
                <li key={p.key} className="flex items-center gap-2 rounded-lg bg-neutral-50 px-2 py-1.5 text-sm" data-upload-item={p.kind}>
                  {p.kind === "pdf" ? <FileText size={16} className="shrink-0 text-rose-600" /> : p.kind === "pptx" ? <Presentation size={16} className="shrink-0 text-orange-600" /> : <ImagePlus size={16} className="shrink-0 text-violet-600" />}
                  <span className="min-w-0 flex-1 truncate">{p.file.name}</span>
                  <span className="rounded bg-white px-1.5 text-[11px] font-semibold text-neutral-600 ring-1 ring-neutral-200">{KIND_LABEL[p.kind]}</span>
                  <button type="button" aria-label={`Remove ${p.file.name}`} disabled={!!busy} onClick={() => {
                    setPicked((all) => all.filter((x) => x.key !== p.key));
                    if (p.kind === "pdf" && pdf?.file === p.file) setPdf(null);
                  }} className="flex h-6 w-6 items-center justify-center rounded hover:bg-neutral-200">
                    <X size={13} />
                  </button>
                </li>
              ))}
              {pdfLoading && (
                <li className="flex items-center gap-2 px-2 text-xs text-neutral-500">
                  <Loader2 size={14} className="animate-spin" /> Reading the PDF…
                </li>
              )}
            </ul>
          )}
          {rejected.length > 0 && (
            <ul role="alert" className="space-y-0.5 text-xs text-red-600" data-upload-rejected="">
              {rejected.map((r, i) => (
                <li key={i}>{r}</li>
              ))}
            </ul>
          )}

          {pdf && !(dest === "team" && pdf.file) && (
            <section aria-label="PDF pages" className="space-y-2 rounded-xl border border-neutral-200 p-3" data-pdf-pages={pdfCount}>
              <p className="text-sm">
                <span className="font-medium">{pdf.name}</span> · {pdfCount} page{pdfCount === 1 ? "" : "s"}
              </p>
              <label className="flex flex-wrap items-center gap-2 text-sm">
                <span>Pages</span>
                <input
                  value={pdf.range}
                  onChange={(e) => setPdf({ ...pdf, range: e.target.value })}
                  onKeyDown={(e) => e.stopPropagation()}
                  aria-label="Pages to import"
                  aria-invalid={range ? !range.ok : undefined}
                  placeholder="e.g. 1–20"
                  className="h-9 w-40 rounded-md border border-neutral-300 px-2 outline-none focus:border-violet-500"
                />
                <button type="button" onClick={() => setPdf({ ...pdf, range: pdfCount <= 30 ? "all" : defaultPageRange(pdfCount) })} className="h-8 rounded-full border border-neutral-300 px-3 text-xs hover:bg-neutral-50">
                  {pdfCount <= 30 ? "All" : "First 20"}
                </button>
              </label>
              {pdfCount > 20 && (
                <div role="group" aria-label="Page batches" className="flex flex-wrap gap-1.5">
                  {pageBatches(pdfCount).map((b) => (
                    <button key={b} type="button" aria-pressed={pdf.range === b} onClick={() => setPdf({ ...pdf, range: b })} className={cx("h-7 rounded-full border px-2.5 text-xs", pdf.range === b ? "border-violet-600 bg-violet-50 text-violet-700" : "border-neutral-200 hover:bg-neutral-50")}>
                      {b}
                    </button>
                  ))}
                </div>
              )}
              <p className={cx("text-xs", range && !range.ok ? "text-red-600" : "text-neutral-500")} data-pdf-range-status="">
                {range ? (range.ok ? `${range.pages.length} page${range.pages.length === 1 ? "" : "s"} (${range.label}) → ${range.pages.length} editable slide${range.pages.length === 1 ? "" : "s"}. Up to 30 pages per import.` : range.message) : ""}
              </p>
              {range?.ok && <PdfThumbs handle={pdf.handle} pages={range.pages} />}
            </section>
          )}

          {!nothing && (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs font-semibold uppercase tracking-wide text-neutral-500">Destination</legend>
              {destOptions.map((d) => (
                <label key={d} className={cx("flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm", dest === d ? "border-violet-500 bg-violet-50" : "border-neutral-200 hover:bg-neutral-50")}>
                  <input type="radio" name="upload-dest" value={d} checked={dest === d} onChange={() => setDest(d)} disabled={d === "team" && !signedIn} />
                  <span className="flex-1">{DEST_LABEL[d]}</span>
                  {d === "team" && !signedIn && <span className="text-xs text-neutral-500">Sign in first</span>}
                </label>
              ))}
            </fieldset>
          )}
          <p role="alert" className="min-h-4 text-sm text-red-600">
            {error}
          </p>
        </div>
        <div className="flex shrink-0 items-center justify-end gap-2 border-t border-neutral-100 px-4 py-3">
          {busy && (
            <span className="mr-auto flex min-w-0 items-center gap-1.5 truncate text-xs text-neutral-600" role="status" data-upload-progress="">
              <Loader2 size={14} className="shrink-0 animate-spin" /> {busy}
            </span>
          )}
          <button type="button" onClick={close} disabled={!!busy} className="h-9 rounded-lg px-3 text-sm hover:bg-neutral-100 disabled:opacity-40">
            Cancel
          </button>
          <button type="button" data-upload-run="" onClick={() => void run()} disabled={!!busy || nothing || pdfLoading || (!!pdf && !(dest === "team" && pdf.file) && !range?.ok)} className="h-9 rounded-lg bg-violet-600 px-4 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40">
            {dest === "team" ? "Upload" : "Import"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default UploadImportModal;
