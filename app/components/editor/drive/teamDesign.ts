"use client";

/**
 * Batch 32 (moved here in Batch 34): the Kahani team design open in the editor, and opening / saving one. Small on
 * purpose: the File menu reads it without loading the lazy team library views (TeamDrive.tsx).
 */
import { create } from "zustand";
import { useEditor } from "@/store/editor";
import { parseDocument } from "@/lib/io";
import { newId } from "@/lib/factory";
import { TeamDriveError, teamDrive, type TeamItem } from "@/lib/teamDrive/client";
import { saveNow } from "./driveRuntime";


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

