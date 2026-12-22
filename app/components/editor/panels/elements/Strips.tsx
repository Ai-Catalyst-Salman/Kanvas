"use client";

import { useMemo } from "react";
import { inParent, type ParentId } from "@/lib/elements";
import { useEditor, type RecentItem } from "@/store/editor";
import { useElements } from "@/store/elements";
import type { InsertPayload } from "../../Stage";
import { SectionTitle } from "../../ui";
import { dragProps, insertAtCenter } from "../insert";
import { InfoTile } from "./InfoTile";
import { RecentThumb } from "./tiles";

/**
 * Batch 6A / 6R: compact "Recently used" and "Starred" strips. Each is a
 * single sideways-scrolling row of fixed 56 px tiles (the row height never
 * depends on its content), hidden while empty. Batch 6R keeps them off the
 * landing view: the search field's focus dropdown shows them all, and each
 * parent drill-down shows the ones that belong to it (`parent`).
 */
function Strip({ title, items, kind }: { title: string; items: RecentItem[]; kind: "recent" | "starred" }) {
  if (!items.length) return null;
  return (
    <section aria-label={title} data-strip={kind}>
      <SectionTitle>{title}</SectionTitle>
      <div className="-mx-1 flex h-[60px] gap-2 overflow-x-auto overflow-y-hidden px-1 [scrollbar-width:thin]">
        {items.map((r) => {
          const payload = r.payload as InsertPayload;
          const recent = { key: r.key, label: r.label };
          return (
            <InfoTile key={r.key} itemKey={r.key} className="h-14 w-14 shrink-0">
              <button
                type="button"
                // Distinct from the catalogue tile's name: strips now sit beside the same items in drill-downs (Batch 6R).
                aria-label={kind === "recent" ? `Add recently used ${r.label} to the canvas` : `Add starred ${r.label} to the canvas`}
                title={r.label}
                {...(kind === "recent" ? { "data-recent": r.key } : { "data-starred": r.key })}
                onClick={() => void insertAtCenter(payload, recent)}
                {...dragProps(payload, kind === "starred" ? recent : undefined)}
                className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-lg bg-neutral-100 text-neutral-800 transition-colors hover:bg-neutral-200"
              >
                <RecentThumb payload={payload} label={r.label} />
              </button>
            </InfoTile>
          );
        })}
      </div>
    </section>
  );
}

const useScoped = (items: RecentItem[], parent?: ParentId) => useMemo(() => (parent ? items.filter((r) => inParent(r.key, parent)) : items), [items, parent]);

/** All recents (search dropdown), or only the ones under `parent` (its drill-down). */
export function RecentStrip({ parent }: { parent?: ParentId }) {
  const recents = useScoped(
    useEditor((s) => s.recents),
    parent,
  );
  return <Strip title="Recently used" items={recents} kind="recent" />;
}

export function StarredStrip({ parent }: { parent?: ParentId }) {
  const starred = useScoped(
    useElements((s) => s.starred.items),
    parent,
  );
  return <Strip title="Starred" items={starred} kind="starred" />;
}
