import { create } from "zustand";

/**
 * Batch 31: the Adjust panel's live drag preview. While a slider moves, the panel renders a ≤ 720 px proxy
 * of the adjusted image and the stage shows it in place of `src` (never stored, never exported); the
 * full-resolution commit replaces it. Superseded blob URLs are revoked.
 */
export const useAdjustPreview = create<{ id: string | null; src: string | null }>(() => ({ id: null, src: null }));

export function setAdjustPreview(id: string | null, src: string | null) {
  const prev = useAdjustPreview.getState().src;
  useAdjustPreview.setState({ id: src ? id : null, src });
  if (prev && prev !== src && prev.startsWith("blob:")) URL.revokeObjectURL(prev);
}
