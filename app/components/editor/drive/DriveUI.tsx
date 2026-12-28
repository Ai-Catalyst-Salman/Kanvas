"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Cloud, CloudOff, FileImage, Folder, FolderPlus, Loader2, RefreshCw, TriangleAlert, X } from "lucide-react";
import { useEditor } from "@/store/editor";
import { useDrive } from "@/store/drive";
import { activeRoleOf } from "@/lib/drive/rbac";
import { useApp } from "@/store/app";
import type { DriveFile } from "@/lib/drive/client";
import { describeDriveError } from "@/lib/drive/client";
import { ROOT_FOLDER_NAME } from "@/lib/drive/config";
// Initials for the account avatar (no remote photo: no third-party request from the top bar).
import { initials } from "@/lib/home";
import type { MenuItem } from "../ui";
import { cx } from "../ui";
import { createFolder, defaultSaveFolder, getRepo, moveFile, renameFile, saveAs, saveNow, saveToFolder, saveWithFeedback, signIn, trashFile, type FolderRef } from "./driveRuntime";
import { DriveFolderPicker } from "./DriveFolderPicker";
import { showToast } from "@/store/app";
import { AccountPopover, useDismiss } from "./AccountPopover";

/** Open the Projects drawer (never toggles it closed, unlike clicking the rail tab). */
export const showProjects = () => {
  useApp.getState().set({ view: "editor", ctxMenu: null });
  useEditor.setState({ railTab: "projects", drawerOpen: true, sidePanel: null, crop: null, drawing: false });
};

// ---------------------------------------------------------------- top bar: account badge

/** Fixed-width slot: switching between states never moves the rest of the top bar. */
export function AccountBadge() {
  const status = useDrive((s) => s.status);
  const user = useDrive((s) => s.user);
  const hint = useDrive((s) => s.hint);
  const authError = useDrive((s) => s.authError);
  const domain = useDrive((s) => s.domain);
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useDismiss(open, ref, close);

  const btn = "inline-flex h-9 items-center justify-center gap-1.5 rounded-md text-sm font-medium";
  let body: React.ReactNode;
  if (status === "signedIn" && user) {
    body = (
      <button
        role="menuitem"
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Google account: ${user.displayName || user.emailAddress}`}
        title={`${user.displayName}\n${user.emailAddress}`}
        onClick={() => setOpen((o) => !o)}
        className="flex h-9 w-9 items-center justify-center rounded-full bg-amber-300 text-xs font-semibold text-neutral-900 ring-2 ring-white/40 hover:ring-white"
      >
        {initials(user.displayName || user.emailAddress)}
      </button>
    );
  } else if (status === "connecting") {
    body = (
      <button role="menuitem" type="button" disabled aria-label="Connecting to Google Drive" className={cx(btn, "w-full bg-white/15 px-3 opacity-80")}>
        <Loader2 size={15} className="animate-spin" /> Connecting
      </button>
    );
  } else if (status === "expired") {
    body = (
      <button
        role="menuitem"
        type="button"
        aria-label={`Reconnect Google Drive${hint ? ` as ${hint.email}` : ""}`}
        title={authError ?? `Reconnect${hint ? ` as ${hint.email}` : ""} to keep saving to Google Drive`}
        onClick={() => void signIn()}
        className={cx(btn, "w-full bg-amber-300 px-3 text-neutral-900 hover:bg-amber-200")}
      >
        <RefreshCw size={15} /> Reconnect
      </button>
    );
  } else {
    const off = status === "unconfigured";
    body = (
      <button
        role="menuitem"
        type="button"
        aria-label="Sign in with Google"
        disabled={off}
        title={
          off
            ? "Google sign-in isn't set up for this site (missing OAuth client id). Designs stay in this browser."
            : (authError ?? `Sign in${domain ? ` with your @${domain} Google account` : ""} to save designs, uploads and brand kits to your Google Drive`)
        }
        onClick={() => void signIn()}
        className={cx(btn, "w-full bg-white/15 px-3 hover:bg-white/25 disabled:opacity-50")}
      >
        <Cloud size={15} /> Sign in
      </button>
    );
  }

  return (
    <div ref={ref} className="relative flex w-[112px] shrink-0 justify-end" data-drive-status={status}>
      {body}
      {open && user && <AccountPopover className="right-0 top-full mt-2" onClose={() => setOpen(false)} onNavigate={{ label: "Open Projects", run: showProjects, icon: "projects" }} />}
    </div>
  );
}

// ---------------------------------------------------------------- top bar: save status

/** One status line for both stores: Drive when signed in, the browser otherwise. Fixed width (no top-bar shift). */
export function SaveStatus({ local }: { local: "saved" | "saving" | "error" }) {
  const status = useDrive((s) => s.status);
  const sync = useDrive((s) => s.sync);
  const error = useDrive((s) => s.syncError);
  const folderName = useDrive((s) => s.folderName);
  const native = useDrive((s) => s.native);
  let icon: React.ReactNode;
  let text: string;
  if (status === "signedIn" && sync !== "local") {
    if (sync === "saving") [icon, text] = [<Loader2 key="i" size={14} className="animate-spin" />, "Saving to Drive…"];
    // Batch 8: where it went ("Saved to Client A").
    else if (sync === "saved") [icon, text] = [<Check key="i" size={14} />, folderName ? `Saved to ${folderName}` : "Saved to Drive"];
    else if (sync === "offline") [icon, text] = [<CloudOff key="i" size={14} />, "Offline · saved in this browser"];
    else {
      // Batch 8: a failed save says so and offers Retry (the design stays in this browser meanwhile).
      return (
        <span role="status" title={error ?? "Not saved to Drive"} data-sync="error" className="ml-2 inline-flex w-[200px] shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap text-xs text-white/80">
          <TriangleAlert size={14} className="shrink-0" />
          <span className="truncate">Save failed</span>
          <button type="button" onClick={() => void saveNow({ thumbnail: true })} className="shrink-0 rounded px-1 font-semibold text-white underline hover:bg-white/10">
            Retry
          </button>
        </span>
      );
    }
  } else if (status === "expired") {
    [icon, text] = [<CloudOff key="i" size={14} />, local === "error" ? "Not saved" : "Saved in this browser · reconnect"];
  } else if (local === "saving") [icon, text] = [<Loader2 key="i" size={14} className="animate-spin" />, "Saving…"];
  else if (local === "saved") [icon, text] = [<Check key="i" size={14} />, "Saved in this browser"];
  else [icon, text] = [<CloudOff key="i" size={14} />, "Not saved (design too large for local storage)"];
  // Batch 26: the native copy's state, honestly (tooltip + screen readers; the visible line keeps its width).
  const nativeNote =
    status === "signedIn" && sync === "saved" && native
      ? native.state === "synced"
        ? `(${native.ext} synced)`
        : native.state === "syncing"
          ? `(${native.ext} syncing…)`
          : native.state === "retrying"
            ? `(${native.ext} sync retrying…${native.error ? ` ${native.error}` : ""})`
            : `(${native.ext} sync failed${native.error ? `: ${native.error}` : ""} — press Ctrl+S to retry)`
      : null;
  return (
    <span role="status" title={error ?? (nativeNote ? `${text} ${nativeNote}` : text)} data-sync={status === "signedIn" ? sync : "local"} data-native={nativeNote ? native!.state : undefined} className="ml-2 inline-flex w-[200px] shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap text-xs text-white/80">
      {icon}
      <span className="truncate">{text}</span>
      {nativeNote && <span className="sr-only"> {nativeNote}</span>}
    </span>
  );
}

// ---------------------------------------------------------------- File menu

export function useDriveFileItems(): MenuItem[] {
  const status = useDrive((s) => s.status);
  const fileId = useDrive((s) => s.fileId);
  const isOwner = useDrive((s) => activeRoleOf(s)) === "owner";
  const title = useEditor((s) => s.doc.title);
  if (status === "unconfigured") return [{ label: "Save to Google Drive (not configured)", disabled: true }];
  if (status !== "signedIn") return [{ label: status === "expired" ? "Reconnect Google Drive" : "Sign in to save to Google Drive…", onSelect: () => void signIn() }];
  const open = (d: NonNullable<ReturnType<typeof useDrive.getState>["dialog"]>) => useDrive.getState().set({ dialog: d });
  return [
    { label: "Save to Drive", hint: "Ctrl+S", onSelect: () => void saveWithFeedback() },
    { label: "Save to folder…", onSelect: () => open({ kind: "saveTo" }) },
    { label: "Make a copy…", onSelect: () => open({ kind: "saveAs", name: `Copy of ${title || "design"}` }) },
    { label: "Rename…", disabled: !fileId, onSelect: () => fileId && open({ kind: "rename", fileId, name: title }) },
    { label: "Move to folder…", disabled: !fileId, onSelect: () => fileId && open({ kind: "move", fileId, name: title, fromFolderId: useDrive.getState().folderId }) },
    { label: "Open from Drive…", onSelect: showProjects },
    {
      label: "Move to trash",
      disabled: !fileId || !isOwner, // Batch 21: only the owner deletes
      onSelect: () => fileId && confirm(`Move “${title}” to the trash? You can restore it from Projects › Trash.`) && void trashFile(fileId).catch(() => undefined),
    },
  ];
}

// ---------------------------------------------------------------- dialogs

function DialogShell({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>("input,[data-autofocus]")?.focus();
  }, []);
  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/30"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape") onClose();
      }}
    >
      <div ref={ref} role="dialog" aria-modal="true" aria-label={label} className="w-[400px] rounded-xl bg-white p-4 text-neutral-900 shadow-2xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">{label}</h2>
          <button type="button" aria-label="Close" onClick={onClose} className="flex h-8 w-8 items-center justify-center rounded-md hover:bg-neutral-100">
            <X size={16} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** Folder of the open design (or where it will be saved), for "Make a copy" and "Save to folder". */
function currentFolder(): FolderRef | null {
  const d = useDrive.getState();
  if (d.folderId && d.folderName) return { id: d.folderId, name: d.folderName };
  return defaultSaveFolder();
}

function NameDialog({ label, field, initial, action, onClose }: { label: string; field: string; initial: string; action: string; onClose: () => void; }) {
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const d = useDrive((s) => s.dialog);
  // Batch 8: "Make a copy" can go to another folder.
  const [folder, setFolder] = useState<FolderRef | null>(() => currentFolder());
  const [picking, setPicking] = useState(false);
  async function submit() {
    if (!value.trim() || !d) return;
    setBusy(true);
    setError(null);
    try {
      if (d.kind === "rename") await renameFile(d.fileId, value);
      else if (d.kind === "renameLocal") useEditor.getState().setTitle(value.trim().slice(0, 200));
      else if (d.kind === "saveAs") await saveAs(value, folder);
      else if (d.kind === "newFolder") await createFolder(value, d.parentId);
      onClose();
    } catch (e) {
      setError(describeDriveError(e));
      setBusy(false);
    }
  }
  return (
    <DialogShell label={label} onClose={onClose}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="block text-xs text-neutral-600">
          {field}
          <input
            value={value}
            maxLength={200}
            onChange={(e) => setValue(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            className="mt-1 h-10 w-full rounded-md border border-neutral-300 px-2 text-sm text-neutral-900 outline-none focus:border-violet-500"
          />
        </label>
        {d?.kind === "saveAs" && (
          <div className="mt-2 flex items-center gap-2 text-xs text-neutral-600">
            <Folder size={14} className="shrink-0" />
            <span className="min-w-0 flex-1 truncate" data-copy-folder={folder?.id ?? ""}>
              In {folder?.name ?? ROOT_FOLDER_NAME}
            </span>
            <button type="button" onClick={() => setPicking(true)} className="rounded-md border border-neutral-300 px-2 py-1 text-xs font-medium hover:bg-neutral-50">
              Change folder…
            </button>
          </div>
        )}
        <p role="alert" className="mt-1 min-h-4 text-xs text-red-600">
          {error}
        </p>
        <div className="mt-2 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-50">
            Cancel
          </button>
          <button type="submit" disabled={busy || !value.trim()} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40">
            {busy && <Loader2 size={14} className="animate-spin" />} {action}
          </button>
        </div>
      </form>
      {picking && (
        <DriveFolderPicker
          title="Choose a folder for the copy"
          initial={folder}
          confirmLabel="Use this folder"
          onCancel={() => setPicking(false)}
          onConfirm={(r) => {
            setFolder(r.folder);
            setPicking(false);
          }}
        />
      )}
    </DialogShell>
  );
}

/** Batch 8: File › Save to folder… (the open design is created in, or moved to, the chosen folder). */
function SaveToDialog({ onClose }: { onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [makeDefault, setMakeDefault] = useState(false);
  return (
    <DriveFolderPicker
      title="Save to a Google Drive folder"
      initial={currentFolder()}
      confirmLabel="Save here"
      busy={busy}
      error={error}
      onCancel={onClose}
      onConfirm={async ({ folder }) => {
        setBusy(true);
        setError(null);
        try {
          const ok = await saveToFolder(folder, { makeDefault });
          if (!ok) throw new Error(useDrive.getState().syncError ?? "The design couldn't be saved to Drive.");
          showToast(`Saved to ${folder.name}`);
          onClose();
        } catch (e) {
          setError(`${describeDriveError(e)} Your changes are kept in this browser.`);
          setBusy(false);
        }
      }}
    >
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} className="h-4 w-4 accent-violet-600" />
        Save new designs here by default
      </label>
    </DriveFolderPicker>
  );
}

/**
 * Batch 8: the Drive session ended while editing. A fixed overlay (no layout
 * shift); every edit keeps going to the browser autosave until re-authenticated.
 */
export function SessionExpiredBanner() {
  const lost = useDrive((s) => s.sessionLost);
  const status = useDrive((s) => s.status);
  if (!lost || status === "signedIn") return null;
  return (
    <div role="alert" data-session-expired="" className="fixed left-1/2 top-16 z-[70] flex -translate-x-1/2 items-center gap-3 rounded-lg bg-amber-50 px-4 py-2 text-sm text-amber-900 shadow-lg ring-1 ring-amber-200">
      <TriangleAlert size={16} className="shrink-0" />
      <span>Session expired: your edits are safe in this browser.</span>
      <button type="button" onClick={() => void signIn()} disabled={status === "connecting"} className="rounded-md bg-amber-600 px-3 py-1 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
        Re-authenticate
      </button>
      <button type="button" aria-label="Dismiss" onClick={() => useDrive.getState().set({ sessionLost: false })} className="rounded p-1 hover:bg-amber-100">
        <X size={14} />
      </button>
    </div>
  );
}

/** Move to folder: Easel's folder tree (root first), with "New folder" inside the selected one. */
function MoveDialog({ fileId, name, isFolder, fromFolderId, onClose }: { fileId: string; name: string; isFolder?: boolean; fromFolderId?: string | null; onClose: () => void }) {
  const rootId = useDrive((s) => s.rootId);
  const [folders, setFolders] = useState<DriveFile[] | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newName, setNewName] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    getRepo()
      .listAllFolders()
      .then((f) => alive && setFolders(f))
      .catch((e) => alive && setError(describeDriveError(e)));
    return () => {
      alive = false;
    };
  }, [reload]);

  // Depth-first tree from the root; a folder can't move into itself or its descendants.
  const rows = useMemo(() => {
    if (!rootId || !folders) return [];
    const kids = new Map<string, DriveFile[]>();
    for (const f of folders) for (const p of f.parents ?? []) kids.set(p, [...(kids.get(p) ?? []), f]);
    const out: { id: string; name: string; depth: number }[] = [{ id: rootId, name: ROOT_FOLDER_NAME, depth: 0 }];
    const walk = (id: string, depth: number) => {
      for (const f of kids.get(id) ?? []) {
        if (isFolder && f.id === fileId) continue;
        out.push({ id: f.id, name: f.name, depth });
        walk(f.id, depth + 1);
      }
    };
    walk(rootId, 1);
    return out;
  }, [folders, rootId, isFolder, fileId]);

  async function addFolder() {
    const parent = target ?? rootId;
    if (!parent || !newName.trim()) return;
    setBusy(true);
    try {
      const f = await createFolder(newName, parent);
      setNewName("");
      setTarget(f.id);
      setReload((r) => r + 1);
    } catch (e) {
      setError(describeDriveError(e));
    } finally {
      setBusy(false);
    }
  }

  async function move() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      await moveFile(fileId, target);
      onClose();
    } catch (e) {
      setError(describeDriveError(e));
      setBusy(false);
    }
  }

  return (
    <DialogShell label={`Move “${name}”`} onClose={onClose}>
      <div role="radiogroup" aria-label="Destination folder" className="h-56 overflow-y-auto rounded-lg border border-neutral-200 p-1">
        {!folders && !error && <p className="px-2 py-2 text-sm text-neutral-500">Loading folders…</p>}
        {rows.map((r) => (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={target === r.id}
            disabled={r.id === fromFolderId}
            onClick={() => setTarget(r.id)}
            style={{ paddingLeft: 8 + r.depth * 16 }}
            className={cx("flex h-9 w-full items-center gap-2 rounded-md pr-2 text-left text-sm disabled:opacity-40", target === r.id ? "bg-violet-100 text-violet-800" : "hover:bg-neutral-100")}
          >
            <Folder size={16} className="shrink-0" />
            <span className="truncate">{r.name}</span>
            {r.id === fromFolderId && <span className="ml-auto text-xs text-neutral-500">Current</span>}
          </button>
        ))}
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void addFolder();
        }}
      >
        <input
          aria-label="New folder name"
          placeholder="New folder name"
          value={newName}
          maxLength={120}
          onChange={(e) => setNewName(e.target.value)}
          className="h-9 min-w-0 flex-1 rounded-md border border-neutral-300 px-2 text-sm outline-none focus:border-violet-500"
        />
        <button type="submit" disabled={busy || !newName.trim() || !folders} className="inline-flex items-center gap-1 rounded-md border border-neutral-300 px-2.5 text-sm hover:bg-neutral-50 disabled:opacity-40">
          <FolderPlus size={15} /> Create
        </button>
      </form>
      <p role="alert" className="mt-1 min-h-4 text-xs text-red-600">
        {error}
      </p>
      <div className="mt-1 flex justify-end gap-2">
        <button type="button" onClick={onClose} className="rounded-lg border border-neutral-300 px-3 py-2 text-sm hover:bg-neutral-50">
          Cancel
        </button>
        <button type="button" data-autofocus onClick={() => void move()} disabled={busy || !target || target === fromFolderId} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white hover:bg-violet-700 disabled:opacity-40">
          Move here
        </button>
      </div>
    </DialogShell>
  );
}

export function DriveDialogHost() {
  const d = useDrive((s) => s.dialog);
  const close = () => useDrive.getState().set({ dialog: null });
  if (!d) return null;
  if (d.kind === "saveTo") return <SaveToDialog onClose={close} />;
  if (d.kind === "move") return <MoveDialog fileId={d.fileId} name={d.name} isFolder={d.isFolder} fromFolderId={d.fromFolderId} onClose={close} />;
  if (d.kind === "rename" || d.kind === "renameLocal") return <NameDialog label={d.kind === "rename" && d.isFolder ? "Rename folder" : "Rename design"} field="Name" initial={d.name} action="Rename" onClose={close} />;
  if (d.kind === "saveAs") return <NameDialog label="Make a copy" field="Name of the copy" initial={d.name} action="Save copy" onClose={close} />;
  return <NameDialog label="New folder" field="Folder name" initial="" action="Create folder" onClose={close} />;
}

// ---------------------------------------------------------------- thumbnails

/** Drive thumbnail with a stable box; falls back to an icon (designs) or to `fallback` (media). */
export function DriveThumb(props: { file: DriveFile; className?: string; fallback?: () => Promise<string> }) {
  // Remount when Drive hands out a new thumbnail URL (fresh state instead of an effect reset).
  return <ThumbInner key={`${props.file.id}:${props.file.thumbnailLink ?? ""}`} {...props} />;
}

function ThumbInner({ file, className, fallback }: { file: DriveFile; className?: string; fallback?: () => Promise<string> }) {
  const [src, setSrc] = useState<string | null>(file.thumbnailLink ?? null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (src || failed || !fallback) return;
    let alive = true;
    fallback()
      .then((s) => alive && setSrc(s))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [src, failed, fallback]);
  return (
    <span className={cx("flex items-center justify-center overflow-hidden bg-neutral-100 text-neutral-400", className)}>
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          draggable={false}
          className="h-full w-full object-cover"
          onError={() => {
            if (fallback && src === file.thumbnailLink) setSrc(null);
            else setFailed(true);
          }}
        />
      ) : fallback && !failed ? (
        <Loader2 size={16} className="animate-spin" />
      ) : (
        <FileImage size={20} />
      )}
    </span>
  );
}
