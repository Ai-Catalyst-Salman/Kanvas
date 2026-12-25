import type { Page } from "../../schema";
import { PACK as CELEBRATION } from "../../threeD/pack-celebration";
import { P, F, T, TC, R, O, G, HL, VL, box, pill, page, deck, frame, arch, orn, obj3d, chart, series, rows, table, form, card, slideHead, grid, cell, star } from "../primitives";

/** Batch 15 · Events & Wedding (12 studio templates; the 3 Batch 3 event decks stay in lib/templates.ts). */

const c3d = (id: string) => CELEBRATION.items.find((i) => i.id === `celebration-${id}`);

// ---------------------------------------------------------------- Royal Indian Wedding Suite (4 pages, 9:16)

function royalSuite(): Page[] {
  const W = 1080;
  const H = 1920;
  const names = (pal: typeof P.royalMaroon, y: number, font = F.script.head) => [
    TC("Ishita", W, y, { font, size: 132, color: pal.ink, lh: 1 }),
    TC("&", W, y + 128, { font: F.royal.head, size: 54, color: pal.accent }),
    TC("Kabir", W, y + 196, { font, size: 132, color: pal.ink, lh: 1 }),
  ];
  const border = (pal: typeof P.royalMaroon) => [box(40, 40, W - 80, H - 80, pal.accent, 3), box(58, 58, W - 116, H - 116, pal.accent, 1, { opacity: 0.6 }), orn("corner", 60, 60, 120, pal.accent), orn("corner", W - 180, 60, 120, pal.accent, { rotation: 90 }), orn("corner", 60, H - 180, 120, pal.accent, { rotation: 270 }), orn("corner", W - 180, H - 180, 120, pal.accent, { rotation: 180 })];

  const m = P.royalMaroon;
  const saveDate = page(m.bg, [
    G(0, 0, W, H, [m.bg, "#2a0610"], 90),
    orn("mandala", -260, -260, 760, m.accent, { opacity: 0.12 }),
    orn("mandala", W - 500, H - 500, 760, m.accent, { opacity: 0.12 }),
    ...border(m),
    TC("SAVE THE DATE", W, 170, { font: F.royal.head, size: 40, weight: 600, ls: 12, color: m.accent2 }),
    arch("jharokha", 250, 260, 580, 720, { kind: "arches", colors: ["#7a1d33", "#c98b4f", "#f2d49b"], seed: 5 }, { color: m.accent, width: 6 }),
    orn("garland", 200, 238, 680, m.accent),
    ...names(m, 1040),
    orn("divider", 340, 1400, 400, m.accent),
    TC("14 · 02 · 2027", W, 1450, { font: F.royal.head, size: 58, weight: 600, ls: 6, color: m.ink }),
    TC("The Palace Lawns, Udaipur", W, 1540, { font: F.royal.body, size: 40, italic: true, color: m.muted }),
    TC("Formal invitation to follow", W, 1700, { font: F.luxe.body, size: 22, weight: 600, ls: 6, upper: true, color: m.accent }),
  ], "Save the Date");

  const y = P.marigold;
  const haldi = page(y.bg, [
    G(0, 0, W, H, ["#fff3cf", "#ffd36b"], 90),
    orn("rays", -300, 900, 1680, "#ffffff", { opacity: 0.35 }),
    ...border({ ...m, accent: y.accent2 }),
    orn("garland", 40, 70, 1000, y.accent),
    TC("HALDI CEREMONY", W, 230, { font: F.royal.head, size: 42, weight: 700, ls: 10, color: y.accent2 }),
    arch("multifoil", 230, 330, 620, 700, { kind: "petals", colors: ["#ffcf3f", "#f29f05", "#d9480f"], seed: 9 }, { color: y.accent2, width: 6 }),
    ...obj3d(c3d("marigold"), 110, 920, 220),
    ...obj3d(c3d("kalash"), 760, 900, 220),
    TC("A splash of turmeric,\na shower of blessings", W, 1110, { font: F.festive.head, size: 64, color: y.ink, lh: 1.15 }),
    TC("Thursday, 11 February · 10 AM", W, 1310, { font: F.festive.body, size: 40, weight: 700, color: y.accent2 }),
    TC("The Haveli Courtyard, Udaipur", W, 1380, { font: F.festive.body, size: 32, color: y.muted }),
    pill(330, 1500, 420, 84, y.accent2, "Dress code: Sunshine yellow", { size: 26, font: F.festive.body }),
    TC("with love, the Mehra & Rathore families", W, 1700, { font: F.script.head, size: 54, color: y.ink }),
  ], "Haldi");

  const s = P.peacock;
  const sangeet = page(s.bg, [
    G(0, 0, W, H, ["#06343f", "#031a21"], 90),
    orn("mandala", 140, 220, 800, s.accent2, { opacity: 0.16 }),
    ...border({ ...m, accent: s.accent2 }),
    TC("AN EVENING OF MUSIC & DANCE", W, 170, { font: F.royal.head, size: 30, weight: 600, ls: 8, color: s.accent2 }),
    TC("Sangeet", W, 240, { font: F.script.head, size: 220, color: s.ink, lh: 1 }),
    arch("ogee", 300, 560, 480, 640, { kind: "bokeh", colors: ["#0a4654", "#14b8a6", "#e9b949"], seed: 21 }, { color: s.accent2, width: 5 }),
    ...obj3d(c3d("bells"), 120, 640, 180),
    ...obj3d(c3d("bells"), 780, 640, 180),
    TC("Friday, 12 February · 7 PM onwards", W, 1280, { font: F.luxe.body, size: 40, weight: 700, color: s.ink }),
    TC("The Lake Pavilion, Udaipur", W, 1350, { font: F.royal.body, size: 40, italic: true, color: s.muted }),
    orn("divider", 340, 1450, 400, s.accent2),
    TC("Bollywood · Folk · Live dhol", W, 1510, { font: F.luxe.body, size: 26, weight: 600, ls: 6, upper: true, color: s.accent }),
    TC("Ishita & Kabir", W, 1680, { font: F.script.head, size: 72, color: s.accent2 }),
  ], "Sangeet");

  const g = P.onyxGold;
  const reception = page(g.bg, [
    G(0, 0, W, H, ["#1c1a20", "#0b0a0d"], 90),
    ...border({ ...m, accent: g.accent }),
    TC("THE WEDDING RECEPTION", W, 180, { font: F.royal.head, size: 38, weight: 600, ls: 10, color: g.accent }),
    arch("arch-tall", 290, 270, 500, 800, { kind: "silk", colors: ["#2a2730", "#c9a96e", "#8c6a3a"], seed: 4 }, { color: g.accent, width: 4 }),
    orn("flourish", 290, 1100, 500, g.accent),
    ...names(g, 1190, F.script.head),
    TC("Sunday, 14 February · 8 PM", W, 1500, { font: F.luxe.body, size: 40, weight: 600, color: g.ink }),
    TC("The Grand Durbar Hall, The Lakeview Palace", W, 1570, { font: F.luxe.head, size: 42, italic: true, color: g.muted }),
    TC("Black tie · Dinner & dancing", W, 1720, { font: F.luxe.body, size: 24, weight: 600, ls: 6, upper: true, color: g.accent }),
  ], "Reception");

  return [saveDate, haldi, sangeet, reception];
}

// ---------------------------------------------------------------- Event Run-of-Show Deck (5 pages, 16:9)

function runOfShow(): Page[] {
  const W = 1920;
  const p = P.charcoalCitrus;
  const f = F.modern;
  const brand = "Northlight Productions · Run of show";
  const cover = page(p.bg, [
    G(0, 0, W, 1080, ["#1a1a1a", "#0d0d0d"], 135),
    R(0, 0, 24, 1080, p.accent),
    T("RUN OF SHOW · v3.2", 140, 220, 900, { font: f.body, size: 24, weight: 700, ls: 8, color: p.accent }),
    T("Aurora Tech\nSummit 2027", 140, 280, 1100, { font: f.head, size: 140, weight: 700, lh: 0.98, color: p.ink }),
    T("Hall A, Bayview Convention Centre, Mumbai · 18 March 2027", 140, 600, 1100, { font: f.body, size: 30, color: p.muted }),
    pill(140, 700, 300, 64, p.accent, "Doors 08:30", { color: "#1a1a1a", size: 24, font: f.body }),
    pill(460, 700, 300, 64, "transparent", "Live 09:30", { color: p.ink, stroke: p.ink, size: 24, font: f.body }),
    grid([cell(0, 0, 0.6, 1), cell(0.6, 0, 0.4, 0.5), cell(0.6, 0.5, 0.4, 0.5)], 1240, 140, 560, 800, [{ kind: "grid", colors: ["#262626", "#3a3a3a", "#d9f99d"] }, { kind: "bokeh", colors: ["#1a1a1a", "#4d4d4d", "#facc15"] }], { gap: 12, radius: 14 }),
    T(brand, 140, 1000, 900, { font: f.body, size: 16, weight: 600, ls: 4, upper: true, color: p.muted }),
  ], "Cover");

  const timeline = page(p.bg, [
    ...slideHead(W, "Show flow", "The day at a glance", p, f, 2, brand),
    chart("timeline", 120, 330, 1680, 360, { labelHeader: "Cue", series: series(["Time", p.accent]), rows: rows(["08:30 Doors", 1], ["09:30 Keynote", 2], ["11:00 Panels", 3], ["13:00 Lunch", 4], ["15:30 Demos", 5], ["18:00 Awards", 6]) }, { textColor: p.ink, fontSize: 22 }),
    ...card(120, 740, 520, 220, p, f, "Green room", "Speakers check in by 08:45. Mic test with A1 at 09:00.", { fill: p.surface }),
    ...card(700, 740, 520, 220, p, f, "Stage manager", "Calls standby 2 minutes before every cue. Clock is house time.", { fill: p.surface }),
    ...card(1280, 740, 520, 220, p, f, "Broadcast", "Stream goes live at 09:25 with the countdown loop.", { fill: p.surface }),
  ], "Timeline");

  const cues = page(p.bg, [
    ...slideHead(W, "Cue sheet", "Keynote block · 09:30–11:00", p, f, 3, brand),
    table({ id: "ros-cues", label: "Cue sheet", group: "schedules", keywords: "", accent: "#84cc16", zebra: true, widths: [0.6, 0.6, 2, 1.2, 1.2], rows: [["Cue", "Time", "Segment", "Audio", "Video / Light"], ["Q1", "09:30", "Countdown + house lights down", "Walk-in track", "Logo loop"], ["Q2", "09:32", "Host welcome — Meera Rao", "Lapel 1", "Spot centre"], ["Q3", "09:40", "Opening film (3:20)", "Playback", "Full LED"], ["Q4", "09:44", "CEO keynote — Arjun Bhat", "Headset 2", "IMAG + slides"], ["Q5", "10:20", "Product demo", "Lapel 3", "Demo feed"], ["Q6", "10:50", "Fireside Q&A", "Handhelds ×2", "Warm wash"]] }, 120, 330, 1680, 620),
  ], "Cue sheet");

  const crew = page(p.bg, [
    ...slideHead(W, "Crew & contacts", "Who to call", p, f, 4, brand),
    ...[["Show caller", "Ritu Menon", "+91 98200 11223"], ["Technical director", "Sameer Kulkarni", "+91 98330 44556"], ["Stage manager", "Ananya Pillai", "+91 99870 77889"], ["Talent lead", "Farhan Ali", "+91 98190 22334"]].flatMap(([role, name, phone], i) => [
      R(120 + i * 430, 340, 400, 520, p.surface, { cornerRadius: 18 }),
      O(160 + i * 430, 380, 120, p.accent, { opacity: 0.9 }),
      T(name.split(" ").map((w) => w[0]).join(""), 160 + i * 430, 418, 120, { font: f.head, size: 40, weight: 700, color: "#1a1a1a", align: "center" }),
      T(role.toUpperCase(), 160 + i * 430, 540, 340, { font: f.body, size: 18, weight: 700, ls: 3, color: p.accent }),
      T(name, 160 + i * 430, 580, 340, { font: f.head, size: 34, weight: 700, color: p.ink }),
      T(phone, 160 + i * 430, 640, 340, { font: f.body, size: 24, color: p.muted }),
      HL(160 + i * 430, 720, 320, p.line),
      T("Channel " + (i + 1) + " on comms", 160 + i * 430, 750, 320, { font: f.body, size: 20, color: p.muted }),
    ]),
  ], "Crew");

  const plan = page(p.bg, [
    ...slideHead(W, "Contingency", "If something slips", p, f, 5, brand),
    ...card(120, 340, 540, 300, p, f, "Speaker runs long", "Host trims the Q&A; awards hold at 18:00. Stage manager flashes the 2-minute card.", { num: "A", fill: p.surface }),
    ...card(690, 340, 540, 300, p, f, "Power or LED fault", "Switch to the backup projector in 90 seconds. Host bridges with the audience poll.", { num: "B", fill: p.surface }),
    ...card(1260, 340, 540, 300, p, f, "Rain at arrivals", "Umbrella team at gates 2 and 4; re-route queues through the covered atrium.", { num: "C", fill: p.surface }),
    R(120, 700, 1680, 200, p.accent, { cornerRadius: 18 }),
    T("Golden rule: the show caller decides. One voice on comms.", 180, 770, 1560, { font: f.head, size: 44, weight: 700, color: "#1a1a1a" }),
  ], "Contingency");

  return deck([cover, timeline, cues, crew, plan], p.accent, "push");
}

// ---------------------------------------------------------------- Wedding Weekend Itinerary (3 pages, 5×7)

function weekendItinerary(): Page[] {
  const W = 1050;
  const p = P.sage;
  const f = F.serifSans;
  const day = (title: string, date: string, items: [string, string, string][], art: [string, string, string], seed: number) =>
    page(p.bg, [
      R(0, 0, W, 1500, p.bg),
      frame("rounded", 60, 60, W - 120, 420, { kind: "petals", colors: art, seed }),
      R(60, 380, 420, 100, p.bg),
      T(date, 90, 400, 380, { font: f.body, size: 22, weight: 700, ls: 4, upper: true, color: p.accent }),
      T(title, 60, 520, W - 120, { font: f.head, size: 72, weight: 600, color: p.ink }),
      orn("leaf", W - 140, 520, 50, p.accent, { opacity: 0.8 }),
      ...items.flatMap(([time, what, where], i) => [
        T(time, 60, 680 + i * 170, 180, { font: f.head, size: 34, weight: 600, color: p.accent }),
        VL(260, 680 + i * 170, 130, p.line, 2),
        O(252, 690 + i * 170, 16, p.accent),
        T(what, 300, 676 + i * 170, 680, { font: f.head, size: 34, weight: 600, color: p.ink }),
        T(where, 300, 726 + i * 170, 680, { font: f.body, size: 22, color: p.muted, lh: 1.4 }),
      ]),
      T("Ishita & Kabir · Udaipur weekend", 60, 1420, W - 120, { font: f.body, size: 18, weight: 600, ls: 4, upper: true, color: p.muted, align: "center" }),
    ], title);
  return [
    day("Friday · Arrivals & Mehendi", "12 February 2027", [["12:00", "Welcome lunch", "Haveli Courtyard · smart casual"], ["16:00", "Mehendi & chai", "Garden terrace · henna artists from 3 PM"], ["20:00", "Rooftop dinner", "Lakeside Ghat · lake views, jackets advised"], ["23:00", "Late-night chaat", "Poolside · for the night owls"]], ["#cfe0c3", "#6b8f71", "#e9d8a6"], 3),
    day("Saturday · Haldi & Sangeet", "13 February 2027", [["10:00", "Haldi ceremony", "The Courtyard · wear yellow"], ["13:30", "Lunch & lawn games", "Palace lawns · shaded seating"], ["19:00", "Sangeet night", "The Lake Pavilion · dance floor opens 21:00"], ["01:00", "Shuttles to hotels", "Every 20 minutes from Gate 2"]], ["#f6e7b4", "#c9a66b", "#6b8f71"], 8),
    day("Sunday · Pheras & Reception", "14 February 2027", [["09:00", "Baraat assembles", "Hotel porch · safas tied from 8:30"], ["11:00", "Pheras", "Mandap by the lake · seated by 10:45"], ["14:00", "Family lunch", "Durbar Hall"], ["20:00", "Reception", "The Lakeview Palace · black tie"]], ["#e8d7d0", "#a3916a", "#6b8f71"], 15),
  ];
}

// ---------------------------------------------------------------- Gala Dinner Menu (2 pages)

function galaMenu(): Page[] {
  const W = 1050;
  const H = 1500;
  const p = P.onyxGold;
  const f = F.luxe;
  const cover = page(p.bg, [
    G(0, 0, W, H, ["#1c1a20", "#0b0a0d"], 90),
    box(50, 50, W - 100, H - 100, p.accent, 2),
    orn("mandala", 225, 250, 600, p.accent, { opacity: 0.22 }),
    TC("THE AURELIA FOUNDATION", W, 300, { font: f.body, size: 24, weight: 600, ls: 10, color: p.accent }),
    TC("Gala\nDinner", W, 520, { font: f.head, size: 160, weight: 500, lh: 0.95, color: p.ink }),
    orn("flourish", 325, 880, 400, p.accent),
    TC("Saturday, 6 March 2027", W, 980, { font: f.head, size: 40, italic: true, color: p.muted }),
    TC("The Aravalli Grand, New Delhi", W, 1040, { font: f.body, size: 24, weight: 500, ls: 3, color: p.muted }),
  ], "Cover");
  const course = (label: string, dish: string, note: string, y: number) => [
    TC(label, W, y, { font: f.body, size: 20, weight: 700, ls: 8, color: p.accent }),
    TC(dish, W, y + 40, { font: f.head, size: 44, weight: 600, color: p.ink }),
    TC(note, W, y + 104, { font: f.head, size: 26, italic: true, color: p.muted }),
  ];
  const menu = page(p.bg, [
    G(0, 0, W, H, ["#16141a", "#0b0a0d"], 90),
    box(50, 50, W - 100, H - 100, p.accent, 2),
    TC("Menu", W, 110, { font: f.head, size: 96, weight: 500, color: p.ink }),
    orn("divider", 375, 240, 300, p.accent),
    ...course("AMUSE-BOUCHE", "Saffron Pani Puri", "chilled mango ras, mint pearls", 310),
    ...course("FIRST COURSE", "Burrata & Heirloom Beets", "pistachio dukkah, aged balsamic", 500),
    ...course("MAIN", "Kashmiri Lamb Rogan Josh", "or wild mushroom galouti · saffron pulao", 690),
    ...course("DESSERT", "Rose & Cardamom Pavlova", "rabri cream, candied petals", 880),
    ...course("TO FINISH", "Single-origin Coffee & Mithai", "Coorg pour-over, kaju katli", 1070),
    orn("divider", 375, 1270, 300, p.accent),
    TC("Wine pairing by Vineyard Reserve · Please inform us of allergies", W, 1330, { font: f.body, size: 18, color: p.muted }),
  ], "Menu");
  return [cover, menu];
}

// ---------------------------------------------------------------- singles

function conferenceBackdrop(): Page[] {
  const W = 1920;
  const p = P.indigoTech;
  const f = F.modern;
  const logos = [];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) logos.push(T("AURORA ’27", 1060 + c * 210, 160 + r * 210 + (c % 2) * 105, 200, { font: f.head, size: 28, weight: 700, color: p.muted, opacity: 0.45, align: "center" }));
  return [
    page(p.bg, [
      G(0, 0, W, 1080, ["#0f1030", "#1b1d4a", "#2b1760"], 120),
      orn("dots", 1000, 80, 900, p.accent, { opacity: 0.12 }),
      ...logos,
      R(0, 0, 1000, 1080, p.bg, { opacity: 0.88 }),
      T("ANNUAL TECHNOLOGY CONFERENCE", 120, 230, 820, { font: f.body, size: 26, weight: 700, ls: 7, color: p.accent2 }),
      T("Aurora\nTech Summit", 120, 290, 860, { font: f.head, size: 140, weight: 700, lh: 0.95, color: p.ink }),
      T("Building what’s next, responsibly.", 120, 600, 820, { font: f.body, size: 40, color: p.muted }),
      pill(120, 700, 420, 72, p.accent, "18–19 March 2027 · Mumbai", { size: 26, font: f.body }),
      T("#AuroraSummit", 120, 840, 600, { font: f.head, size: 36, weight: 700, color: p.accent2 }),
      T("Presented by Northwind Cloud · Powered by Kestrel AI", 120, 940, 900, { font: f.body, size: 22, color: p.muted }),
    ], "Backdrop"),
  ];
}

function sangeetPoster(): Page[] {
  const W = 1414;
  const H = 2000;
  const p = P.midnightNeon;
  const f = F.festive;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#1b0b3a", "#0b0d1a", "#311045"], 160),
      orn("rays", -300, 300, 2000, p.accent, { opacity: 0.12 }),
      orn("mandala", 257, 340, 900, p.accent2, { opacity: 0.35 }),
      ...obj3d(c3d("party-popper"), 120, 1200, 300),
      ...obj3d(c3d("music"), 1000, 1180, 300),
      TC("THE MEHRA FAMILY PRESENTS", W, 160, { font: f.body, size: 32, weight: 700, ls: 10, color: p.accent2 }),
      TC("Sangeet\nNight", W, 560, { font: F.script.head, size: 260, color: p.ink, lh: 0.9 }),
      TC("Bollywood · Bhangra · Live dhol", W, 1150, { font: f.body, size: 40, weight: 700, ls: 4, color: p.accent2 }),
      pill(457, 1520, 500, 96, p.accent, "Sat · 13 Feb · 8 PM", { size: 36, font: f.body }),
      TC("The Lake Pavilion, Udaipur", W, 1660, { font: f.head, size: 54, color: p.ink }),
      TC("Dress code: Sparkle & sequins", W, 1770, { font: f.body, size: 30, color: p.muted }),
    ], "Poster"),
  ];
}

function mehendiStandee(): Page[] {
  const W = 1000;
  const H = 2400;
  const p = P.emeraldJewel;
  const f = F.royal;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#0d3b33", "#082621"], 90),
      box(36, 36, W - 72, H - 72, p.accent, 3),
      orn("garland", 30, 60, 940, p.accent2),
      TC("WELCOME TO THE", W, 250, { font: f.head, size: 40, weight: 600, ls: 10, color: p.accent }),
      TC("Mehendi", W, 310, { font: F.script.head, size: 200, color: p.ink, lh: 1 }),
      arch("lotus", 200, 600, 600, 540, { kind: "petals", colors: ["#2b7a5f", "#d6b25e", "#e07a5f"], seed: 17 }, { color: p.accent, width: 5 }),
      orn("paisley", 80, 640, 120, p.accent, { opacity: 0.8 }),
      orn("paisley", 800, 640, 120, p.accent, { opacity: 0.8, rotation: 20 }),
      TC("of", W, 1200, { font: f.body, size: 48, italic: true, color: p.muted }),
      TC("Ishita & Kabir", W, 1270, { font: F.script.head, size: 120, color: p.accent }),
      orn("divider", 300, 1460, 400, p.accent),
      TC("Henna · Chai bar · Folk music", W, 1540, { font: F.luxe.body, size: 34, weight: 600, color: p.ink }),
      TC("Friday, 12 February 2027", W, 1620, { font: f.body, size: 44, italic: true, color: p.muted }),
      orn("lotus", 340, 1880, 320, p.accent, { opacity: 0.9 }),
      TC("#IshKaBir", W, 2160, { font: F.luxe.body, size: 40, weight: 700, ls: 4, color: p.accent2 }),
    ], "Standee"),
  ];
}

function rsvpCard(): Page[] {
  const W = 1050;
  const H = 1500;
  const p = P.blush;
  const f = F.classic;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#fbefea", "#f3dcd5"], 90),
      orn("flourish", 275, 60, 500, p.accent),
      TC("Kindly respond", W, 150, { font: F.script.head, size: 96, color: p.ink }),
      TC("by 15 January 2027 · Ishita & Kabir · Udaipur", W, 280, { font: f.body, size: 24, italic: true, color: p.muted }),
      form({ id: "wedding-rsvp-card", label: "Wedding RSVP", keywords: "", title: "Guest RSVP", subtitle: "We can’t wait to celebrate with you", accent: "#c8737f", surface: "#ffffff", submitLabel: "Send RSVP", fields: [{ type: "short_text", label: "Guest name(s)", required: true }, { type: "radio", label: "Will you join us?", required: true, options: ["Joyfully accept", "Regretfully decline"] }, { type: "checkbox", label: "Events you will attend", options: ["Mehendi", "Haldi", "Sangeet", "Reception"] }, { type: "dropdown", label: "Number of guests", options: ["1", "2", "3", "4"], width: "half" }, { type: "phone", label: "WhatsApp number", width: "half" }, { type: "long_text", label: "Dietary preferences", placeholder: "Jain, vegan, allergies…" }] }, 105, 360, 840, 1040),
      TC("♡", W, 1410, { font: f.head, size: 40, color: p.accent }),
    ], "RSVP"),
  ];
}

function boothBanner(): Page[] {
  const W = 2880;
  const H = 960;
  const p = P.slateSaas;
  const f = F.saas;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#eef4ff", "#ffffff"], 0),
      G(1900, 0, 980, H, ["#2563eb", "#14b8a6"], 135),
      orn("dots", 2000, 80, 800, "#ffffff", { opacity: 0.2 }),
      ...obj3d(CELEBRATION.items.find((i) => i.id === "celebration-gift"), 2100, 220, 520),
      T("STALL B-14 · INDIA SAAS EXPO 2027", 140, 170, 1700, { font: f.body, size: 34, weight: 700, ls: 8, color: p.accent }),
      T("Payroll that runs itself.", 140, 240, 1760, { font: f.head, size: 150, weight: 800, lh: 1, color: p.ink }),
      T("GST-ready payslips, PF & ESI filings and same-day salary credit for 5,000+ Indian businesses.", 140, 520, 1600, { font: f.body, size: 40, lh: 1.4, color: p.muted }),
      pill(140, 720, 520, 100, p.accent, "Book a live demo", { size: 38, font: f.body }),
      T("ledgerly.in", 720, 748, 600, { font: f.head, size: 44, weight: 700, color: p.ink }),
    ], "Banner"),
  ];
}

function ledWelcome(): Page[] {
  const W = 1920;
  const p = P.sunsetRetail;
  const f = F.poster;
  return [
    page(p.bg, [
      G(0, 0, W, 1080, ["#2c1642", "#ff7a59", "#ffd166"], 20),
      orn("rays", 260, -440, 1400, "#ffffff", { opacity: 0.12 }),
      R(0, 0, W, 1080, "#1f0f2e", { opacity: 0.35 }),
      TC("WELCOME TO", W, 220, { font: f.body, size: 48, weight: 700, ls: 16, color: p.accent2 }),
      TC("SPARK 2027", W, 300, { font: f.head, size: 300, color: "#ffffff", lh: 0.95 }),
      TC("Annual Sales Kick-off · Team Ignite", W, 640, { font: f.body, size: 48, weight: 600, color: "#ffffff" }),
      pill(710, 780, 500, 84, "#ffffff", "Wi-Fi: Spark27 · Pass: ignite2027", { color: "#2c1642", size: 26, font: f.body }),
      star(200, 160, 90, p.accent2),
      star(1640, 820, 120, "#ffffff", 4, 0.3),
    ], "LED screen"),
  ];
}

function lineupPoster(): Page[] {
  const W = 1414;
  const H = 2000;
  const p = P.charcoalCitrus;
  const f = F.poster;
  const acts = [["FRI", "The Night Trains", "Raag Collective", "Neel Arora"], ["SAT", "Ocean Avenue", "Tara Tapes", "Paper Kites"], ["SUN", "Chai & Toast Club", "The Velvet Cats", "Ira Sen"]];
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#1a1a1a", "#262626"], 90),
      orn("wave", 0, 120, W, p.accent, { opacity: 0.9 }),
      T("MONSOON\nSOUNDS ’27", 90, 260, 1240, { font: f.head, size: 230, color: p.ink, lh: 0.88 }),
      T("3-day indie music festival · Bengaluru", 90, 700, 1200, { font: f.body, size: 40, weight: 600, color: p.accent }),
      ...acts.flatMap(([d, a, b, c], i) => [
        T(d, 90, 860 + i * 300, 200, { font: f.head, size: 90, color: p.accent }),
        T(a.toUpperCase(), 330, 860 + i * 300, 1000, { font: f.head, size: 84, color: p.ink }),
        T(`${b}  ·  ${c}`, 330, 960 + i * 300, 1000, { font: f.body, size: 36, color: p.muted }),
        HL(90, 1120 + i * 300, 1234, p.line, 2),
      ]),
      pill(90, 1800, 560, 100, p.accent, "Tickets from ₹1,499", { color: "#1a1a1a", size: 40, font: f.body }),
      T("Palace Grounds · 24–26 July", 700, 1830, 640, { font: f.body, size: 30, color: p.muted, align: "right" }),
    ], "Lineup"),
  ];
}

function thankYouCard(): Page[] {
  const W = 1500;
  const H = 1050;
  const p = P.terracotta;
  const f = F.serifSans;
  const front = page(p.bg, [
    G(0, 0, W, H, ["#f4e9dd", "#ecd8c4"], 90),
    frame("arch", 900, 120, 480, 810, { kind: "arches", colors: ["#e6c9ae", "#c0603d", "#4f6d5a"], seed: 6 }),
    T("thank\nyou", 120, 220, 760, { font: F.script.head, size: 220, color: p.ink, lh: 0.9 }),
    orn("leaf", 120, 720, 60, p.accent2),
    T("for making our Annual Gala unforgettable", 210, 740, 640, { font: f.body, size: 30, color: p.muted, lh: 1.4 }),
  ], "Front");
  const back = page(p.surface, [
    R(0, 0, W, H, p.surface),
    R(0, 0, 24, H, p.accent),
    T("Dear friend,", 140, 160, 1200, { font: f.head, size: 56, italic: true, color: p.ink }),
    T("Because of you, the Aurelia Foundation raised ₹48 lakh for\n120 scholarships this year. Thank you for your time, your\ngenerosity and your company on a wonderful evening.", 140, 280, 1220, { font: f.body, size: 32, lh: 1.6, color: p.ink }),
    T("With gratitude,", 140, 620, 600, { font: f.body, size: 28, color: p.muted }),
    T("Naina Kapoor", 140, 670, 800, { font: F.script.head, size: 90, color: p.accent }),
    T("Chair, The Aurelia Foundation", 140, 800, 800, { font: f.body, size: 24, weight: 600, ls: 3, upper: true, color: p.muted }),
    orn("sparkle", 1260, 760, 120, p.accent, { opacity: 0.7 }),
  ], "Back");
  return [front, back];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "royal-indian-wedding-suite": royalSuite,
  "event-run-of-show": runOfShow,
  "wedding-weekend-itinerary": weekendItinerary,
  "gala-dinner-menu": galaMenu,
  "conference-backdrop": conferenceBackdrop,
  "sangeet-night-poster": sangeetPoster,
  "mehendi-welcome-standee": mehendiStandee,
  "wedding-guest-rsvp": rsvpCard,
  "exhibition-booth-banner": boothBanner,
  "stage-led-welcome": ledWelcome,
  "artist-lineup-poster": lineupPoster,
  "event-thank-you-card": thankYouCard,
};
