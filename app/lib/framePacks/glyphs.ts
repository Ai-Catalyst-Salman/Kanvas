import { arcBand, bar, rect, ring, shape, type FrameShape } from "./geom";

/**
 * Batch 11 frame packs: Letters A–Z (26) and Numbers 0–9 (10): bold
 * geometric glyph silhouettes built from bars, ring bands and rings (no font
 * dependency, so the photo clip is identical on screen and in every export).
 */

const T = 18;
const LETTERS: Record<string, string[]> = {
  A: [bar(12, 100, 50, 4, T + 2), bar(88, 100, 50, 4, T + 2), rect(28, 58, 44, 16)],
  B: [rect(10, 0, T, 100), rect(10, 0, 42, T), rect(10, 41, 44, T), rect(10, 82, 42, T), arcBand(50, 25.5, 25.5, 7.5, -90, 90), arcBand(52, 74.5, 25.5, 7.5, -90, 90)],
  C: [arcBand(54, 50, 50, 32, 40, 320)],
  D: [rect(10, 0, T, 100), rect(10, 0, 40, T), rect(10, 82, 40, T), arcBand(48, 50, 50, 32, -90, 90)],
  E: [rect(12, 0, T, 100), rect(12, 0, 78, T), rect(12, 41, 64, T), rect(12, 82, 78, T)],
  F: [rect(14, 0, T, 100), rect(14, 0, 76, T), rect(14, 41, 62, T)],
  G: [arcBand(52, 50, 50, 32, 30, 330), rect(58, 46, 44, T), rect(84, 46, T, 34)],
  H: [rect(8, 0, T, 100), rect(74, 0, T, 100), rect(8, 41, 84, T)],
  I: [rect(41, 0, T, 100), rect(18, 0, 64, T), rect(18, 82, 64, T)],
  J: [rect(64, 0, T, 66), rect(30, 0, 52, T), arcBand(47, 64, 35, 17, 0, 180)],
  K: [rect(10, 0, T, 100), bar(24, 60, 88, 2, T + 2), bar(36, 46, 90, 100, T + 2)],
  L: [rect(12, 0, T, 100), rect(12, 82, 76, T)],
  M: [rect(4, 0, T, 100), rect(78, 0, T, 100), bar(12, 4, 50, 66, T), bar(88, 4, 50, 66, T)],
  N: [rect(8, 0, T, 100), rect(74, 0, T, 100), bar(14, 4, 86, 96, T + 2)],
  O: [ring(50, 50, 50, 50, T)],
  P: [rect(10, 0, T, 100), rect(10, 0, 40, T), rect(10, 48, 40, T), arcBand(48, 33, 33, 15, -90, 90)],
  Q: [ring(50, 47, 47, 47, T), bar(62, 68, 94, 100, T)],
  R: [rect(10, 0, T, 100), rect(10, 0, 40, T), rect(10, 48, 40, T), arcBand(48, 33, 33, 15, -90, 90), bar(44, 60, 88, 100, T + 2)],
  S: [arcBand(50, 27, 27, 9, 90, 340), arcBand(50, 73, 27, 9, -90, 160)],
  T: [rect(4, 0, 92, T), rect(41, 0, T, 100)],
  U: [rect(8, 0, T, 58), rect(74, 0, T, 58), arcBand(50, 58, 42, 24, 0, 180)],
  V: [bar(10, 0, 50, 98, T + 2), bar(90, 0, 50, 98, T + 2)],
  W: [bar(4, 0, 26, 98, T), bar(96, 0, 74, 98, T), bar(26, 98, 50, 28, T), bar(74, 98, 50, 28, T)],
  X: [bar(8, 0, 92, 100, T + 2), bar(92, 0, 8, 100, T + 2)],
  Y: [bar(8, 0, 50, 54, T + 2), bar(92, 0, 50, 54, T + 2), rect(41, 46, T, 54)],
  Z: [rect(8, 0, 84, T), rect(8, 82, 84, T), bar(84, 14, 16, 86, T + 2)],
};

const NUMBERS: Record<string, string[]> = {
  "0": [ring(50, 50, 42, 50, T)],
  "1": [rect(44, 0, T, 100), bar(26, 26, 52, 6, T), rect(24, 82, 56, T)],
  "2": [arcBand(50, 30, 30, 12, 180, 400), bar(72, 50, 16, 90, T + 2), rect(10, 82, 82, T)],
  "3": [arcBand(48, 26, 26, 8, 200, 450), arcBand(48, 74, 26, 8, 270, 520)],
  "4": [bar(64, 2, 12, 70, T), rect(6, 60, 88, T), rect(58, 18, T, 82)],
  "5": [rect(16, 0, 70, T), rect(16, 0, T, 52), rect(16, 40, 36, T), arcBand(50, 66, 34, 16, 250, 520)],
  "6": [ring(50, 66, 34, 34, T - 2), bar(24, 62, 58, 2, T)],
  "7": [rect(8, 0, 84, T), bar(86, 10, 38, 100, T + 2)],
  "8": [ring(50, 26, 26, 26, 16), ring(50, 73, 28, 27, 16)],
  "9": [ring(50, 34, 34, 34, T - 2), bar(76, 38, 42, 98, T)],
};

export const LETTER_FRAMES: FrameShape[] = Object.entries(LETTERS).map(([ch, parts]) => shape("letters", ch.toLowerCase(), `Letter ${ch}`, `letter ${ch.toLowerCase()} alphabet initial monogram`, parts.join(""), 300, 360));
export const NUMBER_FRAMES: FrameShape[] = Object.entries(NUMBERS).map(([ch, parts]) => shape("numbers", ch, `Number ${ch}`, `number ${ch} digit age birthday anniversary`, parts.join(""), 280, 360));
