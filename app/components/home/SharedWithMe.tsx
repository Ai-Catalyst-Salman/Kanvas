"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RefreshCw, Users } from "lucide-react";
import { useDrive } from "@/store/drive";
import { relativeTime } from "@/lib/comments";
import { describeDriveError } from "@/lib/drive/client";
import { DRIVE_FULL_SCOPE, DRIVE_READONLY_SCOPE, WORKSPACE_DOMAIN } from "@/lib/drive/config";
import { launchInNewTab } from "@/lib/editorLaunch";
import { cx } from "../editor/ui";
import { DriveThumb } from "../editor/drive/DriveUI";
import { initials } from "@/lib/home";
import { grantScopes, hasSessionScope, listSharedWithMe, type SharedDesign } from "../editor/drive/driveRuntime";
import { openSharedDesign } from "./homeActions";

/**
 * Batch 25: "Shared with me" (Home and Projects). Kanvas designs other
 * @kahanievents.in accounts shared with this one, read with the
 * `drive.readonly` scope every sign-in now asks for. Each entry shows its
 * thumbnail, title, design type, the Batch 21 role (Can edit / Can view), who
 * shared it and when it changed. Nothing here can delete, trash, rename, move
 * or share: those are the owner's. Can view opens /view/<id>; Can edit opens
 * the editor as "editor" (see openSharedDesign).
 */

export const SHARED_EMPTY = `No designs shared with you yet. Designs teammates share with your @${WORKSPACE_DOMAIN} account appear here.`;

export interface SharedState {
  items: SharedDesign[] | null;
  error: string | null;
  loading: boolean;
  /** This tab's token can't read shared files (the scope was declined at sign-in). */
  needsAccess: boolean;
  reload: () => void;
}

/** The list, loaded when `enabled` (signed in) and re-read on `reload` or after any Drive change (listVersion). */
export function useSharedDesigns(enabled: boolean): SharedState {
  const version = useDrive((s) => s.listVersion);
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<{ key: string; items: SharedDesign[] | null; error: string | null }>({ key: "", items: null, error: null });
  const key = `${enabled}|${version}|${tick}`;
  const canRead = enabled && hasSessionScope(DRIVE_READONLY_SCOPE);
  useEffect(() => {
    if (!enabled || !canRead) return;
    let alive = true;
    listSharedWithMe()
      .then((items) => alive && setState({ key, items, error: null }))
      .catch((e) => alive && setState({ key, items: null, error: describeDriveError(e) }));
    return () => {
      alive = false;
    };
  }, [enabled, canRead, key]);
  return {
    items: enabled ? state.items : null,
    error: enabled && state.key === key ? state.error : null,
    loading: enabled && canRead && state.key !== key,
    needsAccess: enabled && !canRead,
    reload: () => setTick((t) => t + 1),
  };
}

export function RoleBadge({ role }: { role: SharedDesign["role"] }) {
  return (
    <span data-shared-role={role} className={cx("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-[11px] font-medium", role === "editor" ? "bg-violet-100 text-violet-700" : "bg-neutral-100 text-neutral-600")}>
      {role === "editor" ? "Can edit" : "Can view"}
    </span>
  );
}

export function TypePill({ label, className }: { label: string; className?: string }) {
  return (
    <span data-design-type={label} className={cx("inline-flex h-5 shrink-0 items-center rounded-full bg-sky-50 px-2 text-[11px] font-medium text-sky-700", className)}>
      {label}
    </span>
  );
}

/** Shared with me, as Home cards (`layout="grid"`) or Projects rows (`layout="rows"`). */
/** Batch 34: a teammate's initials on a card (Shared with me / Kahani Team). */
export function CreatorBadge({ name, className }: { name: string; className?: string }) {
  return (
    <span data-creator-badge="" title={name} aria-label={`By ${name}`} className={cx("flex h-6 w-6 items-center justify-center rounded-full bg-white text-[10px] font-semibold text-violet-700 shadow ring-1 ring-black/5", className)}>
      {initials(name)}
    </span>
  );
}

/** Batch 35: `newTab` (Home): a Can edit design opens the editor in a new tab (`/?file=`), Canva-style. */
export function SharedWithMeList({ state, layout, filter = "", newTab }: { state: SharedState; layout: "grid" | "rows"; filter?: string; newTab?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = (s: SharedDesign) => {
    setError(null);
    if (newTab && s.role === "editor" && hasSessionScope(DRIVE_FULL_SCOPE) && launchInNewTab({ kind: "file", id: s.file.id }) !== "refused") return;
    setBusy(s.file.id);
    // Called straight from the click: a Can edit card may open Google's consent popup on this tick.
    openSharedDesign(s, (href) => router.push(href))
      .catch((e) => setError(describeDriveError(e)))
      .finally(() => setBusy(null));
  };
  const grid = layout === "grid";
  return (
    <div data-shared-with-me={layout} className="min-w-0">
      <div className="mb-2 flex min-h-8 items-center justify-between gap-2">
        <p role="alert" className="min-w-0 text-xs text-red-600">
          {error ?? state.error}
        </p>
        <button type="button" onClick={state.reload} disabled={state.loading || state.needsAccess} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium text-violet-700 hover:bg-violet-50 disabled:opacity-50">
          <RefreshCw size={14} className={state.loading ? "animate-spin" : undefined} /> Refresh
        </button>
      </div>
      {state.needsAccess ? (
        <div className="rounded-xl border border-neutral-200 p-4 text-sm">
          <p className="text-neutral-700">Allow Kanvas to read the designs teammates share with you (read-only).</p>
          <button
            type="button"
            onClick={() => void grantScopes([DRIVE_READONLY_SCOPE]).then((r) => (r ? setError("Kanvas couldn't get access to shared designs. Try again.") : state.reload()))}
            className="mt-3 inline-flex h-9 items-center rounded-lg bg-violet-600 px-3 font-medium text-white hover:bg-violet-700"
          >
            Allow access
          </button>
        </div>
      ) : !state.items ? (
        <p className="flex h-14 items-center gap-2 text-sm text-neutral-500">
          <Loader2 size={16} className="animate-spin" /> Loading designs shared with you…
        </p>
      ) : !state.items.length ? (
        <p data-shared-empty className="flex items-start gap-2 rounded-xl bg-neutral-50 p-4 text-sm text-neutral-600">
          <Users size={16} className="mt-0.5 shrink-0 text-neutral-400" /> {SHARED_EMPTY}
        </p>
      ) : (
        <ul aria-label="Designs shared with you" className={grid ? "grid grid-cols-[repeat(auto-fill,minmax(min(200px,100%),1fr))] gap-x-5 gap-y-6" : "space-y-0.5"}>
          {state.items.filter((s) => !filter.trim() || s.file.name.toLowerCase().includes(filter.trim().toLowerCase())).map((s) => {
            const when = s.file.modifiedTime ? `Edited ${relativeTime(s.file.modifiedTime)}` : "";
            const by = `Shared by ${s.owner.name}`;
            return grid ? (
              <li key={s.file.id} role="group" aria-label={s.file.name} className="relative min-w-0" data-shared-card={s.file.id}>
                <button type="button" onClick={() => open(s)} disabled={busy === s.file.id} aria-label={`Open shared design ${s.file.name}`} className="block w-full overflow-hidden rounded-xl border border-neutral-200 bg-neutral-100 p-2 text-left ring-violet-500 hover:ring-2 focus-visible:ring-2" data-card-thumb="">
                  <span className="flex aspect-[16/10] items-center justify-center overflow-hidden rounded-md">
                    {busy === s.file.id ? <Loader2 size={20} className="animate-spin text-neutral-400" /> : <DriveThumb file={s.file} className="h-full w-full" />}
                  </span>
                </button>
                <CreatorBadge name={s.owner.name || s.owner.email || "Teammate"} className="pointer-events-none absolute left-3 top-3" />
                <p className="mt-2 truncate text-sm font-medium text-neutral-900">{s.file.name}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <TypePill label={s.type.label} />
                  <RoleBadge role={s.role} />
                </div>
                <p className="mt-1 truncate text-xs text-neutral-500" title={s.owner.email || undefined}>
                  {by}
                  {when ? ` • ${when}` : ""}
                </p>
              </li>
            ) : (
              <li key={s.file.id} className="flex h-16 items-center gap-2 rounded-lg px-1.5 hover:bg-neutral-50" data-shared-card={s.file.id}>
                <button type="button" onClick={() => open(s)} disabled={busy === s.file.id} aria-label={`Open shared design ${s.file.name}`} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                  <DriveThumb file={s.file} className="h-11 w-11 shrink-0 rounded-md border border-neutral-200" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{s.file.name}</span>
                    <span className="block truncate text-xs text-neutral-500" title={s.owner.email || undefined}>
                      {busy === s.file.id ? "Opening…" : by}
                    </span>
                    <span className="mt-0.5 flex items-center gap-1">
                      <TypePill label={s.type.label} />
                      <RoleBadge role={s.role} />
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
