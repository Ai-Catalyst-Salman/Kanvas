import type { Page } from "../../schema";
import { PACK as CELEBRATION } from "../../threeD/pack-celebration";
import { PACK as BUSINESS } from "../../threeD/pack-business";
import { PACK as NATURE } from "../../threeD/pack-nature";
import { PACK as TECH } from "../../threeD/pack-tech";
import { P, F, T, TC, R, O, G, HL, box, pill, page, frame, arch, grid, cell, orn, obj3d, star, poly, table } from "../primitives";

/** Batch 15 · Posters & Flyers (10 studio templates; the Batch 3 Jazz Night poster and Harvest Market flyer stay in lib/templates.ts). */

const PW = 1414;
const PH = 2000;
const FW = 1275;
const FH = 1650;
const c3d = (id: string) => CELEBRATION.items.find((i) => i.id === `celebration-${id}`);
const n3d = (id: string) => NATURE.items.find((i) => i.id === `nature-${id}`);
const t3d = (id: string) => TECH.items.find((i) => i.id === `tech-${id}`);

function festiveSale(): Page[] {
  const p = P.festiveRed;
  const f = F.anton;
  return [
    page(p.bg, [
      G(0, 0, PW, PH, ["#a3141a", "#5c0a0d"], 90),
      orn("rays", -293, 100, 2000, p.accent, { opacity: 0.12 }),
      orn("garland", 0, 40, PW, p.accent2),
      ...obj3d(c3d("gift"), 940, 1080, 420),
      ...obj3d(c3d("firecracker"), 80, 1180, 300),
      ...obj3d(c3d("sparkler"), 1080, 300, 260),
      TC("DIWALI DHAMAKA", PW, 230, { font: f.body, size: 56, weight: 800, ls: 12, color: p.accent }),
      TC("MEGA\nSALE", PW, 320, { font: f.head, size: 330, color: "#ffffff", lh: 0.97 }),
      orn("burst", 507, 1000, 400, p.accent),
      TC("FLAT\n50%", PW, 1060, { font: f.head, size: 130, color: "#5c0a0d", lh: 0.95 }),
      TC("on 5,000+ styles · 20 Oct – 2 Nov", PW, 1480, { font: f.body, size: 48, weight: 700, color: p.ink }),
      pill(357, 1620, 700, 120, p.accent, "Shop now · utsavstyle.in", { color: "#5c0a0d", size: 40, font: f.body, weight: 800 }),
      TC("*T&C apply · Extra 10% off on select bank cards", PW, 1820, { font: f.body, size: 28, color: p.muted }),
    ], "Poster"),
  ];
}

function comedyNight(): Page[] {
  const f = F.grotesk;
  return [
    page("#facc15", [
      R(0, 0, PW, PH, "#facc15"),
      O(457, 380, 500, "#1a1a1a"),
      ...obj3d(t3d("microphone"), 507, 420, 400),
      R(0, 960, PW, 1040, "#1a1a1a"),
      T("STAND-UP\nCOMEDY NIGHT", 90, 140, 1234, { font: f.head, size: 120, lh: 0.95, color: "#1a1a1a", align: "center" }),
      TC("Laugh Riot Live", PW, 1030, { font: F.playful.head, size: 140, color: "#facc15" }),
      ...[["Kunal Mehta", "headliner"], ["Sneha Rao", "opener"], ["Vir Sood", "host"]].flatMap(([n, r], i) => [T(n.toUpperCase(), 90 + i * 420, 1280, 400, { font: f.head, size: 52, color: "#ffffff", align: "center" }), T(r, 90 + i * 420, 1350, 400, { font: f.body, size: 30, color: "#a3a3a3", align: "center" })]),
      HL(90, 1460, 1234, "#3a3a3a", 2),
      TC("Fri 21 March · 9 PM · The Laugh Loft, Khar", PW, 1520, { font: f.body, size: 40, weight: 700, color: "#ffffff" }),
      pill(457, 1640, 500, 110, "#facc15", "Tickets ₹599", { color: "#1a1a1a", size: 44, font: f.body, weight: 800 }),
      TC("18+ · Strong language · No refunds", PW, 1820, { font: f.body, size: 28, color: "#a3a3a3" }),
    ], "Poster"),
  ];
}

function boxCricket(): Page[] {
  const p = P.forest;
  const f = F.anton;
  return [
    page(p.bg, [
      G(0, 0, FW, FH, ["#14261d", "#0b1712"], 90),
      R(0, 1100, FW, 550, "#2f7d32", { opacity: 0.35 }),
      ...Array.from({ length: 6 }, (_, i) => R(0, 1100 + i * 92, FW, 46, "#9ccf7e", { opacity: 0.08 })),
      ...obj3d(BUSINESS.items.find((i) => i.id === "business-trophy"), 850, 120, 340),
      T("BOX\nCRICKET\nLEAGUE", 80, 110, 900, { font: f.head, size: 180, lh: 0.97, color: "#ffffff" }),
      T("Season 4 · Corporate edition", 80, 680, 900, { font: f.body, size: 44, weight: 700, color: p.accent }),
      ...[["16", "teams"], ["₹2 L", "prize pool"], ["8", "overs a side"]].flatMap(([v, l], i) => [T(v, 80 + i * 380, 800, 360, { font: f.head, size: 110, color: p.accent2 }), T(l.toUpperCase(), 80 + i * 380, 930, 360, { font: f.body, size: 26, weight: 700, ls: 4, color: p.ink })]),
      pill(80, 1180, 600, 110, p.accent, "Register your team", { color: "#14261d", size: 40, font: f.body, weight: 800 }),
      T("Sat & Sun, 8–9 Feb · Turf Park, Powai\nEntry ₹6,000 per team of 8 · Call 98200 55511", 80, 1340, 1100, { font: f.body, size: 34, lh: 1.5, color: "#ffffff" }),
    ], "Flyer"),
  ];
}

function cafeLaunch(): Page[] {
  const p = P.terracotta;
  const f = F.retro;
  return [
    page(p.bg, [
      G(0, 0, FW, FH, ["#f4e9dd", "#ecd8c4"], 90),
      arch("arch", 337, 150, 600, 760, { kind: "sunset", colors: ["#f3c9a1", "#c0603d", "#4f6d5a"], seed: 3 }, { color: p.accent, width: 6 }),
      ...obj3d(n3d("coffee"), 900, 640, 260),
      ...obj3d(n3d("donut"), 120, 700, 220),
      TC("NOW OPEN", FW, 960, { font: f.body, size: 44, weight: 700, ls: 14, color: p.accent }),
      TC("Kaapi & Co.", FW, 1030, { font: f.head, size: 160, color: p.ink }),
      TC("Filter coffee · Sourdough · Brunch all day", FW, 1250, { font: f.body, size: 38, color: p.muted }),
      pill(337, 1360, 600, 100, p.accent2, "Free cookie with every coffee · 1–7 Feb", { size: 28, font: f.body }),
      TC("12th Main, HAL 2nd Stage, Indiranagar · 8 AM – 11 PM", FW, 1520, { font: f.body, size: 28, color: p.ink }),
    ], "Flyer"),
  ];
}

function yogaStudio(): Page[] {
  const p = P.sage;
  const f = F.serifSans;
  return [
    page(p.bg, [
      G(0, 0, FW, FH, ["#eef1ea", "#dfe7da"], 90),
      frame("circle", 640, 120, 560, 560, { kind: "sunset", colors: ["#f3e9d2", "#6b8f71", "#c9a66b"] }),
      orn("lotus", 680, 690, 480, p.accent, { opacity: 0.85 }),
      T("Breathe.\nMove.\nRestore.", 80, 160, 600, { font: f.head, size: 120, weight: 500, lh: 1.05, color: p.ink }),
      T("Prana Yoga & Wellness Studio", 80, 600, 560, { font: f.body, size: 36, weight: 700, color: p.accent }),
      table({ id: "yoga-classes", label: "Class schedule", group: "schedules", keywords: "", accent: "#6b8f71", zebra: true, widths: [1, 1.6, 1], rows: [["Time", "Class", "Level"], ["6:30 AM", "Hatha Flow", "All levels"], ["8:00 AM", "Vinyasa", "Intermediate"], ["6:00 PM", "Yin & Breathwork", "Beginners"], ["7:30 PM", "Prenatal Yoga", "Expecting"]] }, 80, 960, 1115, 420),
      pill(80, 1460, 560, 100, p.accent, "First class free", { size: 36, font: f.body }),
      T("Koregaon Park, Pune · prana.studio", 680, 1490, 515, { font: f.body, size: 28, color: p.muted, align: "right" }),
    ], "Flyer"),
  ];
}

function hackathon(): Page[] {
  const p = P.indigoTech;
  const f = F.tech;
  return [
    page(p.bg, [
      G(0, 0, PW, PH, ["#0f1030", "#1b1d4a", "#0f1030"], 160),
      orn("dots", 60, 60, 600, p.accent, { opacity: 0.25 }),
      ...Array.from({ length: 6 }, (_, i) => poly(900 + (i % 2) * 170, 220 + i * 140, 160, 140, i % 2 ? p.accent2 : p.accent)).map((e, i) => ({ ...e, opacity: 0.18 + (i % 3) * 0.12 })),
      ...obj3d(t3d("code"), 900, 1100, 420),
      T("// 36-HOUR HACKATHON", 90, 260, 1200, { font: f.body, size: 40, weight: 700, color: p.accent2 }),
      T("BUILD\nFOR\nBHARAT", 90, 330, 900, { font: f.head, size: 230, weight: 700, lh: 0.9, color: p.ink }),
      T("AI · Fintech · Climate · Vernacular", 90, 1060, 800, { font: f.body, size: 40, color: p.muted }),
      ...[["₹10 L", "in prizes"], ["500", "hackers"], ["40", "mentors"]].flatMap(([v, l], i) => [T(v, 90 + i * 300, 1220, 290, { font: f.head, size: 90, weight: 700, color: p.accent2 }), T(l, 90 + i * 300, 1330, 290, { font: f.body, size: 30, color: p.ink })]),
      pill(90, 1560, 640, 120, p.accent, "Apply by 28 Feb →", { size: 44, font: f.body }),
      T("14–16 March · Hitech City Convention Hall, Hyderabad", 90, 1760, 1240, { font: f.body, size: 32, color: p.muted }),
    ], "Poster"),
  ];
}

function realEstate(): Page[] {
  const p = P.oceanCorporate;
  const f = F.classic;
  return [
    page("#ffffff", [
      grid([cell(0, 0, 0.62, 1), cell(0.62, 0, 0.38, 0.5), cell(0.62, 0.5, 0.38, 0.5)], 0, 0, FW, 820, [{ kind: "sunset", colors: ["#cfe3f5", "#0e5aa7", "#f2a541"] }, { kind: "grid", colors: ["#dbe5ef", "#0b2440", "#f2a541"] }, { kind: "arches", colors: ["#e9eef4", "#5a6f86", "#0e5aa7"] }], { gap: 8 }),
      pill(60, 760, 360, 84, p.accent2, "NEW LAUNCH", { color: "#0b2440", size: 30, font: f.body, weight: 800 }),
      T("Skyline Residences", 60, 900, 1155, { font: f.head, size: 96, color: p.ink }),
      T("3 & 4 BHK lake-view homes · Hebbal, Bengaluru", 60, 1020, 1155, { font: f.body, size: 36, color: p.muted }),
      ...[["1,850–2,640", "sq ft carpet"], ["₹2.4 Cr*", "onwards"], ["Dec 2028", "possession"], ["RERA", "PRM/KA/2027/0412"]].flatMap(([v, l], i) => [R(60 + i * 292, 1110, 272, 190, "#f3f7fb", { cornerRadius: 16 }), T(v, 80 + i * 292, 1140, 240, { font: f.head, size: 40, color: p.accent }), T(l, 80 + i * 292, 1200, 240, { font: f.body, size: 22, color: p.muted })]),
      T("Clubhouse · Infinity pool · EV charging · 70% open space", 60, 1350, 1155, { font: f.body, size: 30, color: p.ink }),
      R(0, 1450, FW, 200, "#0b2440"),
      T("Site visits daily · +91 80 6100 7700 · skylineresidences.in", 60, 1520, 1155, { font: f.body, size: 32, weight: 700, color: "#ffffff" }),
    ], "Flyer"),
  ];
}

function fleaMarket(): Page[] {
  const p = P.coralRetail;
  const f = F.playful;
  return [
    page(p.bg, [
      G(0, 0, FW, FH, ["#fff1ec", "#ffe3d6"], 90),
      ...Array.from({ length: 9 }, (_, i) => star(80 + (i % 3) * 420, 80 + Math.floor(i / 3) * 520, 60 + (i % 2) * 30, i % 2 ? p.accent2 : p.accent)).map((e) => ({ ...e, opacity: 0.35 })),
      grid([cell(0, 0, 0.5, 0.5), cell(0.5, 0, 0.5, 0.5), cell(0, 0.5, 0.5, 0.5), cell(0.5, 0.5, 0.5, 0.5)], 637, 160, 560, 560, [{ kind: "confetti", colors: ["#ffd9cc", "#ff5a36", "#ffb000"] }, { kind: "petals", colors: ["#ffe3d6", "#ff5a36", "#2a1612"] }], { gap: 12, radius: 24 }),
      T("POP-UP\nFLEA\nMARKET", 80, 160, 560, { font: f.head, size: 140, lh: 0.95, color: p.ink }),
      T("Vintage · Handmade · Vinyl · Street food", 80, 820, 1115, { font: f.body, size: 40, weight: 700, color: p.accent }),
      T("60+ independent makers, live acoustic sets and a kids’ craft corner.", 80, 900, 1115, { font: f.body, size: 32, lh: 1.5, color: p.muted }),
      pill(80, 1080, 520, 100, p.accent, "Sun · 16 March · 11–8", { size: 34, font: f.body }),
      T("Old Mill Compound, Lower Parel · Free entry · Pet friendly", 80, 1240, 1115, { font: f.body, size: 30, color: p.ink }),
      orn("wave", 0, 1460, FW, p.accent2, { opacity: 0.8 }),
    ], "Flyer"),
  ];
}

function masterclass(): Page[] {
  const p = P.ivoryEditorial;
  const f = F.editorial;
  return [
    page(p.bg, [
      R(0, 0, FW, FH, p.bg),
      frame("rounded", 0, 0, 560, FH, { kind: "marble", colors: ["#efe6da", "#b0532f", "#2f4a3a"] }),
      T("MASTERCLASS", 620, 160, 600, { font: f.body, size: 28, weight: 700, ls: 10, color: p.accent }),
      T("The Art of\nFood Styling", 620, 220, 620, { font: f.head, size: 96, weight: 700, lh: 1.05, color: p.ink }),
      T("with Chef Nandini Rao", 620, 460, 600, { font: f.head, size: 40, italic: true, color: p.muted }),
      HL(620, 560, 120, p.accent, 4),
      ...[["When", "Sat, 22 March · 11 AM – 4 PM"], ["Where", "The Pantry Studio, Bandra West"], ["Includes", "Lunch, props kit & certificate"], ["Seats", "Only 16 · ₹7,500"]].flatMap(([k, v], i) => [T(k.toUpperCase(), 620, 620 + i * 130, 600, { font: f.body, size: 20, weight: 700, ls: 4, color: p.accent }), T(v, 620, 655 + i * 130, 600, { font: f.body, size: 30, color: p.ink })]),
      pill(620, 1200, 480, 100, p.ink, "Reserve a seat", { size: 34, font: f.body }),
      T("thepantrystudio.in/masterclass", 620, 1340, 600, { font: f.body, size: 26, color: p.muted }),
    ], "Flyer"),
  ];
}

function charityGala(): Page[] {
  const p = P.royalMaroon;
  const f = F.luxe;
  return [
    page(p.bg, [
      G(0, 0, PW, PH, ["#5e1426", "#2a0610"], 90),
      box(60, 60, PW - 120, PH - 120, p.accent, 2),
      orn("mandala", 307, 220, 800, p.accent, { opacity: 0.2 }),
      arch("ornate-oval", 457, 360, 500, 600, { kind: "bokeh", colors: ["#7a1d33", "#d4a64a", "#f0d48a"], seed: 12 }, { color: p.accent, width: 5 }),
      TC("AN EVENING FOR EDUCATION", PW, 180, { font: f.body, size: 32, weight: 600, ls: 12, color: p.accent }),
      TC("The Lantern Gala", PW, 1040, { font: f.head, size: 150, weight: 500, color: p.ink }),
      orn("flourish", 457, 1240, 500, p.accent),
      TC("Black-tie dinner · Live auction · Jazz quartet", PW, 1360, { font: f.body, size: 40, color: p.muted }),
      TC("Saturday, 12 April 2027 · The Aravalli Grand, New Delhi", PW, 1450, { font: f.head, size: 50, italic: true, color: p.ink }),
      pill(457, 1600, 500, 110, p.accent, "Tables from ₹2.5 L", { color: "#2a0610", size: 38, font: f.body, weight: 700 }),
      TC("All proceeds fund 200 scholarships · The Aurelia Foundation", PW, 1780, { font: f.body, size: 28, color: p.muted }),
    ], "Poster"),
  ];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "mega-festive-sale-poster": festiveSale,
  "stand-up-comedy-night": comedyNight,
  "box-cricket-tournament": boxCricket,
  "cafe-grand-launch": cafeLaunch,
  "yoga-wellness-flyer": yogaStudio,
  "tech-hackathon-poster": hackathon,
  "real-estate-showcase": realEstate,
  "pop-up-flea-market": fleaMarket,
  "masterclass-workshop-flyer": masterclass,
  "charity-gala-poster": charityGala,
};
