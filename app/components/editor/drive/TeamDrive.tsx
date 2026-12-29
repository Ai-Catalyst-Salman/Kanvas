"use client";

/**
 * Batch 32: the Kahani team library views (lazy: none of this is in startup JS).
 * - TeamUploads: the universal `Kanvas/Uploads` (Uploads › Kahani Team): upload, search, refresh, uploader badge,
 *   delete for the uploader / an admin, click to add (fills a selected frame), drag onto the page or a frame.
 * - TeamProjects: team folders and designs (Projects › Kahani Team, Home › Kahani Team): breadcrumbs from
 *   `Kanvas`, New folder, Save to Kahani Team, open any teammate's design, delete for its creator / an admin.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { ChevronRight, Folder, FolderPlus, ImagePlus, Loader2, RefreshCw, Save, Search, Trash2, Users } from "lucide-react";
import { useEditor } from "@/store/editor";
import { showToast } from "@/store/app";
import { parseDocument } from "@/lib/io";
import { newId } from "@/lib/factory";
import { relativeTime } from "@/lib/comments";
import { TeamDriveError, creatorLabel, loadTeamImage, teamDrive, teamFileUrl, TEAM_UPLOAD_TYPES, type TeamFolderListing, type TeamItem, type TeamUploadsResult } from "@/lib/teamDrive/client";
import { dragProps, placeMedia } from "../panels/insert";
import { saveNow } from "./driveRuntime";
import { cx } from "../ui";

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

// ---------------------------------------------------------------- the team design open in the editor

interface OpenTeamDesign {
  id: string;
  folderId: string | null;
  title: string;
  canEdit: boolean;
  docId: string;
}
export const useTeamDesign = create<{ open: OpenTeamDesign | null }>(() => ({ open: null }));
// Another document loaded (new design, a Drive design): it is no longer the team design.
useEditor.subscribe((s, p) => {
  const o = useTeamDesign.getState().open;
  if (o && s.doc.id !== p.doc.id && s.doc.id !== o.docId) useTeamDesign.setState({ open: null });
});

export async function openTeamDesign(item: Pick<TeamItem, "id" | "name">, folderId: string | null) {
  const r = await teamDrive.readDesign(item.id);
  const parsed = parseDocument(JSON.stringify(r.doc));
  if (!parsed.ok) throw new TeamDriveError("INVALID_DESIGN", 400);
  await saveNow().catch(() => false);
  // A fresh document id: the personal Drive autosave never overwrites another file with the team design.
  const doc = { ...parsed.doc, id: newId("doc") };
  useTeamDesign.setState({ open: { id: r.design.id, folderId, title: r.design.name, canEdit: r.canEdit, docId: doc.id } });
  useEditor.getState().loadDocument(doc);
  return r.design;
}

/** Save the open design into a team folder (updates the team design it came from when allowed). */
export async function saveToTeam(folderId: string | null): Promise<TeamItem> {
  const doc = useEditor.getState().doc;
  const open = useTeamDesign.getState().open;
  if (open && open.docId === doc.id && open.canEdit && open.folderId === folderId) {
    const d = await teamDrive.updateDesign(open.id, doc.title, doc);
    useTeamDesign.setState({ open: { ...open, title: d.name } });
    return d;
  }
  const d = await teamDrive.saveDesign(folderId, doc.title, doc);
  useTeamDesign.setState({ open: { id: d.id, folderId, title: d.name, canEdit: true, docId: doc.id } });
  return d;
}

// ---------------------------------------------------------------- thumbnails

/** Same-origin proxy image (HttpOnly session); without a session cookie, the Bearer fetch → blob URL. */
function TeamThumb({ item, className }: { item: TeamItem; className?: string }) {
  const [src, setSrc] = useState(() => teamFileUrl(item.id));
  const tried = useRef(false);
  useEffect(() => () => void (src.startsWith("blob:") && URL.revokeObjectURL(src)), [src]);
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={item.name}
      draggable={false}
      loading="lazy"
      className={className}
      onError={() => {
        if (tried.current) return;
        tried.current = true;
        void loadTeamImage(item).then(
          (a) => setSrc(a.src),
          () => undefined,
        );
      }}
    />
  );
}

// ---------------------------------------------------------------- Uploads › Kahani Team

function UploadTile({ item, onError, onDeleted }: { item: TeamItem; onError: (e: string) => void; onDeleted: () => void }) {
  const [busy, setBusy] = useState(false);
  const [asset, setAsset] = useState<{ src: string; width: number; height: number; name: string } | null>(null);
  const load = useCallback(() => loadTeamImage(item), [item]);
  const prefetch = () => {
    if (!asset) void load().then(setAsset, () => undefined);
  };
  return (
    <div className="group relative" data-team-upload={item.id}>
      <button
        type="button"
        title={`${item.name}: click to add (fills a selected frame) or drag onto the page or a frame`}
        aria-label={`Add ${item.name} from Kahani Team`}
        aria-busy={busy || undefined}
        onPointerEnter={prefetch}
        onFocus={prefetch}
        {...(asset ? dragProps({ kind: "image", src: asset.src, width: asset.width, height: asset.height, name: asset.name }) : { draggable: false })}
        onClick={() => {
          setBusy(true);
          (asset ? Promise.resolve(asset) : load())
            .then((a) => {
              setAsset(a);
              placeMedia(a);
            })
            .catch((e) => onError(`${item.name}: ${message(e)}`))
            .finally(() => setBusy(false));
        }}
        className="block w-full overflow-hidden rounded-md bg-neutral-100 hover:ring-2 hover:ring-violet-500"
      >
        <TeamThumb item={item} className="aspect-square w-full object-cover" />
        <span className="pointer-events-none absolute inset-x-0 bottom-0 truncate bg-gradient-to-t from-black/60 to-transparent px-1.5 pb-1 pt-3 text-left text-[10px] text-white opacity-0 group-hover:opacity-100" data-uploader>
          {creatorLabel(item)}
        </span>
        {busy && <span className="absolute inset-0 flex items-center justify-center bg-white/60 text-xs">Adding…</span>}
      </button>
      {item.canDelete && (
        <button
          type="button"
          aria-label={`Delete ${item.name} from Kahani Team`}
          title="Delete for everyone"
          onClick={() => {
            if (!confirm(`Delete “${item.name}” from the Kahani team library for everyone?`)) return;
            teamDrive.deleteItem(item.id).then(onDeleted, (e) => onError(message(e)));
          }}
          className="absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded bg-white/90 text-red-600 opacity-0 shadow focus:opacity-100 group-hover:opacity-100"
        >
          <Trash2 size={13} />
        </button>
      )}
    </div>
  );
}

export function TeamUploads({ onUseMyDrive }: { onUseMyDrive: () => void }) {
  const [data, setData] = useState<TeamUploadsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(0);
  const [over, setOver] = useState(false);
  const [tick, setTick] = useState(0);
  const reload = () => setTick((t) => t + 1);

  useEffect(() => {
    let alive = true;
    teamDrive.listUploads().then(
      (r) => alive && (setData(r), setError(null)),
      (e) => alive && setError(message(e)),
    );
    return () => {
      alive = false;
    };
  }, [tick]);

  async function handleFiles(files: FileList | File[]) {
    setError(null);
    for (const f of Array.from(files)) {
      setBusy((n) => n + 1);
      try {
        await teamDrive.upload(f);
      } catch (e) {
        setError(`${f.name}: ${message(e)}`);
      } finally {
        setBusy((n) => n - 1);
      }
    }
    reload();
  }

  if (data && !data.configured)
    return (
      <div className="space-y-2 rounded-xl border border-neutral-200 p-4 text-sm" data-team-unconfigured>
        <Users className="text-violet-600" />
        <p className="font-medium">Kahani team library isn&apos;t set up yet</p>
        <p className="text-xs leading-5 text-neutral-600">An admin connects the shared company “Kanvas” Google Drive folder on the server. Your own uploads still work in My Drive.</p>
        <button type="button" onClick={onUseMyDrive} className="h-9 w-full rounded-lg bg-violet-600 text-sm font-medium text-white hover:bg-violet-700">
          Switch to My Drive
        </button>
      </div>
    );

  const q = query.trim().toLowerCase();
  const list = (data?.uploads ?? []).filter((u) => !q || u.name.toLowerCase().includes(q) || (u.creatorEmail ?? "").includes(q) || (u.creatorName ?? "").toLowerCase().includes(q));
  return (
    <div className="space-y-3" data-team-uploads>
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
        className={cx("flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed px-3 py-5 text-center text-sm", over ? "border-violet-500 bg-violet-50" : "border-neutral-300 hover:bg-neutral-50")}
      >
        <ImagePlus className="text-violet-600" />
        <span className="font-medium">Upload to Kahani Team</span>
        <span className="text-xs text-neutral-500">PNG, JPEG, WebP, GIF up to 10 MB — shared with all Kahani team</span>
        <input type="file" accept={TEAM_UPLOAD_TYPES.join(",")} multiple aria-label="Upload images to Kahani Team" className="sr-only" onChange={(e) => e.target.files && void handleFiles(e.target.files)} />
      </label>
      <div className="flex items-center gap-2">
        <label className="flex h-8 min-w-0 flex-1 items-center gap-1.5 rounded-md border border-neutral-300 px-2 focus-within:border-violet-500">
          <Search size={14} className="shrink-0 text-neutral-400" />
          <input type="search" aria-label="Search team uploads" placeholder="Search by name or uploader" value={query} onChange={(e) => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-xs outline-none" />
        </label>
        <button type="button" aria-label="Refresh team uploads" title="Refresh" onClick={reload} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100">
          <RefreshCw size={14} />
        </button>
      </div>
      {busy > 0 && <p className="text-xs text-neutral-500">Uploading {busy} file{busy > 1 ? "s" : ""}…</p>}
      <p role="alert" className="min-h-4 text-xs text-red-600">
        {error}
      </p>
      {!data ? (
        <p className="flex h-14 items-center gap-2 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" /> Loading team uploads…
        </p>
      ) : list.length === 0 ? (
        <p className="text-xs text-neutral-500">{q ? "No team uploads match." : "Nothing shared yet. Images you upload here are visible to every Kahani teammate."}</p>
      ) : (
        <div className="grid grid-cols-2 gap-2" aria-label="Kahani Team uploads" role="list">
          {list.map((u) => (
            <div role="listitem" key={u.id}>
              <UploadTile item={u} onError={setError} onDeleted={reload} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Projects / Home › Kahani Team

export function TeamProjects({ layout = "rows", onOpened }: { layout?: "rows" | "grid"; onOpened?: () => void }) {
  const [folderId, setFolderId] = useState<string | null>(null);
  const [data, setData] = useState<TeamFolderListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unconfigured, setUnconfigured] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = () => setTick((t) => t + 1);
  const openDesign = useTeamDesign((s) => s.open);

  useEffect(() => {
    let alive = true;
    teamDrive.listFolder(folderId).then(
      (r) => alive && (setData(r), setError(null)),
      (e) => {
        if (!alive) return;
        if (e instanceof TeamDriveError && e.code === "TEAM_DRIVE_NOT_CONFIGURED") setUnconfigured(true);
        else setError(message(e));
      },
    );
    return () => {
      alive = false;
    };
  }, [folderId, tick]);

  if (unconfigured)
    return (
      <p className="rounded-xl border border-neutral-200 p-4 text-sm text-neutral-600" data-team-unconfigured>
        The Kahani team library isn&apos;t set up on this server yet. Your designs stay in My Drive.
      </p>
    );

  const here = data?.folder.id ?? null;
  const run = (key: string, p: Promise<unknown>, done?: () => void) => {
    setBusy(key);
    setError(null);
    p.then(
      () => done?.(),
      (e) => setError(message(e)),
    ).finally(() => setBusy(null));
  };
  const createFolder = () => {
    const n = name.trim();
    if (!n) return;
    run("new-folder", teamDrive.createFolder(here, n), () => {
      setName("");
      setCreating(false);
      reload();
    });
  };

  return (
    <div className="space-y-3" data-team-projects={here ?? ""}>
      <nav aria-label="Team folder path" className="flex h-6 items-center gap-0.5 overflow-hidden text-xs text-neutral-600">
        {(data?.breadcrumbs ?? [{ id: "", name: "Kanvas" }]).map((c, i, all) => (
          <span key={c.id || "root"} className="flex min-w-0 items-center gap-0.5">
            {i > 0 && <ChevronRight size={12} className="shrink-0" />}
            <button type="button" aria-current={i === all.length - 1 ? "page" : undefined} onClick={() => setFolderId(i === 0 ? null : c.id)} className="truncate rounded px-1 hover:bg-neutral-100 aria-[current=page]:font-semibold aria-[current=page]:text-neutral-900">
              {c.name}
            </button>
          </span>
        ))}
      </nav>
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => setCreating((v) => !v)} className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-neutral-300 text-sm font-medium hover:bg-neutral-50">
          <FolderPlus size={16} /> New folder
        </button>
        <button
          type="button"
          disabled={busy === "save" || !data}
          onClick={() =>
            run("save", saveToTeam(here), () => {
              showToast(`Saved to Kahani Team › ${data?.folder.name ?? "Kanvas"}`);
              reload();
            })
          }
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-violet-600 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-60"
        >
          {busy === "save" ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} Save to Kahani Team
        </button>
      </div>
      {creating && (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            createFolder();
          }}
        >
          <input autoFocus aria-label="New team folder name" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="Folder name" onKeyDown={(e) => e.stopPropagation()} className="h-9 min-w-0 flex-1 rounded-md border border-neutral-300 px-2 text-sm outline-none focus:border-violet-500" />
          <button type="submit" disabled={!name.trim() || busy === "new-folder"} className="h-9 shrink-0 rounded-md bg-violet-600 px-3 text-sm font-medium text-white disabled:opacity-50">
            Create
          </button>
        </form>
      )}
      <p role="alert" className="min-h-4 text-xs text-red-600">
        {error}
      </p>
      {!data ? (
        <p className="flex h-14 items-center gap-2 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" /> Loading Kahani Team…
        </p>
      ) : data.folders.length + data.designs.length === 0 ? (
        <p className="flex h-14 items-center text-sm text-neutral-500">This team folder is empty.</p>
      ) : (
        <ul aria-label="Team designs and folders" className={layout === "grid" ? "grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4" : "space-y-0.5"}>
          {data.folders.map((f) => (
            <li key={f.id} className="group flex h-14 items-center gap-2 rounded-lg px-1.5 hover:bg-neutral-50">
              <button type="button" aria-label={`Open team folder ${f.name}`} onClick={() => setFolderId(f.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
                  <Folder size={20} />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{f.name}</span>
                  <span className="block truncate text-xs text-neutral-500">by {creatorLabel(f)}</span>
                </span>
              </button>
              {f.canDelete && (
                <button type="button" aria-label={`Delete team folder ${f.name}`} title="Delete folder" onClick={() => confirm(`Delete the team folder “${f.name}”?`) && run(f.id, teamDrive.deleteItem(f.id), reload)} className="flex h-8 w-8 items-center justify-center rounded-md text-red-600 opacity-0 hover:bg-red-50 focus:opacity-100 group-hover:opacity-100">
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
          {data.designs.map((d) => (
            <li key={d.id} className={cx("group flex h-14 items-center gap-2 rounded-lg px-1.5", openDesign?.id === d.id ? "bg-violet-50" : "hover:bg-neutral-50")}>
              <button
                type="button"
                aria-label={`Open team design ${d.name}`}
                disabled={busy === d.id}
                onClick={() => run(d.id, openTeamDesign(d, here), onOpened)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-violet-50 text-xs font-semibold text-violet-700">K</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{d.name}</span>
                  <span className="block truncate text-xs text-neutral-500">{busy === d.id ? "Opening…" : `${creatorLabel(d)}${d.modifiedTime ? ` · ${relativeTime(d.modifiedTime)}` : ""}`}</span>
                </span>
              </button>
              {d.canDelete && (
                <button type="button" aria-label={`Delete team design ${d.name}`} title="Delete design" onClick={() => confirm(`Delete the team design “${d.name}” for everyone?`) && run(`del-${d.id}`, teamDrive.deleteItem(d.id), reload)} className="flex h-8 w-8 items-center justify-center rounded-md text-red-600 opacity-0 hover:bg-red-50 focus:opacity-100 group-hover:opacity-100">
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
