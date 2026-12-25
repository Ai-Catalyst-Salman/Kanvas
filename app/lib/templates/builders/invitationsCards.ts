import type { Page } from "../../schema";
import { PACK as CELEBRATION } from "../../threeD/pack-celebration";
import { P, F, T, TC, O, G, box, pill, page, frame, arch, orn, obj3d, star } from "../primitives";

/** Batch 15 · Invitations & Cards (8 studio templates; the Batch 3 Classic Wedding Invitation stays in lib/templates.ts). */

const IW = 1050;
const IH = 1500;
const c3d = (id: string) => CELEBRATION.items.find((i) => i.id === `celebration-${id}`);

function birthdayBash(): Page[] {
  const p = P.sunsetRetail;
  const f = F.playful;
  return [
    page(p.bg, [
      G(0, 0, IW, IH, ["#2c1642", "#1f0f2e"], 90),
      frame("circle", 225, 140, 600, 600, { kind: "confetti", colors: ["#45285e", "#ff7a59", "#ffd166"] }),
      ...obj3d(c3d("balloons"), 40, 60, 300),
      ...obj3d(c3d("cake"), 720, 520, 280),
      T("30", 225, 290, 600, { font: F.anton.head, size: 320, color: "#ffffff", align: "center", lh: 1 }),
      TC("Dirty thirty with Tanvi", IW, 790, { font: F.script.head, size: 96, color: p.accent2 }),
      TC("Saturday, 8 March · 9 PM till late", IW, 950, { font: f.body, size: 40, weight: 700, color: p.ink }),
      TC("Skybar, 21st floor · Lower Parel, Mumbai", IW, 1020, { font: f.body, size: 32, color: p.muted }),
      pill(275, 1140, 500, 96, p.accent, "Theme: Disco ’70s", { size: 36, font: f.body }),
      TC("RSVP to Kabir · +91 98200 31313 by 1 March", IW, 1320, { font: f.body, size: 28, color: p.muted }),
    ], "Invite"),
  ];
}

function babyShower(): Page[] {
  const p = P.blush;
  const f = F.classic;
  return [
    page(p.bg, [
      G(0, 0, IW, IH, ["#fbefea", "#f6e1dc"], 90),
      orn("leaf", 60, 60, 120, "#a3b18a", { rotation: -30, opacity: 0.8 }),
      orn("leaf", 870, 80, 120, "#a3b18a", { rotation: 30, opacity: 0.8 }),
      arch("scallop-rect", 225, 180, 600, 560, { kind: "petals", colors: ["#fbe3dd", "#c8737f", "#a3b18a"], seed: 4 }, { color: p.accent, width: 4 }),
      ...obj3d(c3d("heart-balloon"), 760, 560, 220),
      TC("Oh baby!", IW, 790, { font: F.script.head, size: 130, color: p.ink }),
      TC("Please join us for a baby shower honouring", IW, 960, { font: f.body, size: 32, italic: true, color: p.muted }),
      TC("Aditi Sharma", IW, 1020, { font: f.head, size: 72, color: p.accent }),
      TC("Sunday, 23 March · 4 PM\nThe Garden Room, Koramangala", IW, 1150, { font: f.body, size: 34, color: p.ink, lh: 1.5 }),
      TC("Gift registry and RSVP: aditiandneel.com", IW, 1360, { font: f.body, size: 24, color: p.muted }),
    ], "Invite"),
  ];
}

function grihaPravesh(): Page[] {
  const p = P.marigold;
  const f = F.festive;
  return [
    page(p.bg, [
      G(0, 0, IW, IH, ["#fff6e5", "#ffe7bf"], 90),
      box(40, 40, IW - 80, IH - 80, p.accent2, 3),
      orn("garland", 40, 50, 970, p.accent),
      arch("dome", 275, 220, 500, 460, { kind: "rays", colors: ["#ffe0a3", "#f29f05", "#d9480f"], seed: 2 }, { color: p.accent2, width: 5 }),
      ...obj3d(c3d("kalash"), 400, 330, 250),
      TC("|| Shree Ganeshaya Namah ||", IW, 720, { font: f.body, size: 28, weight: 700, ls: 2, color: p.accent2 }),
      TC("Griha Pravesh", IW, 780, { font: f.head, size: 100, color: p.ink }),
      TC("We warmly invite you to bless our new home", IW, 930, { font: f.body, size: 32, color: p.muted }),
      TC("The Iyer Family", IW, 990, { font: F.script.head, size: 84, color: p.accent2 }),
      TC("Wednesday, 16 April · Puja 9 AM · Lunch 12:30 PM", IW, 1150, { font: f.body, size: 32, weight: 700, color: p.ink }),
      TC("Flat 1204, Sunrise Lakeview, Whitefield, Bengaluru", IW, 1210, { font: f.body, size: 28, color: p.muted }),
      orn("mandala", 425, 1290, 200, p.accent, { opacity: 0.6 }),
    ], "Card"),
  ];
}

function anniversaryFoil(): Page[] {
  const p = P.onyxGold;
  const f = F.luxe;
  return [
    page(p.bg, [
      G(0, 0, IW, IH, ["#1c1a20", "#0b0a0d"], 90),
      box(60, 60, IW - 120, IH - 120, p.accent, 3),
      box(80, 80, IW - 160, IH - 160, p.accent, 1),
      orn("laurel", 275, 160, 500, p.accent),
      T("50", 275, 250, 500, { font: f.head, size: 260, weight: 600, color: p.accent, align: "center", lh: 1 }),
      TC("GOLDEN JUBILEE", IW, 560, { font: f.body, size: 32, weight: 600, ls: 14, color: p.accent }),
      TC("Suresh & Kamala", IW, 650, { font: F.script.head, size: 110, color: p.ink }),
      TC("celebrate fifty years of marriage", IW, 820, { font: f.head, size: 40, italic: true, color: p.muted }),
      orn("divider", 325, 900, 400, p.accent),
      TC("Saturday, 17 May 2027 · 7 PM", IW, 980, { font: f.body, size: 34, weight: 600, color: p.ink }),
      TC("The Golconda Ballroom, Hyderabad", IW, 1040, { font: f.head, size: 42, italic: true, color: p.ink }),
      TC("Your presence is our gift · Kindly RSVP by 30 April", IW, 1260, { font: f.body, size: 24, color: p.muted }),
    ], "Invite"),
  ];
}

function networkingMixer(): Page[] {
  const W = 1080;
  const H = 1350;
  const p = P.slateSaas;
  const f = F.modern;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#0f172a", "#1e293b"], 135),
      ...Array.from({ length: 5 }, (_, i) => O(640 + (i % 2) * 150, 120 + i * 120, 140, i % 2 ? p.accent2 : p.accent)).map((e, i) => ({ ...e, opacity: 0.25 + (i % 3) * 0.15 })),
      T("YOU’RE INVITED", 80, 140, 700, { font: f.body, size: 28, weight: 700, ls: 10, color: p.accent2 }),
      T("Founders &\nFinance Mixer", 80, 200, 900, { font: f.head, size: 110, weight: 700, lh: 1, color: "#ffffff" }),
      T("An evening of conversations with 80 founders, CFOs and investors.", 80, 470, 760, { font: f.body, size: 34, lh: 1.45, color: "#cbd5e1" }),
      ...[["When", "Thu, 27 March · 6:30 PM"], ["Where", "The Terrace, Lavelle Road, Bengaluru"], ["Hosted by", "Ledgerly × Northstar Ventures"]].flatMap(([k, v], i) => [T(k.toUpperCase(), 80, 700 + i * 120, 400, { font: f.body, size: 20, weight: 700, ls: 4, color: p.accent2 }), T(v, 80, 735 + i * 120, 920, { font: f.head, size: 38, weight: 600, color: "#ffffff" })]),
      pill(80, 1120, 440, 96, p.accent, "RSVP online", { size: 34, font: f.body }),
      T("Smart casual · Limited to 80 guests", 560, 1148, 440, { font: f.body, size: 24, color: "#94a3b8", align: "right" }),
    ], "E-vite"),
  ];
}

function diwaliCard(): Page[] {
  const S = 1080;
  const p = P.royalMaroon;
  const f = F.festive;
  return [
    page(p.bg, [
      G(0, 0, S, S, ["#5e1426", "#2a0610"], 90, "radial"),
      orn("mandala", 140, 60, 800, p.accent, { opacity: 0.25 }),
      ...obj3d(c3d("lantern"), 70, 40, 220),
      ...obj3d(c3d("lantern"), 790, 40, 220),
      ...obj3d(c3d("rangoli"), 390, 300, 300),
      TC("Happy Diwali", S, 640, { font: F.script.head, size: 130, color: p.accent2 }),
      TC("Wishing you light, laughter and a year full of sweet beginnings.", S, 810, { font: f.body, size: 30, color: p.ink }, 150),
      TC("With love, the Kapoor family", S, 940, { font: f.body, size: 26, weight: 700, ls: 3, color: p.accent }),
    ], "Card"),
  ];
}

function eidCard(): Page[] {
  const S = 1080;
  const p = P.emeraldJewel;
  const f = F.royal;
  return [
    page(p.bg, [
      G(0, 0, S, S, ["#114a40", "#082621"], 90),
      orn("dots", 0, 0, 1080, p.accent, { opacity: 0.08 }),
      arch("ogee", 340, 120, 400, 520, { kind: "rays", colors: ["#0d3b33", "#d6b25e", "#f4ecd8"], seed: 8 }, { color: p.accent, width: 5 }),
      orn("crescent", 440, 220, 200, p.accent),
      ...[[140, 160], [900, 220], [220, 520], [860, 560]].map(([x, y]) => star(x, y, 40, p.accent, 5, 0.45)),
      TC("Eid Mubarak", S, 690, { font: F.script.head, size: 130, color: p.ink }),
      TC("May this Eid bring peace, joy and blessings to your home.", S, 850, { font: f.body, size: 34, italic: true, color: p.muted }, 150),
      TC("— The Siddiqui family", S, 960, { font: f.head, size: 26, weight: 600, ls: 4, color: p.accent }),
    ], "Card"),
  ];
}

function newYearPass(): Page[] {
  const W = 1600;
  const H = 700;
  const p = P.charcoalCitrus;
  const f = F.poster;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#1a1a1a", "#262626"], 0),
      frame("rounded", 1150, 0, 450, H, { kind: "confetti", colors: ["#262626", "#facc15", "#d9f99d"] }),
      ...Array.from({ length: 14 }, (_, i) => O(1128, 20 + i * 50, 24, p.bg)),
      T("VIP PASS", 80, 70, 700, { font: f.body, size: 30, weight: 800, ls: 12, color: p.accent }),
      T("NYE 2028", 80, 120, 1000, { font: f.head, size: 220, color: "#ffffff", lh: 0.95 }),
      T("Midnight at the Marina · Open bar · Live DJ set by Nyx", 80, 360, 1000, { font: f.body, size: 34, color: p.muted }),
      ...[["DATE", "31 Dec 2027"], ["DOORS", "9 PM"], ["ZONE", "Skydeck"]].flatMap(([k, v], i) => [T(k, 80 + i * 330, 470, 300, { font: f.body, size: 20, weight: 700, ls: 4, color: p.accent }), T(v, 80 + i * 330, 500, 300, { font: f.head, size: 52, color: "#ffffff" })]),
      T("No. 0042", 1200, 600, 360, { font: F.tech.body, size: 28, color: "#1a1a1a", align: "right" }),
    ], "Pass"),
  ];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "birthday-bash-invite": birthdayBash,
  "baby-shower-invite": babyShower,
  "griha-pravesh-card": grihaPravesh,
  "golden-anniversary-invite": anniversaryFoil,
  "networking-mixer-evite": networkingMixer,
  "diwali-wishes-card": diwaliCard,
  "eid-mubarak-card": eidCard,
  "new-year-vip-pass": newYearPass,
};
