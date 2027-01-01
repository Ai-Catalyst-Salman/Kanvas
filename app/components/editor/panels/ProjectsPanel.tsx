"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ChevronRight, Cloud, Folder, FolderPlus, Loader2, MoreHorizontal, Plus, RefreshCw, RotateCcw, Search, Trash2, Upload, X } from "lucide-react";
import { openTeamFolder, openUploadImport, useWorkspaceNav, type ProjectsTab } from "@/store/workspace";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { canDeleteListed } from "@/lib/drive/rbac";
import { describeDriveError, type DriveFile } from "@/lib/drive/client";
import { ROOT_FOLDER_LABEL } from "@/lib/drive/config";
import type { DesignListing } from "@/lib/drive/repo";
import { relativeTime } from "@/lib/comments";
import { Menu, cx } from "../ui";
import { DriveThumb } from "../drive/DriveUI";
import { deleteForever, duplicateFile, getRepo, newDesign, openDesign, restoreFile, signIn, trashFile } from "../drive/driveRuntime";
import { openSaveTemplateDialog } from "@/store/savedTemplates";
import { designTypeOfFile } from "@/lib/designType";
import { SharedWithMeList, TypePill, useSharedDesigns } from "../../home/SharedWithMe";

/**
 * Batch 5: Projects (left rail). Easel's Google Drive folder: designs and
 * folders with breadcrumbs, New design / New folder, per-item Open, Rename,
 * Make a copy, Move to folder and Move to trash, plus a Trash view with
 * Restore / Delete forever. Rows have fixed heights, so loading and
 * refreshing don't shift the drawer. Batch 25: a "Shared with me" tab (designs
 * teammates shared, read-only actions only) and a design-type pill per row.
 */

type Crumb = { id: string; name: string };

/** Batch 32: Projects › Kahani Team (lazy): the shared company `Kanvas` folders and designs. */
const TeamProjects = dynamic(() => import("../drive/TeamDrive").then((m) => m.TeamProjects), { ssr: false, loading: () => <p className="h-14 text-sm text-neutral-500">Loading Kahani Team…</p> });
/** Batch 34: recursive Kahani Team name search (lazy). */
const TeamSearchResults = dynamic(() => import("../drive/TeamSearchResults").then((m) => m.TeamSearchResults), { ssr: false, loading: () => <p className="h-14 text-sm text-neutral-500">Searching Kahani Team…</p> });

/** Batch 34: one name-only search box (× clears; Esc clears first). */
export function NameSearch({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <label className="flex h-9 items-center gap-2 rounded-lg border border-neutral-300 px-2.5 focus-within:border-violet-500 focus-within:ring-1 focus-within:ring-violet-500">
      <Search size={15} className="shrink-0 text-neutral-400" />
      <input
        type="search"
        aria-label={label}
        placeholder="Search by name…"
        value={value}
        maxLength={100}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange("");
          } else if (e.key !== "Escape") e.stopPropagation();
        }}
        className="h-full min-w-0 flex-1 bg-transparent text-sm outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" aria-label="Clear search" onClick={() => onChange("")} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100 hover:text-neutral-900">
          <X size={14} />
        </button>
      )}
    </label>
  );
}

const nameMatch = (name: string, q: string) => !q.trim() || name.toLowerCase().includes(q.trim().toLowerCase());

function SignedOut() {
  const status = useDrive((s) => s.status);
  const hint = useDrive((s) => s.hint);
  const authError = useDrive((s) => s.authError);
  const domain = useDrive((s) => s.domain);
  const off = status === "unconfigured";
  return (
    <div className="space-y-3 text-sm">
      <div className="rounded-xl border border-neutral-200 p-4">
        <Cloud className="mb-2 text-violet-600" />
        <p className="font-medium">{status === "expired" ? "Reconnect Google Drive" : "Keep your designs in Google Drive"}</p>
        <p className="mt-1 text-xs leading-5 text-neutral-600">
          {off
            ? "Google sign-in isn't set up for this site, so designs are saved in this browser only."
            : status === "expired"
              ? `Your Google session ended${hint ? ` (${hint.email})` : ""}. Your work is still saved in this browser; reconnect to sync it to Drive.`
              : `Sign in to save designs, folders, uploads and brand kits in a “${ROOT_FOLDER_LABEL}” folder in your Drive. Kanvas reads its own files and the designs teammates share with you.`}
        </p>
        {!off && domain && (
          <p className="mt-1 text-xs leading-5 text-neutral-600" data-workspace-domain={domain}>
            Use your <span className="font-medium">@{domain}</span> Google account.
          </p>
        )}
        {!off && (
          <button
            type="button"
            disabled={status === "connecting"}
            onClick={() => void signIn()}
            className="mt-3 inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-violet-600 font-medium text-white hover:bg-violet-700 disabled:opacity-60"
          >
            {status === "connecting" ? <Loader2 size={16} className="animate-spin" /> : status === "expired" ? <RefreshCw size={16} /> : <Cloud size={16} />}
            {status === "expired" ? "Reconnect" : "Sign in with Google"}
          </button>
        )}
        {authError && (
          <p role="alert" className="mt-2 text-xs text-red-600">
            {authError}
          </p>
        )}
      </div>
      <p className="text-xs text-neutral-500">Until then, the open design is saved in this browser. Use File › Export JSON for a backup.</p>
    </div>
  );
}

interface ListState {
  /** Which request this result answers; loading = a newer request is pending. */
  key: string;
  listing: DesignListing | null;
  trash: DriveFile[] | null;
  error: string | null;
}

function useListing(folderId: string | null, trash: boolean) {
  const version = useDrive((s) => s.listVersion);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<ListState>({ key: "", listing: null, trash: null, error: null });
  const key = `${folderId}|${trash}|${version}|${tick}`;
  useEffect(() => {
    if (!folderId) return;
    let alive = true;
    const r = getRepo();
    (trash ? r.listTrash().then((t) => ({ trash: t, listing: null })) : r.listFolder(folderId).then((l) => ({ listing: l, trash: null })))
      .then((v) => alive && setState({ key, ...v, error: null }))
      .catch((e) => alive && setState({ key, listing: null, trash: null, error: describeDriveError(e) }));
    return () => {
      alive = false;
    };
  }, [folderId, trash, key]);
  // Keep showing the previous list while a refresh loads (no flash, no height change), unless the view changed.
  const sameView = state.key.split("|").slice(0, 2).join("|") === `${folderId}|${trash}`;
  return {
    listing: sameView ? state.listing : null,
    trash: sameView ? state.trash : null,
    error: state.key === key ? state.error : null,
    loading: state.key !== key,
    reload: () => setTick((t) => t + 1),
  };
}

function Row({ children, active }: { children: React.ReactNode; active?: boolean }) {
  return <li className={cx("group flex h-14 items-center gap-2 rounded-lg px-1.5", active ? "bg-violet-50" : "hover:bg-neutral-50")}>{children}</li>;
}

const run = (p: Promise<unknown>, setError: (e: string | null) => void) => {
  setError(null);
  p.catch((e) => setError(describeDriveError(e)));
};

export function ProjectsPanel() {
  const status = useDrive((s) => s.status);
  const rootId = useDrive((s) => s.rootId);
  const openId = useDrive((s) => s.fileId);
  const [path, setPath] = useState<Crumb[]>([]);
  // Batch 34: the tab can be requested from elsewhere (File › Move › To Kahani Team, a search hit).
  const view = useWorkspaceNav((s) => s.projectsTab);
  const setView = (v: ProjectsTab) => useWorkspaceNav.setState({ projectsTab: v });
  const [q, setQ] = useState("");
  // Closing the drawer forgets the tab (as before Batch 34: Projects reopens on Designs).
  useEffect(() => () => useWorkspaceNav.setState({ projectsTab: "designs" }), []);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // A path from another session / account (different root) falls back to the root.
  const crumbs = rootId ? (path[0]?.id === rootId ? path : [{ id: rootId, name: ROOT_FOLDER_LABEL }]) : [];
  const folderId = crumbs.at(-1)?.id ?? null;
  const { listing, trash, error, loading, reload } = useListing(status === "signedIn" && view !== "shared" && view !== "team" ? folderId : null, view === "trash");
  const shared = useSharedDesigns(status === "signedIn" && view === "shared");

  if (status !== "signedIn") return <SignedOut />;
  if (!rootId) return <p className="text-sm text-neutral-500">Connecting to Google Drive…</p>;

  const dialog = (d: NonNullable<ReturnType<typeof useDrive.getState>["dialog"]>) => useDrive.getState().set({ dialog: d });
  const open = (f: DriveFile) => {
    setBusyId(f.id);
    setActionError(null);
    openDesign(f.id)
      .catch((e) => setActionError(describeDriveError(e)))
      .finally(() => setBusyId(null));
  };
  const enter = (f: DriveFile) => setPath([...crumbs, { id: f.id, name: f.name }]);

  return (
    <div className="space-y-3" data-projects-folder={folderId ?? ""}>
      <div role="tablist" aria-label="Projects view" className="flex h-9 gap-0.5 rounded-lg bg-neutral-100 p-1">
        {(["designs", "shared", "team", "trash"] as const).map((v) => (
          <button key={v} role="tab" type="button" data-projects-tab={v} aria-selected={view === v} onClick={() => setView(v)} className={cx("min-w-fit flex-auto whitespace-nowrap rounded-md px-1.5 text-[13px] font-medium", view === v ? "bg-white shadow-sm" : "text-neutral-600 hover:text-neutral-900")}>
            {v === "designs" ? (
              "Designs"
            ) : v === "shared" ? (
              <span>
                Shared<span className="sr-only"> with me</span>
              </span>
            ) : v === "team" ? (
              <span title="Kahani Team (Kanvas)">
                <span className="sr-only">Kahani </span>Team
              </span>
            ) : (
              "Trash"
            )}
          </button>
        ))}
      </div>
      <NameSearch value={q} onChange={setQ} label={view === "team" ? "Search Kahani Team by name" : "Search by name"} />
      {view === "shared" && <SharedWithMeList state={shared} layout="rows" filter={q} />}
      {view === "team" && (q.trim() ? <TeamSearchResults q={q} onFolder={(id) => (setQ(""), openTeamFolder(id))} /> : <TeamProjects />)}

      {view === "designs" && (
        <>
          <nav aria-label="Folder path" className="flex h-6 items-center gap-0.5 overflow-hidden text-xs text-neutral-600">
            {crumbs.map((c, i) => (
              <span key={c.id} className="flex min-w-0 items-center gap-0.5">
                {i > 0 && <ChevronRight size={12} className="shrink-0" />}
                <button type="button" aria-current={i === crumbs.length - 1 ? "page" : undefined} onClick={() => setPath(crumbs.slice(0, i + 1))} className="truncate rounded px-1 hover:bg-neutral-100 aria-[current=page]:font-semibold aria-[current=page]:text-neutral-900">
                  {c.name}
                </button>
              </span>
            ))}
          </nav>
          {/* Batch 35: + Upload (images, PDF, PowerPoint, .kanvas.json) next to New design / New folder. */}
          <div className="flex flex-wrap gap-2" data-projects-actions="">
            <button type="button" onClick={() => run(newDesign(folderId), setActionError)} className="inline-flex h-9 min-w-fit flex-[2_1_auto] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-violet-600 px-3 text-sm font-medium text-white hover:bg-violet-700">
              <Plus size={16} /> New design
            </button>
            <button type="button" onClick={() => folderId && dialog({ kind: "newFolder", parentId: folderId })} className="inline-flex h-9 min-w-fit flex-[1_1_auto] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-50">
              <FolderPlus size={16} /> New folder
            </button>
            <button type="button" data-projects-upload="" onClick={() => openUploadImport({ source: "projects" })} className="inline-flex h-9 min-w-fit flex-[1_1_auto] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-neutral-300 px-3 text-sm font-medium hover:bg-neutral-50">
              <Upload size={16} /> Upload
            </button>
          </div>
        </>
      )}

      {view !== "shared" && view !== "team" && (
      <p role="alert" className="min-h-4 text-xs text-red-600">
        {actionError ?? error}
      </p>
      )}
      {view === "shared" || view === "team" ? null : loading && !listing && !trash ? (
        <p className="flex h-14 items-center gap-2 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" /> Loading…
        </p>
      ) : view === "designs" && listing ? (
        listing.folders.length + listing.designs.length === 0 || (q.trim() && ![...listing.folders, ...listing.designs].some((f) => nameMatch(f.name, q))) ? (
          <p className="flex h-14 items-center text-sm text-neutral-500">{q.trim() ? `Nothing in this folder is named “${q.trim()}”.` : "This folder is empty."}</p>
        ) : (
          <ul aria-label="Designs and folders" className="space-y-0.5">
            {listing.folders.filter((f) => nameMatch(f.name, q)).map((f) => (
              <Row key={f.id}>
                <button type="button" aria-label={`Open folder ${f.name}`} onClick={() => enter(f)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
                    <Folder size={20} />
                  </span>
                  <span className="truncate text-sm">{f.name}</span>
                </button>
                <Menu
                  label={`More options for ${f.name}`}
                  trigger={<MoreHorizontal size={16} />}
                  triggerClassName="h-8 w-8 justify-center px-0 text-neutral-600 hover:bg-neutral-200"
                  items={[
                    { label: "Open", onSelect: () => enter(f) },
                    { label: "Rename…", onSelect: () => dialog({ kind: "rename", fileId: f.id, name: f.name, isFolder: true }) },
                    { label: "Move to folder…", onSelect: () => dialog({ kind: "move", fileId: f.id, name: f.name, isFolder: true, fromFolderId: folderId }) },
                    { label: "Move to trash", onSelect: () => confirm(`Move the folder “${f.name}” and everything in it to the trash?`) && run(trashFile(f.id), setActionError) },
                  ]}
                />
              </Row>
            ))}
            {listing.designs.filter((f) => nameMatch(f.name, q)).map((f) => (
              <Row key={f.id} active={f.id === openId}>
                <button type="button" aria-label={`Open design ${f.name}`} disabled={busyId === f.id} onClick={() => open(f)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <DriveThumb file={f} className="h-11 w-11 shrink-0 rounded-md border border-neutral-200" />
                  <span className="min-w-0">
                    <span className="block truncate text-sm">{f.name}</span>
                    <span className="flex min-w-0 items-center gap-1.5">
                      <TypePill label={designTypeOfFile(f).label} className="h-4 px-1.5 text-[10px]" />
                      <span className="truncate text-xs text-neutral-500">{busyId === f.id ? "Opening…" : f.id === openId ? "Open now" : f.modifiedTime ? `Edited ${relativeTime(f.modifiedTime)}` : ""}</span>
                    </span>
                  </span>
                </button>
                <Menu
                  label={`More options for ${f.name}`}
                  trigger={<MoreHorizontal size={16} />}
                  triggerClassName="h-8 w-8 justify-center px-0 text-neutral-600 hover:bg-neutral-200"
                  items={[
                    { label: "Open", onSelect: () => open(f) },
                    { label: "Rename…", onSelect: () => dialog({ kind: "rename", fileId: f.id, name: f.id === openId ? useEditor.getState().doc.title : f.name }) },
                    { label: "Make a copy", onSelect: () => run(duplicateFile(f.id, f.name), setActionError) },
                    { label: "Save as template…", onSelect: () => openSaveTemplateDialog(f.id === openId ? { name: f.name } : { fileId: f.id, name: f.name }) },
                    { label: "Move to folder…", onSelect: () => dialog({ kind: "move", fileId: f.id, name: f.name, fromFolderId: folderId }) },
                    // Batch 21: only the owner can delete (trashFile refuses too, before any request).
                    { label: "Move to trash", disabled: !canDeleteListed(f), onSelect: () => run(trashFile(f.id), setActionError) },
                  ]}
                />
              </Row>
            ))}
          </ul>
        )
      ) : view === "trash" && trash ? (
        trash.length === 0 ? (
          <p className="flex h-14 items-center text-sm text-neutral-500">Trash is empty.</p>
        ) : (
          <ul aria-label="Trash" className="space-y-0.5">
            {trash.filter((f) => nameMatch(f.name, q)).map((f) => {
              const folder = f.appProperties?.easel === "folder";
              return (
                <Row key={f.id}>
                  {folder ? (
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600">
                      <Folder size={20} />
                    </span>
                  ) : (
                    <DriveThumb file={f} className="h-11 w-11 shrink-0 rounded-md border border-neutral-200" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-sm">{f.name}</span>
                  <button type="button" aria-label={`Restore ${f.name}`} title="Restore" onClick={() => run(restoreFile(f.id), setActionError)} className="flex h-8 w-8 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-200">
                    <RotateCcw size={16} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${f.name} forever`}
                    title="Delete forever"
                    disabled={!canDeleteListed(f)}
                    onClick={() => confirm(`Delete “${f.name}” forever? This can't be undone.`) && run(deleteForever(f.id), setActionError)}
                    className="flex h-8 w-8 items-center justify-center rounded-md text-red-600 hover:bg-red-50"
                  >
                    <Trash2 size={16} />
                  </button>
                </Row>
              );
            })}
          </ul>
        )
      ) : null}
      {view !== "shared" && view !== "team" && !loading && error && (
        <button type="button" onClick={reload} className="text-xs font-medium text-violet-700 hover:underline">
          Try again
        </button>
      )}
    </div>
  );
}
