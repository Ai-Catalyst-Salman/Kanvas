import type { FrameChrome } from "../schema";
import { P, ellipseP, rect, rrectP, shape, type FrameShape } from "./geom";

/**
 * Batch 11: Mockups (22), the 8th chip inside Frames (not a top-level
 * section). Each is a custom frame: device / print chrome drawn under and
 * over a photo hole, all in the 0..100 box of the element.
 */

const INK = "#111827";
const BODY = "#1f2937";
const SILVER = "#d1d5db";
const LIGHT = "#f3f4f6";
const WHITE = "#ffffff";
const SHADOW = "#0f172a";

type Hole = FrameChrome["hole"];
const holeRect = (h: Hole, r = 0) => (r > 0 ? rrectP(h.x, h.y, h.w, h.h, r) : rect(h.x, h.y, h.w, h.h));
const M = (id: string, label: string, tags: string, w: number, h: number, hole: Hole, under: FrameChrome["under"], over: FrameChrome["over"] = [], r = 0): FrameShape =>
  shape("mockups", id, label, `${tags} mockup`, holeRect(hole, r), w, h, { hole, under, over });
const shadow = (d: string, o = 0.14) => ({ d, fill: SHADOW, opacity: o });

export const MOCKUPS: FrameShape[] = [
  M("phone", "Smartphone", "phone iphone smartphone mobile device", 300, 600, { x: 6, y: 3, w: 88, h: 94 }, [shadow(rrectP(2, 1.5, 98, 98.5, 14)), { d: rrectP(0, 0, 100, 100, 14), fill: BODY }], [{ d: rrectP(36, 4, 28, 3.2, 1.6), fill: INK }], 10),
  M("phone-android", "Android phone", "android phone smartphone mobile device", 300, 600, { x: 5, y: 2.5, w: 90, h: 95 }, [{ d: rrectP(0, 0, 100, 100, 10), fill: INK }], [{ d: ellipseP(50, 5, 2.4, 1.2), fill: INK }], 7),
  M("phone-landscape", "Phone landscape", "phone landscape video mobile device", 600, 300, { x: 3, y: 6, w: 94, h: 88 }, [{ d: rrectP(0, 0, 100, 100, 14), fill: BODY }], [], 9),
  M("tablet", "Tablet", "tablet ipad portrait device", 420, 560, { x: 5, y: 4, w: 90, h: 92 }, [shadow(rrectP(1.5, 1.5, 98.5, 98.5, 6)), { d: rrectP(0, 0, 100, 100, 6), fill: BODY }], [], 2),
  M("tablet-landscape", "Tablet landscape", "tablet ipad landscape device", 560, 420, { x: 4, y: 5, w: 92, h: 90 }, [{ d: rrectP(0, 0, 100, 100, 6), fill: SILVER }], [], 2),
  M("laptop", "Notebook", "laptop macbook notebook device", 640, 400, { x: 13.5, y: 4, w: 73, h: 76 }, [{ d: rrectP(11, 0, 78, 86, 3), fill: BODY }, { d: P([[0, 88], [100, 88], [97, 100], [3, 100]]), fill: SILVER }, { d: rect(44, 88, 12, 2.5), fill: "#9ca3af" }]),
  M("laptop-dark", "Laptop dark", "laptop dark notebook device", 640, 400, { x: 13.5, y: 4, w: 73, h: 76 }, [{ d: rrectP(11, 0, 78, 86, 3), fill: INK }, { d: P([[0, 88], [100, 88], [97, 100], [3, 100]]), fill: "#374151" }]),
  M("monitor", "Desktop monitor", "monitor desktop imac screen device", 600, 520, { x: 3, y: 3.5, w: 94, h: 66 }, [{ d: rrectP(0, 0, 100, 76, 2.5), fill: SILVER }, { d: rect(0, 70, 100, 6), fill: "#e5e7eb" }, { d: P([[42, 76], [58, 76], [61, 94], [39, 94]]), fill: "#cbd5e1" }, { d: rrectP(30, 94, 40, 4, 2), fill: "#9ca3af" }]),
  M("browser", "Browser window", "browser website web page chrome window", 640, 440, { x: 0, y: 10, w: 100, h: 90 }, [shadow(rrectP(1, 1.5, 99, 98.5, 3)), { d: rrectP(0, 0, 100, 100, 3), fill: LIGHT }], [{ d: ellipseP(3.5, 5, 1.1, 1.6), fill: "#ef4444" }, { d: ellipseP(7, 5, 1.1, 1.6), fill: "#f59e0b" }, { d: ellipseP(10.5, 5, 1.1, 1.6), fill: "#22c55e" }, { d: rrectP(20, 2.6, 60, 4.8, 2), fill: WHITE }]),
  M("browser-dark", "Dark browser", "browser dark website web window", 640, 440, { x: 0, y: 10, w: 100, h: 90 }, [{ d: rrectP(0, 0, 100, 100, 3), fill: "#27272a" }], [{ d: ellipseP(3.5, 5, 1.1, 1.6), fill: "#ef4444" }, { d: ellipseP(7, 5, 1.1, 1.6), fill: "#f59e0b" }, { d: ellipseP(10.5, 5, 1.1, 1.6), fill: "#22c55e" }, { d: rrectP(20, 2.6, 60, 4.8, 2), fill: "#3f3f46" }]),
  M("business-card", "Business card", "business card visiting card print", 560, 320, { x: 0, y: 0, w: 100, h: 100 }, [shadow(rrectP(1.2, 2.5, 99, 97.5, 2), 0.18)], [], 2),
  M("card-stack", "Card stack", "business card stack print", 560, 360, { x: 0, y: 8, w: 92, h: 90 }, [{ d: P([[8, 0], [100, 4], [98, 92], [6, 88]]), fill: "#e5e7eb" }, shadow(rrectP(1, 10, 92, 90, 2), 0.16)], [], 2),
  M("poster", "Framed poster", "poster frame wall art print", 420, 560, { x: 7, y: 5.5, w: 86, h: 89 }, [shadow(rect(1.5, 1.5, 98.5, 98.5), 0.2), { d: rect(0, 0, 100, 100), fill: INK }, { d: rect(3, 2.5, 94, 95), fill: WHITE }]),
  M("poster-mat", "Matted print", "print mat gallery frame wall", 420, 540, { x: 14, y: 12, w: 72, h: 76 }, [{ d: rect(0, 0, 100, 100), fill: "#a16207" }, { d: rect(4, 3, 92, 94), fill: "#fafaf9" }]),
  M("book", "Book cover", "book cover novel print", 400, 560, { x: 6, y: 0, w: 94, h: 100 }, [shadow(rect(2, 1.5, 98, 98.5), 0.2), { d: rect(0, 0, 100, 100), fill: "#374151" }], [{ d: rect(6, 0, 2.2, 100), fill: WHITE, opacity: 0.25 }, { d: rect(8.2, 0, 1.2, 100), fill: SHADOW, opacity: 0.25 }]),
  M("tote", "Tote bag", "tote bag cloth merch", 440, 560, { x: 22, y: 42, w: 56, h: 40 }, [{ d: `${rrectP(28, 2, 10, 34, 5)}${rrectP(62, 2, 10, 34, 5)}`, fill: "#d6c7a1" }, { d: P([[10, 28], [90, 28], [96, 100], [4, 100]]), fill: "#e7dcc0" }]),
  M("tshirt", "T-shirt", "t-shirt tee apparel merch print", 480, 520, { x: 33, y: 26, w: 34, h: 34 }, [{ d: P([[30, 4], [40, 0], [50, 6], [60, 0], [70, 4], [100, 22], [88, 40], [78, 34], [78, 100], [22, 100], [22, 34], [12, 40], [0, 22]]), fill: "#f9fafb" }, { d: P([[40, 0], [50, 6], [60, 0], [56, 0], [50, 3], [44, 0]]), fill: "#d1d5db" }]),
  M("mug", "Mug", "mug coffee cup merch", 480, 400, { x: 18, y: 18, w: 50, h: 64 }, [{ d: `${P([[80, 28], [92, 30], [98, 48], [92, 68], [80, 72], [80, 62], [88, 58], [90, 48], [86, 38], [80, 38]])}`, fill: "#e5e7eb" }, { d: rrectP(10, 8, 70, 86, 6), fill: WHITE }, shadow(rrectP(10, 92, 70, 6, 3), 0.12)]),
  M("billboard", "Billboard", "billboard hoarding outdoor advertising", 640, 480, { x: 4, y: 4, w: 92, h: 60 }, [{ d: rect(0, 0, 100, 68), fill: "#374151" }, { d: `${rect(28, 68, 6, 32)}${rect(66, 68, 6, 32)}`, fill: "#6b7280" }, { d: rect(10, 68, 80, 3), fill: "#4b5563" }]),
  M("standee", "Roll-up standee", "standee roll up banner event", 300, 640, { x: 6, y: 2, w: 88, h: 86 }, [{ d: rect(4, 0, 92, 90), fill: SILVER }, { d: rrectP(0, 90, 100, 8, 3), fill: "#9ca3af" }, shadow(rect(4, 98, 92, 2), 0.2)]),
  M("id-badge", "ID badge", "id badge lanyard event pass", 320, 520, { x: 12, y: 30, w: 76, h: 48 }, [{ d: `${P([[30, 0], [40, 0], [48, 18], [42, 20]])}${P([[60, 0], [70, 0], [58, 20], [52, 18]])}`, fill: "#7c3aed" }, { d: rrectP(44, 16, 12, 8, 2), fill: "#9ca3af" }, { d: rrectP(6, 22, 88, 76, 5), fill: WHITE }, { d: rrectP(40, 25, 20, 2.5, 1.2), fill: "#e5e7eb" }], [{ d: rect(12, 82, 50, 4), fill: "#d1d5db" }]),
  M("watch", "Smartwatch", "smartwatch watch wearable device", 300, 420, { x: 22, y: 28, w: 56, h: 44 }, [{ d: `${rrectP(28, 0, 44, 22, 4)}${rrectP(28, 78, 44, 22, 4)}`, fill: "#374151" }, { d: rrectP(14, 20, 72, 60, 14), fill: INK }], [], 8),
];
