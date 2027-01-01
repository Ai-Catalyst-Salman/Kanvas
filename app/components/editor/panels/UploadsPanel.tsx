"use client";

import { useCallback, useState } from "react";
import dynamic from "next/dynamic";
import { ImagePlus, Upload } from "lucide-react";
import { openUploadImport } from "@/store/workspace";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { getMediaStore, type MediaAsset } from "@/lib/media";
import { describeDriveError, type DriveFile } from "@/lib/drive/client";
import { dragProps, placeMedia } from "./insert";
import { DriveThumb } from "../drive/DriveUI";
import { loadDriveMedia, refreshMedia } from "../drive/driveRuntime";

/**
 * Uploads: file picker + drop zone through the active MediaStore (local data
 * URLs today, Drive in Batch 5). Clicking an upload while a frame is selected
 * fills the frame; otherwise it adds an image. Tiles drag onto the page or
 * onto a frame.
 */
/** Batch 5: one image from Drive › Easel Designs › Uploads. Downloaded and re-validated on use. */
/**
 * Batch 17: draggable like a session upload (onto the page, or onto a frame / grid slot to fill it). An upload
 * made in this session already has its image; others are fetched on hover / focus, so the drag payload (the
 * validated, sanitized MediaAsset from loadDriveMedia) is ready when the drag starts.
 */
function DriveMediaTile({ f, local, onError }: { f: DriveFile; local?: MediaAsset; onError: (e: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<MediaAsset | null>(null);
  const asset = local ?? loaded;
  const fallback = useCallback(() => loadDriveMedia(f).then((a) => a.src), [f]);
  const prefetch = () => {
    if (!asset) void loadDriveMedia(f).then(setLoaded, () => undefined);
  };
  return (
    <button
      type="button"
      title={`${f.name}: click to add or drag onto the page`}
      aria-label={`Add ${f.name} from Drive`}
      aria-busy={busy || undefined}
      onPointerEnter={prefetch}
      onFocus={prefetch}
      {...(asset ? dragProps({ kind: "image", src: asset.src, width: asset.width, height: asset.height }) : { draggable: false })}
      onClick={() => {
        setBusy(true);
        loadDriveMedia(f)
          .then((a) => placeMedia(a))
          .catch((e) => onError(`${f.name}: ${describeDriveError(e)}`))
          .finally(() => setBusy(false));
      }}
      className="relative overflow-hidden rounded-md hover:ring-2 hover:ring-violet-500"
    >
      <DriveThumb file={f} className="aspect-square w-full" fallback={fallback} />
      {busy && <span className="absolute inset-0 flex items-center justify-center bg-white/60 text-xs">Adding…</span>}
    </button>
  );
}

/** Batch 32: Uploads › Kahani Team (lazy) — the universal company `Kanvas/Uploads` every teammate sees. */
const TeamUploads = dynamic(() => import("../drive/TeamDrive").then((m) => m.TeamUploads), { ssr: false, loading: () => <p className="h-14 text-sm text-neutral-500">Loading Kahani Team…</p> });
const TAB_KEY = "kanvas.uploads.tab";
type UploadsTab = "team" | "mine";
const readTab = (): UploadsTab => {
  try {
    return localStorage.getItem(TAB_KEY) === "mine" ? "mine" : "team";
  } catch {
    return "team";
  }
};

export function UploadsPanel() {
  const [tab, setTabState] = useState<UploadsTab>(readTab);
  const setTab = (t: UploadsTab) => {
    setTabState(t);
    try {
      localStorage.setItem(TAB_KEY, t);
    } catch {
      /* private mode: the choice lasts this session */
    }
  };
  return (
    <div className="space-y-3">
      {/* Batch 35: always at the top, never clipped: the Upload & Import dialog (any format; drop files here too). */}
      <button
        type="button"
        data-uploads-upload=""
        onClick={() => openUploadImport({ source: tab === "team" ? "uploads-team" : "uploads" })}
        onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length) openUploadImport({ source: tab === "team" ? "uploads-team" : "uploads", files: Array.from(e.dataTransfer.files) });
        }}
        className="sticky top-0 z-10 flex h-10 w-full shrink-0 items-center justify-center gap-2 rounded-lg bg-violet-600 text-sm font-medium text-white shadow-sm hover:bg-violet-700"
      >
        <Upload size={16} /> Upload files
      </button>
      <div role="tablist" aria-label="Uploads library" className="grid h-9 grid-cols-2 gap-1 rounded-lg bg-neutral-100 p-1">
        {(["team", "mine"] as const).map((t) => (
          <button key={t} role="tab" type="button" aria-selected={tab === t} onClick={() => setTab(t)} className={tab === t ? "rounded-md bg-white text-sm font-medium shadow-sm" : "rounded-md text-sm font-medium text-neutral-600 hover:text-neutral-900"}>
            {t === "team" ? "Kahani Team" : "My Drive"}
          </button>
        ))}
      </div>
      {tab === "team" ? <TeamUploads onUseMyDrive={() => setTab("mine")} /> : <MyUploads />}
    </div>
  );
}

function MyUploads() {
  const allUploads = useEditor((s) => s.uploads);
  const status = useDrive((s) => s.status);
  const media = useDrive((s) => s.media);
  const mediaError = useDrive((s) => s.mediaError);
  const signedIn = status === "signedIn";
  // Signed in, uploads saved to Drive are listed once, in the Drive library below.
  const uploads = signedIn ? allUploads.filter((u) => !u.driveId) : allUploads;
  const [error, setError] = useState<string | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(0);

  async function handleFiles(files: FileList | File[]) {
    setError(null);
    for (const f of Array.from(files)) {
      setBusy((n) => n + 1);
      try {
        useEditor.getState().addUpload(await getMediaStore().put(f));
      } catch (e) {
        setError(`${f.name}: ${(e as Error).message}`);
      } finally {
        setBusy((n) => n - 1);
      }
    }
  }

  const use = (u: MediaAsset) => placeMedia(u);

  return (
    <div className="space-y-3">
      <label
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes("Files")) {
            e.preventDefault();
            setOver(true);
          }
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          void handleFiles(e.dataTransfer.files);
        }}
        className={`flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-3 py-6 text-center text-sm ${
          over ? "border-violet-500 bg-violet-50" : "border-neutral-300 hover:bg-neutral-50"
        }`}
      >
        <ImagePlus className="text-violet-600" />
        <span className="font-medium">Upload images</span>
        <span className="text-xs text-neutral-500">
          Click or drop files (PNG, JPEG, WebP, GIF or SVG, up to 25 MB).{" "}
          {signedIn ? "A copy is saved in Google Drive › Kanvas › Uploads." : "They stay in this browser. Sign in with Google to keep them in your Drive."}
        </span>
        <input type="file" accept="image/*" multiple aria-label="Upload images" className="sr-only" onChange={(e) => e.target.files && void handleFiles(e.target.files)} />
      </label>
      {busy > 0 && <p className="text-xs text-neutral-500">Reading {busy} file{busy > 1 ? "s" : ""}…</p>}
      {error && (
        <p role="alert" className="text-xs text-red-600">
          {error}
        </p>
      )}
      {uploads.length > 0 && <p className="text-xs text-neutral-500">Click to add, drag onto the page, or drop onto a frame to fill it.</p>}
      <div className="grid grid-cols-2 gap-2">
        {uploads.map((u) => (
          <button
            key={u.id}
            type="button"
            title={`${u.name}: click to add or drag onto the page`}
            aria-label={`Add ${u.name}`}
            onClick={() => use(u)}
            {...dragProps({ kind: "image", src: u.src, width: u.width, height: u.height })}
            className="overflow-hidden rounded-md bg-neutral-100 hover:ring-2 hover:ring-violet-500"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={u.src} alt={u.name} className="aspect-square w-full object-cover" draggable={false} />
          </button>
        ))}
      </div>
      {signedIn && (
        <section aria-label="Your Drive uploads" className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-neutral-800">In your Drive</h3>
            <button type="button" onClick={() => void refreshMedia()} className="text-xs font-medium text-violet-700 hover:underline">
              Refresh
            </button>
          </div>
          {mediaError && (
            <p role="alert" className="text-xs text-red-600">
              {mediaError}
            </p>
          )}
          {media.length === 0 ? (
            <p className="text-xs text-neutral-500">Images you upload while signed in appear here in any browser.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {media.map((f) => (
                <DriveMediaTile key={f.id} f={f} local={allUploads.find((u) => u.driveId === f.id)} onError={setError} />
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
