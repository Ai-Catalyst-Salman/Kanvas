import { getActivePageSize, getSelectedElements, useEditor } from "@/store/editor";
import type { MediaAsset } from "@/lib/media";
import { fillFrame } from "../imageActions";
import { fillSlot } from "../dataActions";
import { stageApi } from "../stageApi";
import { insertPayloadAt, DND_MIME, KANVAS_IMAGE_MIME, panelDrag, type InsertPayload } from "../Stage";

/** Insert at the visible centre of the page (click-to-add). */
export function insertAtCenter(payload: InsertPayload, recent?: { key: string; label: string }) {
  const { width, height } = getActivePageSize();
  const [cx, cy] = stageApi.visibleCenter() ?? [width / 2, height / 2];
  if (recent) useEditor.getState().pushRecent({ ...recent, payload });
  return insertPayloadAt(payload, cx, cy);
}

/** Props that make a panel item draggable onto the stage. */
export function dragProps(payload: InsertPayload, recent?: { key: string; label: string }) {
  return {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      e.dataTransfer.setData(DND_MIME, JSON.stringify(payload));
      // Batch 32: images also carry the plain image payload (Uploads › Kahani Team / My Drive, Photos).
      if (payload.kind === "image") e.dataTransfer.setData(KANVAS_IMAGE_MIME, JSON.stringify({ src: payload.src, name: payload.name, width: payload.width, height: payload.height }));
      e.dataTransfer.effectAllowed = "copy";
      panelDrag.payload = payload;
      if (recent) useEditor.getState().pushRecent({ ...recent, payload });
    },
    onDragEnd: () => {
      panelDrag.payload = null;
    },
  };
}

/**
 * Use an image from a panel (uploads, stock photos): fills the selected frame,
 * or the selected (else first empty) slot of a selected photo grid; otherwise
 * adds an image at the visible centre. Each path is one history step.
 */
export function placeMedia(asset: Pick<MediaAsset, "src" | "width" | "height" | "credit"> & { name?: string }) {
  const sel = getSelectedElements();
  if (sel.length === 1 && sel[0].type === "frame" && !sel[0].locked) {
    fillFrame(sel[0].id, asset);
    return;
  }
  if (sel.length === 1 && sel[0].type === "grid" && !sel[0].locked) {
    const g = sel[0];
    const st = useEditor.getState();
    const index = st.slotSel?.id === g.id ? st.slotSel.index : g.cells.findIndex((_, i) => !g.slots[i]);
    if (index >= 0) {
      fillSlot(g.id, index, asset);
      st.setSlotSel({ id: g.id, index });
      return;
    }
  }
  void insertAtCenter({ kind: "image", src: asset.src, width: asset.width, height: asset.height, name: asset.name, credit: asset.credit });
}
