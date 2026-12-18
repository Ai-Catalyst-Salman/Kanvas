"use client";

import { useEditor } from "@/store/editor";
import { replaceAll, replaceMatch, type FindMatch, type FindOptions, type ReplaceResult } from "@/lib/findReplace";

/** Commit a replace result as ONE history step (a single `editPages` set). */
function commit(r: ReplaceResult): ReplaceResult {
  const pages = r.pages;
  if (pages) useEditor.getState().editPages((_p, i) => pages[i]);
  return r;
}

export function replaceAllInDocument(query: string, replacement: string, opts: FindOptions): ReplaceResult {
  const s = useEditor.getState();
  return commit(replaceAll(s.doc, query, replacement, opts, s.activePageId));
}

export function replaceOneMatch(match: FindMatch, query: string, replacement: string, opts: FindOptions): ReplaceResult {
  return commit(replaceMatch(useEditor.getState().doc, match, query, replacement, opts));
}

/** Show a match: switch page, select its element / table cell, or open the notes panel. */
export function revealMatch(m: FindMatch) {
  const s = useEditor.getState();
  if (s.gridView) s.setGridView(false);
  if (s.activePageId !== m.target.pageId) s.setActivePage(m.target.pageId);
  const t = m.target;
  if (t.kind === "notes") {
    useEditor.getState().select([]);
    useEditor.getState().setSidePanel("notes");
    return;
  }
  useEditor.getState().select([t.elementId]);
  if (t.kind === "cell") useEditor.getState().setCellSel({ id: t.elementId, range: { r0: t.r, c0: t.c, r1: t.r, c1: t.c } });
}
