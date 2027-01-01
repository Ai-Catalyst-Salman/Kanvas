"use client";

/**
 * Batch 32: the Kahani team library views (lazy: none of this is in startup JS).
 * - TeamUploads: the universal `Kanvas/Uploads` (Uploads › Kahani Team): upload, search, refresh, uploader badge,
 *   delete for the uploader / an admin, click to add (fills a selected frame), drag onto the page or a frame.
 * - TeamProjects: team folders and designs (Projects › Kahani Team, Home › Kahani Team): breadcrumbs from
 *   `Kanvas`, New folder, Save to Kahani Team, open any teammate's design, delete for its creator / an admin.
 * Batch 35: both list 100 items a page with "Load more" (a 2,000+ file archive never loads at once); Uploads shows
 * its image subfolders (made straight in Google Drive, <= 4 levels); Projects › Team lists PDFs (Canva backups)
 * with a PDF badge, Preview and one-click Import (a new tab: page-range picker → a fresh editable presentation);
 * both have Upload and Refresh. Files added straight in Google Drive read "Kahani Drive" and only an admin deletes them.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronRight, Eye, FileText, Folder, FolderPlus, ImagePlus, Loader2, RefreshCw, Save, Search, Trash2, Upload, Users } from "lucide-react";
import { showToast } from "@/store/app";
import { relativeTime } from "@/lib/comments";
import { TeamDriveError, creatorLabel, loadTeamImage, teamDrive, teamFileUrl, TEAM_UPLOAD_TYPES, type TeamFolderListing, type TeamItem, type TeamUploadsResult } from "@/lib/teamDrive/client";
import { dragProps, placeMedia } from "../panels/insert";
import { openTeamDesign, saveToTeam, useTeamDesign } from "./teamDesign";
import { cx } from "../ui";
import { openUploadImport, useWorkspaceNav } from "@/store/workspace";
import { launchInNewTab } from "@/lib/editorLaunch";
import { CreatorBadge } from "../../home/SharedWithMe";

export { openTeamDesign, saveToTeam, useTeamDesign };

const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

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

/** Batch 35: accumulated pages of a listing (first page + every "Load more"). */
function usePaged<T extends { nextPageToken?: string | null }>(load: (token: string | null) => Promise<T>, merge: (a: T, b: T) => T, key: string) {
  const [state, setState] = useState<{ key: string; data: T | null; error: unknown; loadingMore: boolean }>({ key: "", data: null, error: null, loadingMore: false });
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  useEffect(() => {
    let alive = true;
    loadRef.current(null).then(
      (data) => alive && setState({ key, data, error: null, loadingMore: false }),
      (error) => alive && setState({ key, data: null, error, loadingMore: false }),
    );
    return () => {
      alive = false;
    };
  }, [key]);
  const fresh = state.key === key;
  const data = fresh ? state.data : null;
  const more = () => {
    const token = data?.nextPageToken;
    if (!token || state.loadingMore) return;
    setState((s) => ({ ...s, loadingMore: true }));
    loadRef.current(token).then(
      (next) => setState((s) => (s.key === key && s.data ? { ...s, data: merge(s.data, next), loadingMore: false } : s)),
      (error) => setState((s) => ({ ...s, error, loadingMore: false })),
    );
  };
  return { data, error: fresh ? state.error : null, loadingMore: fresh && state.loadingMore, more };
}

function LoadMore({ next, busy, onMore, what }: { next: string | null | undefined; busy: boolean; onMore: () => void; what: string }) {
  if (!next) return null;
  return (
    <div className="flex justify-center pt-1">
      <button type="button" data-load-more={what} onClick={onMore} disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-full border border-neutral-300 px-4 text-xs font-medium hover:bg-neutral-50 disabled:opacity-60">
        {busy && <Loader2 size={13} className="animate-spin" />} Load more
      </button>
    </div>
  );
}

const mergeUploads = (a: TeamUploadsResult, b: TeamUploadsResult): TeamUploadsResult => ({ ...b, uploads: [...a.uploads, ...b.uploads.filter((u) => !a.uploads.some((x) => x.id === u.id))], folders: [...(a.folders ?? []), ...(b.folders ?? []).filter((f) => !(a.folders ?? []).some((x) => x.id === f.id))] });

export function TeamUploads({ onUseMyDrive }: { onUseMyDrive: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(0);
  const [over, setOver] = useState(false);
  const [tick, setTick] = useState(0);
  const [folderId, setFolderId] = useState<string | null>(null);
  const reload = () => setTick((t) => t + 1);
  const listVersion = useWorkspaceNav((s) => s.teamListTick);
  const paged = usePaged((pageToken) => teamDrive.listUploads({ folderId, pageToken }), mergeUploads, `${folderId ?? ""}|${tick}|${listVersion}`);
  const data = paged.data;
  const loadError = paged.error ? message(paged.error) : null;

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
  const list = (data?.uploads ?? []).filter((u) => !q || u.name.toLowerCase().includes(q) || (u.creatorEmail ?? "").includes(q) || (u.creatorName ?? "").toLowerCase().includes(q) || (!!u.manual && "kahani drive".includes(q)));
  const folders = (data?.folders ?? []).filter((f) => !q || f.name.toLowerCase().includes(q));
  const crumbs = data?.breadcrumbs ?? [];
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
      {crumbs.length > 1 && (
        <nav aria-label="Team uploads folder path" className="flex h-6 items-center gap-0.5 overflow-hidden text-xs text-neutral-600">
          {crumbs.map((c, i) => (
            <span key={c.id} className="flex min-w-0 items-center gap-0.5">
              {i > 0 && <ChevronRight size={12} className="shrink-0" />}
              <button type="button" aria-current={i === crumbs.length - 1 ? "page" : undefined} onClick={() => setFolderId(i === 0 ? null : c.id)} className="truncate rounded px-1 hover:bg-neutral-100 aria-[current=page]:font-semibold aria-[current=page]:text-neutral-900">
                {c.name}
              </button>
            </span>
          ))}
        </nav>
      )}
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
        {error ?? loadError}
      </p>
      {!data ? (
        !loadError && (
          <p className="flex h-14 items-center gap-2 text-sm text-neutral-500">
            <Loader2 size={16} className="animate-spin" /> Loading team uploads…
          </p>
        )
      ) : list.length + folders.length === 0 ? (
        <p className="text-xs text-neutral-500">{q ? "No team uploads match." : "Nothing shared yet. Images you upload here are visible to every Kahani teammate."}</p>
      ) : (
        <>
          {folders.length > 0 && (
            <ul aria-label="Team upload folders" className="grid grid-cols-2 gap-2">
              {folders.map((f) => (
                <li key={f.id}>
                  <button type="button" aria-label={`Open team upload folder ${f.name}`} onClick={() => setFolderId(f.id)} className="flex h-10 w-full min-w-0 items-center gap-2 rounded-md border border-neutral-200 px-2 text-left text-xs hover:bg-neutral-50">
                    <Folder size={15} className="shrink-0 text-amber-600" />
                    <span className="truncate">{f.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-2" aria-label="Kahani Team uploads" role="list" data-team-upload-count={list.length}>
            {list.map((u) => (
              <div role="listitem" key={u.id}>
                <UploadTile item={u} onError={setError} onDeleted={reload} />
              </div>
            ))}
          </div>
        </>
      )}
      <LoadMore next={data?.nextPageToken} busy={paged.loadingMore} onMore={paged.more} what="team-uploads" />
    </div>
  );
}

// ---------------------------------------------------------------- Projects / Home › Kahani Team

const mergeFolder = (a: TeamFolderListing, b: TeamFolderListing): TeamFolderListing => {
  const add = (x: TeamItem[], y: TeamItem[]) => [...x, ...y.filter((i) => !x.some((j) => j.id === i.id))];
  return { ...b, folders: add(a.folders, b.folders), designs: add(a.designs, b.designs), pdfs: add(a.pdfs ?? [], b.pdfs ?? []) };
};

export function TeamProjects({ layout = "rows", onOpened, newTab }: { layout?: "rows" | "grid"; onOpened?: () => void; newTab?: boolean }) {
  // Batch 34: a search hit / File › Move › To Kahani Team can ask for a folder (useWorkspaceNav.teamNav).
  const [folderId, setFolderId] = useState<string | null>(() => useWorkspaceNav.getState().teamFolderId);
  useEffect(() => {
    useWorkspaceNav.setState({ teamFolderId: null }); // consumed: a later plain visit starts at `Kanvas`
    return useWorkspaceNav.subscribe((s, p) => {
      if (s.teamNav === p.teamNav) return;
      setFolderId(s.teamFolderId);
      useWorkspaceNav.setState({ teamFolderId: null });
    });
  }, []);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const reload = () => setTick((t) => t + 1);
  const openDesign = useTeamDesign((s) => s.open);
  // Batch 35: an upload / import that lands in the library refreshes this list.
  const listVersion = useWorkspaceNav((s) => s.teamListTick);
  const paged = usePaged((pageToken) => teamDrive.listFolder(folderId, pageToken), mergeFolder, `${folderId ?? ""}|${tick}|${listVersion}`);
  const data = paged.data;
  const unconfigured = paged.error instanceof TeamDriveError && paged.error.code === "TEAM_DRIVE_NOT_CONFIGURED";
  const loadError = paged.error && !unconfigured ? message(paged.error) : null;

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
  const pdfs = data?.pdfs ?? [];
  const btn = "inline-flex h-9 min-w-fit flex-[1_1_auto] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-50";

  return (
    <div className="space-y-3" data-team-projects={here ?? ""}>
      <div className="flex items-center gap-1">
        <nav aria-label="Team folder path" className="flex h-6 min-w-0 flex-1 items-center gap-0.5 overflow-hidden text-xs text-neutral-600">
          {(data?.breadcrumbs ?? [{ id: "", name: "Kanvas" }]).map((c, i, all) => (
            <span key={c.id || "root"} className="flex min-w-0 items-center gap-0.5">
              {i > 0 && <ChevronRight size={12} className="shrink-0" />}
              <button type="button" aria-current={i === all.length - 1 ? "page" : undefined} onClick={() => setFolderId(i === 0 ? null : c.id)} className="truncate rounded px-1 hover:bg-neutral-100 aria-[current=page]:font-semibold aria-[current=page]:text-neutral-900">
                {c.name}
              </button>
            </span>
          ))}
        </nav>
        <button type="button" aria-label="Refresh Kahani Team" title="Refresh" onClick={reload} className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100">
          <RefreshCw size={14} />
        </button>
      </div>
      <div className="flex flex-wrap gap-2" data-team-actions="">
        <button type="button" onClick={() => setCreating((v) => !v)} className={btn}>
          <FolderPlus size={16} /> New folder
        </button>
        <button type="button" data-team-upload-button="" onClick={() => openUploadImport({ source: "projects-team", teamFolderId: here })} className={btn}>
          <Upload size={16} /> Upload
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
          data-team-save=""
          className="inline-flex h-9 min-w-fit flex-[2_1_auto] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-violet-600 px-3 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-60"
        >
          {busy === "save" ? <Loader2 size={16} className="shrink-0 animate-spin" /> : <Save size={16} className="shrink-0" />} Save to Kahani Team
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
        {error ?? loadError}
      </p>
      {!data ? (
        !loadError && (
          <p className="flex h-14 items-center gap-2 text-sm text-neutral-500">
            <Loader2 size={16} className="animate-spin" /> Loading Kahani Team…
          </p>
        )
      ) : data.folders.length + data.designs.length + pdfs.length === 0 ? (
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
                onClick={() => (newTab ? void launchInNewTab({ kind: "teamFile", id: d.id }) : run(d.id, openTeamDesign(d, here), onOpened))}
                className="flex min-w-0 flex-1 items-center gap-2 text-left"
              >
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-neutral-200 bg-violet-50 text-xs font-semibold text-violet-700">K</span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{d.name}</span>
                  <span className="block truncate text-xs text-neutral-500">{busy === d.id ? "Opening…" : `${creatorLabel(d)}${d.modifiedTime ? ` · ${relativeTime(d.modifiedTime)}` : ""}`}</span>
                </span>
              </button>
              {layout === "grid" && <CreatorBadge name={creatorLabel(d)} className="shrink-0" />}
              {d.canDelete && (
                <button type="button" aria-label={`Delete team design ${d.name}`} title="Delete design" onClick={() => confirm(`Delete the team design “${d.name}” for everyone?`) && run(`del-${d.id}`, teamDrive.deleteItem(d.id), reload)} className="flex h-8 w-8 items-center justify-center rounded-md text-red-600 opacity-0 hover:bg-red-50 focus:opacity-100 group-hover:opacity-100">
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
          {pdfs.map((p) => (
            <li key={p.id} data-team-pdf={p.id} className="group flex min-h-14 items-center gap-2 rounded-lg px-1.5 hover:bg-neutral-50">
              <button type="button" aria-label={`Import team PDF ${p.name}`} title="Import into Kanvas (opens a new tab)" onClick={() => void launchInNewTab({ kind: "importTeamPdf", id: p.id })} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-rose-100 bg-rose-50 text-rose-600">
                  <FileText size={20} />
                  <span data-pdf-badge="" className="absolute -bottom-1 -right-1 rounded bg-rose-600 px-1 text-[9px] font-bold leading-4 text-white">PDF</span>
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm">{p.name}</span>
                  <span className="block truncate text-xs text-neutral-500">
                    {creatorLabel(p)}
                    {p.size ? ` · ${Math.max(1, Math.round(p.size / 1024 / 1024))} MB` : ""}
                  </span>
                </span>
              </button>
              <button type="button" aria-label={`Preview team PDF ${p.name}`} title="Preview pages" onClick={() => openUploadImport({ source: "projects-team", teamPdf: { id: p.id, name: p.name }, teamFolderId: here })} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100">
                <Eye size={15} />
              </button>
              <button type="button" data-team-pdf-import="" onClick={() => void launchInNewTab({ kind: "importTeamPdf", id: p.id })} className="h-8 shrink-0 rounded-md bg-violet-600 px-2.5 text-xs font-medium text-white hover:bg-violet-700">
                Import
              </button>
              {p.canDelete && (
                <button type="button" aria-label={`Delete team PDF ${p.name}`} title="Delete PDF" onClick={() => confirm(`Delete “${p.name}” from the Kahani team library for everyone?`) && run(`del-${p.id}`, teamDrive.deleteItem(p.id), reload)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-red-600 opacity-0 hover:bg-red-50 focus:opacity-100 group-hover:opacity-100">
                  <Trash2 size={15} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <LoadMore next={data?.nextPageToken} busy={paged.loadingMore} onMore={paged.more} what="team-projects" />
    </div>
  );
}
