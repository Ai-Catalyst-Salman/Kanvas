"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CloudUpload,
  ChevronDown,
  Download,
  Eye,
  FileArchive,
  FileImage,
  FileJson,
  FileText,
  FileUp,
  Film,
  Link2,
  PenTool,
  Loader2,
  Play,
  Presentation as PptIcon,
  Share2,
} from "lucide-react";
import { create } from "zustand";
import { useEditor } from "@/store/editor";
import { describePages } from "@/lib/exportFormats";
import { writePreviewSnapshot } from "@/lib/viewSource";
import type { ExportFormat, ExportProgress, PdfPreset } from "@/lib/export";
import { reportActivity } from "@/lib/activity";
import { DEFAULT_GIF, GIF_FPS, GIF_HOLD_MAX, GIF_HOLD_MIN, GIF_MAX_FRAMES, GIF_WIDTHS, planGif } from "@/lib/gifExport";
import { creditLine } from "@/lib/stock";
import type { MediaCredit } from "@/lib/schema";
import { CUSTOM_WIDTH_MAX, CUSTOM_WIDTH_MIN, EXPORT_SCALES, PNG_QUALITIES, describeOutput, jpgQuality, scaleForWidth, type PngQuality } from "@/lib/imageQuality";
import { ScaledPage } from "./PageView";
import { cx } from "./ui";
import { importDocumentFromFile } from "./docActions";
import { useDrive } from "@/store/drive";
import { COMPANY_EMAIL_ONLY_MESSAGE, isAllowedWorkspaceEmail, viewUrl } from "@/lib/drive/config";
import { OWNER_ONLY_SHARE_NOTE, activeRoleOf } from "@/lib/drive/rbac";
import { describeDriveError, type DrivePermission } from "@/lib/drive/client";
import { EMAIL, addPerson, ensureSavedForSharing, lastExportFolder, listPermissions, notifyShareEmail, removePermission, saveExportToDrive, setLinkAccess, type FolderRef, type ShareEmailOutcome } from "./drive/driveRuntime";
import { driveFileUrl, driveFolderUrl, type DriveExportKind } from "@/lib/drive/config";
import { DriveFolderPicker } from "./drive/DriveFolderPicker";
import { exportFilename, sanitizeFilename } from "@/lib/security";

/**
 * Share popover + Download panel (parity spec batch 4 §2–3, §5.1–5.2).
 * ≈440 px dialog right-aligned under the top-bar Share button. The main view
 * has a view-only link and an action grid; Download has a File type listbox,
 * per-format options, a page selector and a progress bar with Cancel.
 */

type View = "main" | "download";

const FORMATS: { id: ExportFormat; label: string; desc: string; badge?: string; Icon: typeof FileText }[] = [
  { id: "pdf", label: "PDF", desc: "Best for sending and printing", badge: "Suggested", Icon: FileText },
  { id: "pptx", label: "PPTX", desc: "Editable PowerPoint / Keynote deck", Icon: PptIcon },
  { id: "png", label: "PNG", desc: "Sharp graphics, optional transparency", Icon: FileImage },
  { id: "jpg", label: "JPG", desc: "Small photos for sharing", Icon: FileImage },
  { id: "svg", label: "SVG", desc: "Vector graphics: sharp at any size, editable text", Icon: PenTool },
  { id: "gif", label: "GIF", desc: "Animated slides as a short looping clip", Icon: Film },
  { id: "json", label: "JSON", desc: "Editable Kanvas backup of the whole design", Icon: FileJson },
];

function useDismiss(ref: React.RefObject<HTMLElement | null>, open: boolean, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [ref, open, close]);
}

// ---------------------------------------------------------------- top-bar trigger

/** Batch 34: File › Download opens the Download panel directly (a request counter the button follows). */
const useShareRequest = create<{ n: number }>(() => ({ n: 0 }));
export const openDownloadPanel = () => useShareRequest.setState((s) => ({ n: s.n + 1 }));

export function ShareButton() {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<View>("main");
  const [format, setFormat] = useState<ExportFormat>("pdf");
  useEffect(
    () =>
      useShareRequest.subscribe(() => {
        setView("download");
        setOpen(true);
      }),
    [],
  );
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useDismiss(ref, open, () => {
    if (!busy) setOpen(false);
  });
  useEffect(() => {
    if (open) panelRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  }, [open, view]);

  return (
    <div ref={ref} className="relative">
      <button
        role="menuitem"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Share"
        data-kv-share=""
        onClick={() => {
          setOpen((o) => !o);
          setView("main");
        }}
        className="inline-flex h-9 items-center gap-1.5 rounded-md bg-white px-3 text-sm font-medium text-violet-700 hover:bg-violet-50"
      >
        <Share2 size={16} /> <span className="kv-label">Share</span>
      </button>
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={view === "main" ? "Share design" : "Download"}
          // Keep editor shortcuts (arrows nudge, Delete…) out of the popover; Esc still dismisses.
          onKeyDown={(e) => {
            if (e.key !== "Escape") e.stopPropagation();
          }}
          data-kv-popover=""
          className="absolute right-0 top-full z-[60] mt-2 flex max-h-[calc(100dvh-72px)] w-[440px] flex-col overflow-hidden rounded-xl border border-neutral-200 bg-white text-neutral-900 shadow-2xl"
        >
          {view === "main" ? (
            <ShareMain
              onDownload={(f) => {
                if (f) setFormat(f);
                setView("download");
              }}
              onClose={() => setOpen(false)}
            />
          ) : (
            <DownloadView format={format} setFormat={setFormat} onBack={() => setView("main")} onBusy={setBusy} />
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- main view

/**
 * Batch 23 / 25: the Share status once the person has been emailed (their address is already in
 * the list above, so it isn't repeated): Kanvas's branded email, or Drive's own email when the
 * server has no SMTP (Batch 25), or why no email went out.
 */
export function shareEmailStatus(added: string, r: ShareEmailOutcome): string {
  if (r === "sent") return `${added} · Email sent.`;
  if (r === "drive") return `${added} · Notification email sent via Google Drive.`;
  if (r === "not_configured") return `${added} (email not configured yet — copy the link above).`;
  return `${added} (Kanvas email failed — copy the link above).`;
}

/**
 * Batch 5: Drive sharing for the open design. People (Can view / Can edit,
 * notified by Google), General access (Restricted / Anyone with the link can
 * view) and removal, all as Drive permissions on the design file. The design
 * is saved first, so the link always opens the latest version.
 */
function DriveShare() {
  const [fileId, setFileId] = useState<string | null>(null);
  const [perms, setPerms] = useState<DrivePermission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"reader" | "writer">("reader");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  /** Batch 23: the newest status owner; a late email result never overwrites a newer action's message. */
  const doneSeq = useRef(0);
  useEffect(() => {
    let alive = true;
    ensureSavedForSharing()
      .then(async (id) => {
        const p = await listPermissions(id);
        if (!alive) return;
        setFileId(id);
        setPerms(p);
      })
      .catch((e) => alive && setError(describeDriveError(e)));
    return () => {
      alive = false;
    };
  }, []);
  /** Batch 19: every change is a Drive Permissions call; the list is re-read from Drive afterwards. */
  const act = async (fn: (id: string) => Promise<unknown>, ok?: string) => {
    if (!fileId) return false;
    setBusy(true);
    setError(null);
    setDone(null);
    doneSeq.current++;
    try {
      await fn(fileId);
      setPerms(await listPermissions(fileId));
      if (ok) setDone(ok);
      return true;
    } catch (e) {
      setError(describeDriveError(e));
      return false;
    } finally {
      setBusy(false);
    }
  };
  // Batch 20: only @kahanievents.in company addresses can be added (checked again in addPerson / createPermission).
  const typed = email.trim();
  const external = EMAIL.test(typed) && !isAllowedWorkspaceEmail(typed.toLowerCase());
  // Batch 21: only the owner manages sharing (add / remove people, General access). Editors and viewers see a read-only list.
  const owner = useDrive((s) => activeRoleOf(s)) === "owner";
  const anyone = !!perms?.some((p) => p.type === "anyone");
  const people = (perms ?? []).filter((p) => p.type === "user" || p.type === "group");
  return (
    <section aria-label="Share with people" className="mt-4 space-y-3" data-drive-share={fileId ?? ""}>
      {owner && (
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const who = email.trim().toLowerCase();
          if (!isAllowedWorkspaceEmail(who)) return; // the inline message below is already shown; nothing is sent to Drive
          // Batch 23 / 25: one email, always. SMTP on the server: Drive's email is off and the branded Kanvas
          // email is sent after the share, without blocking it. No SMTP: Drive sends its own email with the Kanvas link.
          const added = `Added as ${role === "writer" ? "Can edit" : "Can view"}`;
          const id = fileId;
          let via: "kanvas" | "drive" = "kanvas";
          void act(async (fid) => {
            via = (await addPerson(fid, who, role)).emailVia;
          }, `${added} · Sending email…`).then((ok) => {
            if (!ok || !id) return;
            setEmail("");
            if (via === "drive") {
              setDone(shareEmailStatus(added, "drive"));
              return;
            }
            const seq = doneSeq.current;
            void notifyShareEmail(id, who, role, useEditor.getState().doc.title).then((r) => seq === doneSeq.current && setDone(shareEmailStatus(added, r)));
          });
        }}
      >
        <input
          type="email"
          aria-label="Add people by email"
          placeholder="Add people by email"
          value={email}
          maxLength={254}
          aria-invalid={external || undefined}
          aria-describedby={external ? "share-company-only" : undefined}
          onChange={(e) => setEmail(e.target.value)}
          className="h-10 min-w-0 flex-1 rounded-lg border border-neutral-300 px-3 text-sm outline-none focus:border-violet-500"
        />
        <select aria-label="Permission for new people" value={role} onChange={(e) => setRole(e.target.value as "reader" | "writer")} className="h-10 rounded-lg border border-neutral-300 px-2 text-sm">
          <option value="reader">Can view</option>
          <option value="writer">Can edit</option>
        </select>
        <button type="submit" disabled={busy || !fileId || !EMAIL.test(typed) || external} className="h-10 rounded-lg bg-violet-600 px-3 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40">
          Share
        </button>
      </form>
      )}
      {owner && external && (
        <p id="share-company-only" role="alert" data-share-domain-error="" className="text-xs text-red-700">
          {COMPANY_EMAIL_ONLY_MESSAGE}
        </p>
      )}
      <ul aria-label="People with access" className="max-h-40 min-h-10 space-y-1 overflow-y-auto">
        {!perms && !error && <li className="flex h-10 items-center gap-2 text-sm text-neutral-500"><Loader2 size={14} className="animate-spin" /> Saving to Drive and loading access…</li>}
        {people.map((p) => (
          <li key={p.id} className="flex h-10 items-center gap-2 text-sm">
            <span className="min-w-0 flex-1">
              <span className="block truncate">{p.displayName || p.emailAddress}</span>
              {p.displayName && p.emailAddress && <span className="block truncate text-xs text-neutral-500">{p.emailAddress}</span>}
            </span>
            <span className="text-xs text-neutral-600">{p.role === "owner" ? "Owner" : p.role === "writer" ? "Can edit" : p.role === "commenter" ? "Can comment" : "Can view"}</span>
            {owner && p.role !== "owner" && (
              <button type="button" aria-label={`Remove ${p.emailAddress ?? p.displayName}`} disabled={busy} onClick={() => void act((id) => removePermission(id, p.id))} className="h-7 rounded-md px-2 text-xs text-red-700 hover:bg-red-50 disabled:opacity-40">
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {owner ? (
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="font-medium">General access</span>
        <select
          aria-label="General access"
          value={anyone ? "anyone" : "restricted"}
          disabled={busy || !perms}
          onChange={(e) => {
            const on = e.target.value === "anyone";
            void act((id) => setLinkAccess(id, on, perms ?? []), on ? "Anyone with the link can now view this design (no sign-in needed)." : "Restricted: only the people added can open it.");
          }}
          className="h-9 rounded-lg border border-neutral-300 px-2 text-sm"
        >
          <option value="restricted">Restricted: only people added</option>
          <option value="anyone">Anyone with the link can view</option>
        </select>
      </label>
      ) : (
        <>
          <p data-share-access-readonly="" className="flex items-center justify-between gap-3 text-sm">
            <span className="font-medium">General access</span>
            <span className="text-neutral-600">{!perms ? "…" : anyone ? "Anyone with the link can view" : "Restricted: only people added"}</span>
          </p>
          <p role="note" data-share-owner-only="" className="rounded-lg bg-neutral-100 px-3 py-2 text-xs text-neutral-700">
            {OWNER_ONLY_SHARE_NOTE}
          </p>
        </>
      )}
      <p role="alert" className="min-h-4 text-xs text-red-600">
        {error}
      </p>
      {done && (
        <p role="status" data-share-done="" className="text-xs text-emerald-700">
          {done}
        </p>
      )}
    </section>
  );
}

function ShareMain({ onDownload, onClose }: { onDownload: (f?: ExportFormat) => void; onClose: () => void }) {
  const [copied, setCopied] = useState<string | null>(null);
  // Batch 19: the button itself says "Copied!" for 2 s.
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(flashTimer.current), []);
  const driveStatus = useDrive((s) => s.status);
  const onDrive = driveStatus === "signedIn";
  /** Signed in: the Drive /view/<fileId> link (saved first). Otherwise the same-browser preview snapshot. */
  const linkUrl = async () => (onDrive ? viewUrl(await ensureSavedForSharing()) : writePreviewSnapshot(useEditor.getState().doc));
  const copy = async () => {
    let url: string;
    try {
      url = await linkUrl();
    } catch (e) {
      setCopied(describeDriveError(e));
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setCopied("Copied!");
      setFlash(true);
      clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(false), 2000);
    } catch {
      setCopied(url);
    }
  };
  const tiles: { label: string; Icon: typeof FileText; onClick: () => void; tone: string }[] = [
    { label: "Download", Icon: Download, onClick: () => onDownload(), tone: "bg-neutral-100 text-neutral-800" },
    {
      label: "Present",
      Icon: Play,
      onClick: () => {
        onClose();
        useEditor.getState().setPresenting(true);
      },
      tone: "bg-orange-500 text-white",
    },
    {
      label: "View-only link",
      Icon: Eye,
      onClick: () => {
        if (!onDrive) {
          window.open(writePreviewSnapshot(useEditor.getState().doc), "_blank", "noopener");
          return;
        }
        // Drive: open the tab synchronously (popup blockers), then point it at the saved file's link.
        const w = window.open("about:blank", "_blank");
        if (w) w.opener = null;
        linkUrl()
          .then((url) => (w ? w.location.replace(url) : window.open(url, "_blank", "noopener")))
          .catch((e) => {
            w?.close();
            setCopied(describeDriveError(e));
          });
      },
      tone: "bg-neutral-100 text-neutral-800",
    },
    { label: "PowerPoint", Icon: PptIcon, onClick: () => onDownload("pptx"), tone: "bg-red-600 text-white" },
    { label: "Backup JSON", Icon: FileArchive, onClick: () => onDownload("json"), tone: "bg-neutral-100 text-neutral-800" },
    {
      label: "Import JSON",
      Icon: FileUp,
      onClick: () => {
        onClose();
        const { doc } = useEditor.getState();
        if (!doc.pages.some((p) => p.elements.length) || confirm("Replace the current design? Back it up as JSON first if you want to keep it.")) void importDocumentFromFile();
      },
      tone: "bg-neutral-100 text-neutral-800",
    },
  ];
  return (
    <div className="overflow-y-auto px-6 pb-6 pt-5">
      <h2 className="text-lg font-semibold">Share design</h2>
      <p className="mt-4 text-sm font-medium">View-only link</p>
      <p className="mt-1 text-xs text-neutral-500">
        {onDrive
          ? "Opens a clean, read-only view of the design saved in your Google Drive. People you add below, or anyone with the link if you allow it, can open it."
          : "Opens a clean, read-only preview of the current design. Sign in with Google to share it with other people; until then the link works in this browser only."}
      </p>
      <button
        type="button"
        data-autofocus
        onClick={() => void copy()}
        className="mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700"
      >
        {flash ? <Check size={16} /> : <Link2 size={16} />} {flash ? "Copied!" : "Copy view-only link"}
      </button>
      <p role="status" className="mt-1 min-h-4 break-all text-xs text-emerald-700">
        {copied}
      </p>
      {onDrive && <DriveShare />}
      <div className="my-4 h-px bg-neutral-200" />
      <div className="grid grid-cols-4 gap-x-2 gap-y-4">
        {tiles.map(({ label, Icon, onClick, tone }) => (
          <button key={label} type="button" onClick={onClick} className="group flex flex-col items-center gap-1.5 text-center text-xs text-neutral-700">
            <span className={cx("flex h-14 w-14 items-center justify-center rounded-full transition group-hover:brightness-95", tone)}>
              <Icon size={22} />
            </span>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- download view

function FileTypeSelect({ value, onChange }: { value: ExportFormat; onChange: (f: ExportFormat) => void }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const current = FORMATS.find((f) => f.id === value)!;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [open]);
  const choose = (i: number) => {
    onChange(FORMATS[i].id);
    setOpen(false);
  };
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        role="combobox"
        aria-label="File type"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listId}
        data-autofocus
        onClick={() => {
          setActive(FORMATS.findIndex((f) => f.id === value));
          setOpen((o) => !o);
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setActive(FORMATS.findIndex((f) => f.id === value));
            setOpen(true);
          } else if (open && e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(FORMATS.length - 1, a + 1));
          } else if (open && e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (open && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            choose(active);
          } else if (open && e.key === "Escape") {
            e.stopPropagation();
            e.nativeEvent.stopImmediatePropagation();
            setOpen(false);
          }
        }}
        className={cx(
          "flex h-11 w-full items-center gap-2 rounded-lg border px-3 text-left text-sm",
          open ? "border-violet-600 ring-2 ring-violet-200" : "border-neutral-300 hover:border-neutral-400",
        )}
      >
        <current.Icon size={18} className="text-neutral-600" />
        <span className="font-medium">{current.label}</span>
        {current.badge && <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{current.badge}</span>}
        <ChevronDown size={16} className="ml-auto text-neutral-500" />
      </button>
      {open && (
        <ul id={listId} role="listbox" aria-label="File type" className="absolute left-0 right-0 top-full z-10 mt-1 rounded-xl border border-neutral-200 bg-white py-1 shadow-xl">
          {FORMATS.map((f, i) => (
            <li
              key={f.id}
              role="option"
              aria-selected={f.id === value}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(i)}
              className={cx("flex cursor-pointer items-center gap-3 px-3 py-2.5", i === active && "bg-neutral-100")}
            >
              <f.Icon size={18} className="shrink-0 text-neutral-600" />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm">
                  {f.label}
                  {f.badge && <span className="rounded bg-violet-600 px-1.5 py-0.5 text-[10px] font-semibold text-white">{f.badge}</span>}
                </span>
                <span className="block text-xs text-neutral-500">{f.desc}</span>
              </span>
              {f.id === value && <Check size={16} className="text-neutral-800" />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function PageSelector({ selected, onChange }: { selected: number[]; onChange: (s: number[]) => void }) {
  const pages = useEditor((s) => s.doc.pages);
  const size = useEditor((s) => s.doc.size);
  const [open, setOpen] = useState(false);
  const all = selected.length === pages.length;
  const toggle = (i: number) => onChange(selected.includes(i) ? selected.filter((x) => x !== i) : [...selected, i].sort((a, b) => a - b));
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">Select pages</p>
      <button
        type="button"
        aria-label="Select pages"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex h-11 w-full items-center rounded-lg border border-neutral-300 px-3 text-left text-sm hover:border-neutral-400"
      >
        {describePages(selected, pages.length)}
        <ChevronDown size={16} className={cx("ml-auto text-neutral-500 transition", open && "rotate-180")} />
      </button>
      {open && (
        <div role="group" aria-label="Pages to download" className="mt-1 max-h-64 overflow-y-auto rounded-lg border border-neutral-200 p-1">
          <label className="flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-neutral-50">
            <input type="checkbox" checked={all} onChange={() => onChange(all ? [] : pages.map((_, i) => i))} className="h-4 w-4 accent-violet-600" />
            All pages ({pages.length})
          </label>
          {pages.map((p, i) => (
            <label key={p.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-neutral-50">
              <input type="checkbox" checked={selected.includes(i)} onChange={() => toggle(i)} className="h-4 w-4 accent-violet-600" aria-label={`Page ${i + 1}`} />
              <span className="overflow-hidden rounded border border-neutral-200">
                <ScaledPage page={p} width={size.width} height={size.height} boxWidth={56} />
              </span>
              <span className="truncate">
                {i + 1}
                {p.title ? `. ${p.title}` : ""}
              </span>
            </label>
          ))}
          <button type="button" onClick={() => setOpen(false)} className="mt-1 w-full rounded-md bg-neutral-100 py-1.5 text-sm font-medium hover:bg-neutral-200">
            Done
          </button>
        </div>
      )}
    </div>
  );
}

function Range({ label, value, min, max, step, onChange, display }: { label: string; value: number; min: number; max: number; step: number; onChange: (v: number) => void; display: string }) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-neutral-600">{display}</span>
      </div>
      <input type="range" aria-label={label} min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-violet-600" />
    </div>
  );
}

/**
 * Batch 4F: fixed-height segmented radio group (1×/2×/3×, PNG quality).
 * Its height never depends on the selection, so switching causes no layout shift.
 */
function ChoiceGroup({ label, value, options, onChange, hint }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (v: string) => void; hint?: string }) {
  const id = useId();
  return (
    <div>
      <div className="mb-1.5 flex h-5 items-center justify-between text-sm">
        <span className="font-medium" id={id}>
          {label}
        </span>
        {hint && <span className="truncate pl-2 text-xs tabular-nums text-neutral-600">{hint}</span>}
      </div>
      <div
        role="radiogroup"
        aria-labelledby={id}
        className="grid h-10 gap-1 rounded-lg bg-neutral-100 p-1"
        style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
          e.preventDefault();
          const i = options.findIndex((o) => o.value === value);
          const next = options[(i + (e.key === "ArrowRight" ? 1 : options.length - 1)) % options.length];
          onChange(next.value);
          (e.currentTarget.querySelector(`[data-value="${next.value}"]`) as HTMLElement | null)?.focus();
        }}
      >
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-value={o.value}
            aria-checked={value === o.value}
            tabIndex={value === o.value ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cx("rounded-md text-sm font-medium", value === o.value ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900")}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function Switch({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-neutral-500">{hint}</span>}
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={cx("relative h-6 w-11 shrink-0 rounded-full transition", checked ? "bg-violet-600" : "bg-neutral-300")}
      >
        <span className={cx("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all", checked ? "left-[22px]" : "left-0.5")} />
      </button>
    </div>
  );
}

export function DownloadView({ format, setFormat, onBack, onBusy }: { format: ExportFormat; setFormat: (f: ExportFormat) => void; onBack: () => void; onBusy: (b: boolean) => void }) {
  const pageCount = useEditor((s) => s.doc.pages.length);
  const size = useEditor((s) => s.doc.size);
  const [pages, setPages] = useState<number[]>(() => Array.from({ length: useEditor.getState().doc.pages.length }, (_, i) => i));
  // Batch 8: 1× (exact canvas size) by default; 2× / 3× or a custom width (aspect locked). Never below the canvas size unless asked.
  const [sizeMode, setSizeMode] = useState<"1" | "2" | "3" | "custom">("1");
  const [customWidth, setCustomWidth] = useState<number>(() => Math.round(useEditor.getState().doc.size.width));
  const [quality, setQuality] = useState(85);
  const [pngQuality, setPngQuality] = useState<PngQuality>("best");
  const [transparent, setTransparent] = useState(false);
  const [preset, setPreset] = useState<PdfPreset>("compressed");
  const [gifWidth, setGifWidth] = useState<number>(DEFAULT_GIF.width);
  const [gifFps, setGifFps] = useState<number>(DEFAULT_GIF.fps);
  const [gifHold, setGifHold] = useState(DEFAULT_GIF.hold);
  const [gifLoop, setGifLoop] = useState(true);
  const [progress, setProgress] = useState<ExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);
  const [driveLink, setDriveLink] = useState<string | null>(null);
  const [folderLink, setFolderLink] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [driveName, setDriveName] = useState(() => sanitizeFilename(useEditor.getState().doc.title || "design"));
  const abort = useRef<AbortController | null>(null);
  const scale = sizeMode === "custom" ? scaleForWidth(size.width, customWidth || size.width) : Number(sizeMode);
  // Batch 7E / 8: PPTX / PDF / PNG / JPG / SVG can also be saved to a chosen Google Drive folder as real files (the editable project keeps auto-saving separately).
  const signedIn = useDrive((s) => s.status === "signedIn");
  const toDrive = signedIn && (format === "pptx" || format === "pdf" || format === "png" || format === "jpg" || format === "svg");

  // Keep the selection valid when pages are added/removed while open.
  const validPages = useMemo(() => pages.filter((i) => i < pageCount), [pages, pageCount]);

  const run = async (target: "download" | "drive" = "download", folder?: FolderRef) => {
    setError(null);
    setDoneMsg(null);
    setDriveLink(null);
    setFolderLink(null);
    const ctrl = new AbortController();
    abort.current = ctrl;
    onBusy(true);
    setProgress({ done: 0, total: Math.max(1, validPages.length), label: "Preparing…" });
    try {
      const { exportDesign, downloadBlob } = await import("@/lib/export");
      const res = await exportDesign(
        useEditor.getState().doc,
        {
          format,
          pages: validPages,
          scale: format === "svg" ? 1 : scale,
          quality: jpgQuality(quality),
          pngQuality,
          transparent,
          pdfPreset: preset,
          gif: { width: gifWidth, fps: gifFps, hold: gifHold, loop: gifLoop },
        },
        { onProgress: setProgress, signal: ctrl.signal },
      );
      const title = useEditor.getState().doc.title;
      if (target === "drive") {
        const kind: DriveExportKind = /\.zip$/i.test(res.filename) ? "zip" : (format as DriveExportKind);
        setProgress({ done: 1, total: 1, label: `Saving to ${folder?.name ?? "Google Drive"}…` });
        const { file, folderId } = await saveExportToDrive({ filename: exportFilename(driveName || "design", kind), kind, content: res.blob, folder });
        reportActivity("design_exported", title, { format });
        setDoneMsg(`Saved ${file.name} to ${folder?.name ?? "Google Drive"} (${formatBytes(res.blob.size)})`);
        setDriveLink(driveFileUrl(file.id));
        setFolderLink(driveFolderUrl(folderId));
        setPicking(false);
      } else {
        downloadBlob(res.filename, res.blob);
        reportActivity("design_exported", title, { format });
        setDoneMsg(`Downloaded ${res.filename} (${formatBytes(res.blob.size)})`);
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError") setError(target === "drive" ? `Not saved to Drive: ${describeDriveError(e)}` : (e as Error).message || "Export failed.");
    } finally {
      setProgress(null);
      abort.current = null;
      onBusy(false);
    }
  };

  const busy = progress !== null;
  // Batch 8: exact output size from the document model (never the editor zoom or the screen's pixel ratio).
  const gifPlan = format === "gif" ? planGif(validPages.map((i) => useEditor.getState().doc.pages[i]).filter(Boolean), size, { width: gifWidth, fps: gifFps, hold: gifHold, loop: gifLoop }) : null;
  const output = describeOutput(format, size, format === "svg" ? 1 : scale, gifPlan ?? undefined);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-neutral-200 px-3 py-3">
        <button type="button" aria-label="Back" disabled={busy} onClick={onBack} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100 disabled:opacity-40">
          <ArrowLeft size={18} />
        </button>
        <h2 className="text-base font-semibold">Download</h2>
      </div>
      <form
        className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void run();
        }}
        aria-label="Download options"
      >
        <div>
          <p className="mb-1.5 text-sm font-medium">File type</p>
          <FileTypeSelect value={format} onChange={setFormat} />
        </div>

        {format === "pdf" && (
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">File size</legend>
            <div role="radiogroup" aria-label="File size" className="grid grid-cols-2 gap-2">
              {(["compressed", "print"] as const).map((p) => (
                <PresetCard key={p} id={p} checked={preset === p} onSelect={() => setPreset(p)} />
              ))}
            </div>
          </fieldset>
        )}

        {(format === "png" || format === "jpg") && (
          <>
            <ChoiceGroup
              label="Size"
              value={sizeMode}
              onChange={(v) => setSizeMode(v as typeof sizeMode)}
              options={[...EXPORT_SCALES.map((s) => ({ value: String(s), label: s === 1 ? "1× Exact" : s === 2 ? "2× Crisp" : "3× Print" })), { value: "custom", label: "Custom" }]}
            />
            {sizeMode === "custom" && (
              <label className="flex items-center gap-2 text-sm">
                Width
                <input
                  type="number"
                  aria-label="Custom width in pixels"
                  min={CUSTOM_WIDTH_MIN}
                  max={CUSTOM_WIDTH_MAX}
                  value={customWidth}
                  onChange={(e) => setCustomWidth(Number(e.target.value))}
                  className="h-8 w-24 rounded-md border border-neutral-300 px-2 text-sm outline-none focus:border-violet-500"
                />
                px <span className="text-xs text-neutral-500">(height follows the canvas aspect ratio)</span>
              </label>
            )}
            {format === "jpg" && <Range label="Quality" min={10} max={100} step={1} value={quality} onChange={setQuality} display={`${quality}`} />}
            {format === "png" && (
              <ChoiceGroup
                label="PNG quality"
                value={pngQuality}
                onChange={(v) => setPngQuality(v as PngQuality)}
                options={(Object.keys(PNG_QUALITIES) as PngQuality[]).map((q) => ({ value: q, label: PNG_QUALITIES[q].label }))}
                hint={PNG_QUALITIES[pngQuality].hint}
              />
            )}
            {format === "png" && <Switch label="Transparent background" checked={transparent} onChange={setTransparent} hint="Removes the page background colour" />}
          </>
        )}

        {format === "svg" && (
          <>
            <Switch label="Transparent background" checked={transparent} onChange={setTransparent} hint="Leaves out the page background" />
            <p className="rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600">
              Shapes, icons, charts, tables and drawings stay vectors, and text stays real, selectable text with its fonts embedded. Photos are embedded; shadows, text effects and
              colour-adjusted images are embedded as sharp pictures. Several pages download as a .zip of SVG files.
            </p>
          </>
        )}

        {format === "gif" && <GifOptions pages={validPages} width={gifWidth} setWidth={setGifWidth} fps={gifFps} setFps={setGifFps} hold={gifHold} setHold={setGifHold} loop={gifLoop} setLoop={setGifLoop} />}

        {format === "pptx" && (
          <p className="rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600">
            Text boxes and basic shapes stay editable in PowerPoint and Keynote. Images, frames, drawings, gradients and curved or styled text are placed as high-resolution pictures. Page notes become speaker notes.
          </p>
        )}
        {format === "json" && <p className="rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600">A complete, editable backup of every page. Import it again from Share → Import JSON or File → Import JSON.</p>}

        {output && (
          <p data-output-size="" className="rounded-lg bg-violet-50 px-3 py-2 text-xs font-medium text-violet-900">
            {output}
          </p>
        )}

        {format !== "json" && pageCount > 1 && <PageSelector selected={validPages} onChange={setPages} />}
        {format !== "json" && <MediaCredits pages={validPages} />}

        {error && (
          <p role="alert" className="text-sm text-red-600">
            {error}
          </p>
        )}
        {doneMsg && (
          <p role="status" className="text-sm text-emerald-700">
            {doneMsg}
            {driveLink && (
              <>
                {" "}
                <a href={driveLink} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                  Open file in Drive
                </a>
              </>
            )}
            {folderLink && (
              <>
                {" · "}
                <a href={folderLink} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
                  Open folder
                </a>
              </>
            )}
          </p>
        )}
      </form>
      <div className="border-t border-neutral-200 px-6 py-4">
        {busy ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs text-neutral-600">
              <span className="inline-flex items-center gap-1.5">
                <Loader2 size={14} className="animate-spin" /> {progress.label}
              </span>
              <button type="button" onClick={() => abort.current?.abort()} className="rounded px-2 py-0.5 font-medium text-neutral-700 hover:bg-neutral-100">
                Cancel
              </button>
            </div>
            <div
              role="progressbar"
              aria-label="Export progress"
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              aria-valuetext={progress.label}
              className="h-2 overflow-hidden rounded-full bg-neutral-200"
            >
              <div className="h-full rounded-full bg-violet-600 transition-all" style={{ width: `${Math.max(4, (progress.done / progress.total) * 100)}%` }} />
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={format !== "json" && validPages.length === 0}
            onClick={() => void run()}
            className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
          >
            <Download size={16} /> Download
          </button>
        )}
        {toDrive && !busy && (
          <button
            type="button"
            disabled={validPages.length === 0}
            onClick={() => setPicking(true)}
            title={`Choose a Google Drive folder for a real .${format} file. Your editable Kanvas design keeps saving separately.`}
            className="mt-2 flex h-10 w-full items-center justify-center gap-2 rounded-lg border border-neutral-300 text-sm font-medium hover:bg-neutral-50 disabled:opacity-50"
          >
            <CloudUpload size={16} /> Save to Google Drive
          </button>
        )}
      </div>
      {picking && (
        <DriveFolderPicker
          title={`Save .${format} to Google Drive`}
          initial={lastExportFolder() ?? (useDrive.getState().folderId && useDrive.getState().folderName ? { id: useDrive.getState().folderId!, name: useDrive.getState().folderName! } : null)}
          confirmLabel="Save here"
          busy={busy}
          error={error}
          onCancel={() => setPicking(false)}
          onConfirm={({ folder }) => void run("drive", folder)}
        >
          <label className="block text-xs text-neutral-600">
            File name
            <span className="mt-1 flex items-center gap-1">
              <input
                aria-label="Drive file name"
                value={driveName}
                maxLength={180}
                onChange={(e) => setDriveName(e.target.value)}
                className="h-9 min-w-0 flex-1 rounded-md border border-neutral-300 px-2 text-sm text-neutral-900 outline-none focus:border-violet-500"
              />
              <span className="text-sm text-neutral-500">.{format}</span>
            </span>
          </label>
          {output && <p className="text-xs text-neutral-600" data-picker-output="">{output}</p>}
          {progress && <p className="text-xs text-neutral-600">{progress.label}</p>}
        </DriveFolderPicker>
      )}
    </div>
  );
}

function Segmented<T extends number>({ label, options, value, onChange, render }: { label: string; options: readonly T[]; value: T; onChange: (v: T) => void; render: (v: T) => string }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-medium">{label}</p>
      <div role="radiogroup" aria-label={label} className="grid gap-1 rounded-lg bg-neutral-100 p-1" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
        {options.map((o) => (
          <button
            key={o}
            type="button"
            role="radio"
            aria-checked={o === value}
            onClick={() => onChange(o)}
            className={cx("rounded-md py-1.5 text-xs", o === value ? "bg-white font-semibold shadow-sm" : "text-neutral-600 hover:text-neutral-900")}
          >
            {render(o)}
          </button>
        ))}
      </div>
    </div>
  );
}

function GifOptions(props: {
  pages: number[];
  width: number;
  setWidth: (n: number) => void;
  fps: number;
  setFps: (n: number) => void;
  hold: number;
  setHold: (n: number) => void;
  loop: boolean;
  setLoop: (b: boolean) => void;
}) {
  const doc = useEditor((s) => s.doc);
  const plan = useMemo(
    () => planGif(props.pages.map((i) => doc.pages[i]).filter(Boolean), doc.size, { width: props.width, fps: props.fps, hold: props.hold, loop: props.loop }),
    [doc, props.pages, props.width, props.fps, props.hold, props.loop],
  );
  return (
    <>
      <Segmented label="Width" options={GIF_WIDTHS} value={props.width as (typeof GIF_WIDTHS)[number]} onChange={props.setWidth} render={(w) => `${w}px`} />
      <Segmented label="Frame rate" options={GIF_FPS} value={props.fps as (typeof GIF_FPS)[number]} onChange={props.setFps} render={(f) => `${f} fps`} />
      <Range label="Seconds on each page" min={GIF_HOLD_MIN} max={GIF_HOLD_MAX} step={0.5} value={props.hold} onChange={props.setHold} display={`${props.hold.toFixed(1)} s`} />
      <Switch label="Loop forever" checked={props.loop} onChange={props.setLoop} />
      <p aria-label="GIF summary" className="rounded-lg bg-neutral-50 p-3 text-xs text-neutral-600">
        {plan.frames} frame{plan.frames === 1 ? "" : "s"} · {plan.width} × {plan.height} px · {(plan.durationMs / 1000).toFixed(1)} s per loop
        {plan.reduced ? ` · frame rate lowered to ${plan.fps} fps to stay under ${GIF_MAX_FRAMES} frames` : ""}. Pages play their entrance animations, then hold. Rendered in this
        browser; nothing is saved until you download.
      </p>
    </>
  );
}

/** Attribution for stock media used on the pages being exported (batch 4D §2). */
function MediaCredits({ pages }: { pages: number[] }) {
  const doc = useEditor((s) => s.doc);
  const credits = useMemo(() => {
    const seen = new Map<string, MediaCredit>();
    for (const i of pages)
      for (const el of doc.pages[i]?.elements ?? []) {
        const list = el.type === "image" ? [el.credit] : el.type === "frame" ? [el.image?.credit] : el.type === "grid" ? el.slots.map((s) => s?.credit) : [];
        for (const c of list) if (c && c.provider !== "curated") seen.set(creditLine(c), c);
      }
    return [...seen.entries()];
  }, [doc, pages]);
  if (!credits.length) return null;
  return (
    <details className="rounded-lg border border-neutral-200 p-3 text-xs text-neutral-600">
      <summary className="cursor-pointer font-medium text-neutral-800">Media credits ({credits.length})</summary>
      <p className="mt-1">These stock items are openly licensed; credit them where you publish this design.</p>
      <ul className="mt-2 space-y-1">
        {credits.map(([line, c]) => (
          <li key={line}>
            {line}
            {c.sourceUrl && (
              <>
                {" "}
                <a href={c.sourceUrl} target="_blank" rel="noopener noreferrer nofollow" className="underline">
                  source
                </a>
              </>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}

function PresetCard({ id, checked, onSelect }: { id: PdfPreset; checked: boolean; onSelect: () => void }) {
  const info = id === "compressed" ? { label: "Compressed", hint: "Smaller file for email and WhatsApp" } : { label: "High quality", hint: "Sharper pages for print" };
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={info.label}
      onClick={onSelect}
      className={cx("rounded-lg border-2 p-3 text-left", checked ? "border-violet-600 bg-violet-50" : "border-neutral-200 hover:border-neutral-300")}
    >
      <span className="block text-sm font-medium">{info.label}</span>
      <span className="block text-xs text-neutral-500">{info.hint}</span>
    </button>
  );
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
