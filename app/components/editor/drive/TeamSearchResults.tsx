"use client";

/**
 * Batch 34 (lazy): Kahani Team name-search results for Projects › Team and the Home hero search. Debounced
 * (300 ms) calls to GET /api/team-drive/search; each row: kind icon, name, clickable folder path from `Kanvas`,
 * creator, and one click to open a design, jump into a folder, or add an upload to the page.
 */
import { useEffect, useState } from "react";
import { ChevronRight, FileImage, FileText, Folder, LayoutTemplate, Loader2 } from "lucide-react";
import { showToast } from "@/store/app";
import { relativeTime } from "@/lib/comments";
import { creatorLabel, loadTeamImage, teamDrive, type TeamSearchItem } from "@/lib/teamDrive/client";
import { placeMedia } from "../panels/insert";
import { openTeamDesign } from "./teamDesign";
import { launchInNewTab } from "@/lib/editorLaunch";
import { cx } from "../ui";

export const SEARCH_DEBOUNCE_MS = 300;

/** Debounced team search; `null` while a request for the current term is pending. */
export function useTeamSearch(q: string, enabled = true) {
  const term = q.trim().slice(0, 100);
  const [state, setState] = useState<{ term: string; items: TeamSearchItem[]; total: number; error: string | null } | null>(null);
  useEffect(() => {
    if (!enabled || !term) return;
    let alive = true;
    const t = setTimeout(() => {
      teamDrive.search(term).then(
        (r) => alive && setState({ term, items: r.items, total: r.total, error: null }),
        (e: Error) => alive && setState({ term, items: [], total: 0, error: e.message }),
      );
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [term, enabled]);
  if (!enabled || !term) return { loading: false, items: [] as TeamSearchItem[], total: 0, error: null };
  const fresh = state?.term === term;
  return { loading: !fresh, items: fresh ? state!.items : [], total: fresh ? state!.total : 0, error: fresh ? state!.error : null };
}

const KIND_ICON = { folder: Folder, design: LayoutTemplate, upload: FileImage, pdf: FileText, system: Folder } as const;
const KIND_TINT = { folder: "bg-amber-50 text-amber-600", design: "bg-violet-50 text-violet-700", upload: "bg-emerald-50 text-emerald-700", pdf: "bg-rose-50 text-rose-700", system: "bg-neutral-100 text-neutral-500" } as const;
const KIND_NAME = { folder: "Folder", design: "Design", upload: "Upload", pdf: "PDF", system: "Item" } as const;

/**
 * Batch 35: `newTab` (Home) opens a team design in a new editor tab (`/?teamFile=`), Canva-style. A PDF hit always
 * imports in a new tab (`/?importTeamPdf=`: page-range picker → a fresh editable presentation).
 */
export function TeamSearchResults({ q, onFolder, onOpened, compact, newTab }: { q: string; onFolder: (folderId: string | null) => void; onOpened?: () => void; compact?: boolean; newTab?: boolean }) {
  const r = useTeamSearch(q);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = (it: TeamSearchItem) => {
    setError(null);
    if (it.kind === "folder") return onFolder(it.id);
    if (it.kind === "pdf") return void launchInNewTab({ kind: "importTeamPdf", id: it.id });
    if (it.kind === "design" && newTab) return void launchInNewTab({ kind: "teamFile", id: it.id });
    setBusy(it.id);
    const p =
      it.kind === "design"
        ? openTeamDesign(it, it.parentId).then(() => onOpened?.())
        : loadTeamImage(it).then((img) => {
            placeMedia({ src: img.src, width: img.width, height: img.height, name: img.name });
            showToast(`Added “${it.name}” to the page`);
            onOpened?.();
          });
    p.catch((e: Error) => setError(e.message)).finally(() => setBusy(null));
  };
  const verb = (it: TeamSearchItem) => (it.kind === "folder" ? "Open team folder" : it.kind === "design" ? "Open team design" : it.kind === "pdf" ? "Import team PDF" : "Add team upload");

  return (
    <div data-team-search="" className="min-w-0">
      <p className="mb-1 flex min-h-5 items-center gap-1.5 text-xs text-neutral-500" aria-live="polite">
        {r.loading ? (
          <>
            <Loader2 size={13} className="animate-spin" /> Searching Kahani Team…
          </>
        ) : r.error ? (
          <span className="text-red-600">{r.error}</span>
        ) : (
          <span data-team-search-count={r.total}>
            {r.total} match{r.total === 1 ? "" : "es"} in Kahani Team
          </span>
        )}
      </p>
      {error && (
        <p role="alert" className="mb-1 text-xs text-red-600">
          {error}
        </p>
      )}
      {!r.loading && !r.error && r.items.length === 0 ? (
        <p className="flex h-12 items-center text-sm text-neutral-500">No team folders, designs or uploads named “{q.trim()}”.</p>
      ) : (
        <ul aria-label="Kahani Team search results" className={cx("space-y-0.5", compact && "max-h-72 overflow-y-auto")}>
          {r.items.map((it) => {
            const Icon = KIND_ICON[it.kind];
            return (
              <li key={it.id} data-team-hit={it.kind} className="flex min-h-14 items-center gap-2 rounded-lg px-1.5 py-1 hover:bg-neutral-50">
                <button type="button" aria-label={`${verb(it)} ${it.name}`} disabled={busy === it.id} onClick={() => act(it)} className="flex shrink-0 items-center">
                  <span className={cx("flex h-10 w-10 items-center justify-center rounded-md", KIND_TINT[it.kind])}>{busy === it.id ? <Loader2 size={18} className="animate-spin" /> : <Icon size={18} />}</span>
                </button>
                <span className="min-w-0 flex-1">
                  <button type="button" onClick={() => act(it)} disabled={busy === it.id} className="block max-w-full truncate text-left text-sm font-medium hover:underline" tabIndex={-1}>
                    {it.name}
                  </button>
                  <nav aria-label={`Path of ${it.name}`} data-team-hit-path={it.path.join(" › ")} className="flex min-w-0 flex-wrap items-center gap-x-0.5 text-xs text-neutral-500">
                    {it.path.map((name, i) => (
                      <span key={`${it.pathIds[i]}-${i}`} className="flex min-w-0 items-center gap-0.5">
                        {i > 0 && <ChevronRight size={11} className="shrink-0" />}
                        <button type="button" onClick={() => onFolder(i === 0 ? null : it.pathIds[i])} className="max-w-[8rem] truncate rounded px-0.5 hover:bg-neutral-100 hover:text-neutral-800">
                          {name}
                        </button>
                      </span>
                    ))}
                  </nav>
                  <span className="block truncate text-[11px] text-neutral-400">
                    {it.kind === "pdf" && <span className="mr-1 rounded bg-rose-100 px-1 text-[10px] font-semibold text-rose-700" data-pdf-badge="">PDF</span>}
                    {KIND_NAME[it.kind]} · by {creatorLabel(it)}
                    {it.modifiedTime ? ` · ${relativeTime(it.modifiedTime)}` : ""}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
