"use client";

import { PARENT_CATEGORIES, categoryById } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { SectionTitle } from "../../ui";
import { CategoryIcon } from "./CategoryIcons";

/**
 * Batch 6R / 10 / 11: "Browse categories", the 13 parent icons in 3 columns
 * (Shapes | Graphics | Photos, Videos | Audio | 3D, Animations | Tables |
 * Sheets, Forms | Charts | Frames, then Grids centred on the last row).
 * Every tile opens its drill-down; Mockups lives inside Frames. Fixed tile
 * size, so the grid never reflows; arrow keys move between tiles.
 */
export function CategoryGrid() {
  const open = useElements((s) => s.openCategory);
  const n = PARENT_CATEGORIES.length;
  // Batch 11: arrow-key navigation across the 3-column grid.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const btns = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-category]")];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "ArrowDown" ? 3 : e.key === "ArrowUp" ? -3 : 0;
    if (!step) return;
    const next = btns[Math.max(0, Math.min(btns.length - 1, i + step))];
    if (next) {
      e.preventDefault();
      next.focus();
    }
  };
  return (
    <section aria-label="Browse categories">
      <SectionTitle>Browse categories</SectionTitle>
      <div className="grid grid-cols-3 gap-x-2 gap-y-3" data-category-grid onKeyDown={onKeyDown}>
        {PARENT_CATEGORIES.map((p, idx) => {
          const c = categoryById(p.id)!;
          // A lone last tile sits in the middle column (balanced 13-tile landing).
          const centred = n % 3 === 1 && idx === n - 1;
          return (
            <button
              key={c.id}
              type="button"
              aria-label={c.label}
              data-category={c.id}
              data-status={c.status}
              data-children={p.children.join(" ") || undefined}
              onClick={() => open(c.id)}
              className={`${centred ? "col-start-2 " : ""}group flex h-[104px] flex-col items-center justify-start gap-1 rounded-xl pt-1.5 text-[13px] font-medium text-neutral-800 transition-colors hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600`}
            >
              <span className="transition-transform duration-150 group-hover:-translate-y-0.5 motion-reduce:transition-none">
                <CategoryIcon id={c.id} size={64} />
              </span>
              <span className="leading-tight">{c.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
