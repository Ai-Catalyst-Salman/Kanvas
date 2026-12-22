"use client";

import { PARENT_CATEGORIES, categoryById } from "@/lib/elements";
import { useElements } from "@/store/elements";
import { SectionTitle } from "../../ui";
import { CategoryIcon } from "./CategoryIcons";

/**
 * Batch 6R: "Browse categories", the 3 × 3 grid of the 9 parent icons
 * (Shapes | Graphics | Photos, Videos | Audio | Tables, Charts | Frames |
 * Grids). Every tile opens its drill-down; the 5 nested categories (3D,
 * Animations, Sheets, Forms, Mockups) live inside their parent. Fixed tile
 * size, so the grid never reflows.
 */
export function CategoryGrid() {
  const open = useElements((s) => s.openCategory);
  return (
    <section aria-label="Browse categories">
      <SectionTitle>Browse categories</SectionTitle>
      <div className="grid grid-cols-3 gap-x-2 gap-y-3" data-category-grid>
        {PARENT_CATEGORIES.map((p) => {
          const c = categoryById(p.id)!;
          return (
            <button
              key={c.id}
              type="button"
              aria-label={c.label}
              data-category={c.id}
              data-status={c.status}
              data-children={p.children.join(" ") || undefined}
              onClick={() => open(c.id)}
              className="group flex h-[104px] flex-col items-center justify-start gap-1 rounded-xl pt-1.5 text-[13px] font-medium text-neutral-800 transition-colors hover:bg-neutral-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-violet-600"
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
