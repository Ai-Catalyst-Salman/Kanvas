import type { Page } from "../../schema";
import { PACK as CELEBRATION } from "../../threeD/pack-celebration";
import { PACK as NATURE } from "../../threeD/pack-nature";
import { PACK as SOCIAL } from "../../threeD/pack-social";
import { P, F, T, TC, R, O, G, HL, box, pill, page, frame, grid, cell, orn, obj3d, png3d, star } from "../primitives";

/** Batch 15 · Social Media (12 studio templates; the Batch 3 Grand Opening post and Save the Date story stay in lib/templates.ts). */

const c3d = (id: string) => CELEBRATION.items.find((i) => i.id === `celebration-${id}`);
const n3d = (id: string) => NATURE.items.find((i) => i.id === `nature-${id}`);
const s3d = (id: string) => SOCIAL.items.find((i) => i.id === `social-${id}`);

const SQ = 1080;

// ---------------------------------------------------------------- Instagram 1080 × 1080

function flashSale(): Page[] {
  const p = P.coralRetail;
  const f = F.anton;
  return [
    page(p.accent, [
      G(0, 0, SQ, SQ, ["#ff5a36", "#ff2e63"], 135),
      orn("burst", 640, 60, 400, p.accent2),
      T("UP TO\n60%\nOFF", 640, 150, 400, { font: f.head, size: 84, lh: 0.95, color: "#2a1612", align: "center" }),
      T("FLASH\nSALE", 70, 120, 640, { font: f.head, size: 220, lh: 0.88, color: "#ffffff" }),
      T("48 hours only · Sneakers, tees & bags", 70, 560, 900, { font: f.body, size: 40, weight: 700, color: "#fff1ec" }),
      frame("rounded", 70, 660, 460, 340, { kind: "confetti", colors: ["#ffb000", "#ff5a36", "#2a1612"] }),
      pill(570, 780, 440, 96, "#ffffff", "Shop at kickstreet.in", { color: "#ff2e63", size: 34, font: f.body, weight: 800 }),
      T("Code FLASH60 · Ends Sunday midnight", 570, 900, 440, { font: f.body, size: 24, weight: 600, color: "#ffffff", align: "center" }),
    ], "Post"),
  ];
}

function testimonial(): Page[] {
  const p = P.lavender;
  const f = F.serifSans;
  return [
    page(p.bg, [
      R(60, 60, SQ - 120, SQ - 120, p.surface, { cornerRadius: 40 }),
      orn("quote", 120, 130, 150, p.accent),
      T("They planned our 300-guest wedding in eight weeks and still made it feel personal. Every single detail was looked after.", 120, 300, 840, { font: f.head, size: 52, lh: 1.3, color: p.ink }),
      ...Array.from({ length: 5 }, (_, i) => star(120 + i * 56, 720, 46, "#f5b301")),
      frame("circle", 120, 810, 150, 150, { kind: "petals", colors: ["#e9dff5", "#7b5ea7", "#e09fb7"] }),
      T("Riya & Aditya", 300, 830, 600, { font: f.head, size: 40, weight: 700, color: p.ink }),
      T("Married at Rajmahal Fort Retreat", 300, 885, 600, { font: f.body, size: 26, color: p.muted }),
      T("Saptapadi Weddings", 700, 980, 280, { font: f.body, size: 20, weight: 700, ls: 4, upper: true, color: p.accent, align: "right" }),
    ], "Testimonial"),
  ];
}

function productSpotlight(): Page[] {
  const p = P.peacock;
  const f = F.saas;
  return [
    page(p.bg, [
      G(0, 0, SQ, SQ, ["#06343f", "#0a4654"], 90),
      O(420, 260, 620, p.accent, { opacity: 0.22 }),
      O(560, 400, 360, p.accent2, { opacity: 0.25 }),
      ...obj3d(n3d("coffee"), 500, 300, 480),
      T("NEW", 80, 110, 300, { font: f.body, size: 28, weight: 800, ls: 10, color: p.accent2 }),
      T("Cold Brew\nConcentrate", 80, 160, 560, { font: f.head, size: 84, weight: 800, lh: 1, color: p.ink }),
      T("Single-estate Chikmagalur beans, steeped 18 hours.", 80, 370, 420, { font: f.body, size: 28, lh: 1.4, color: p.muted }),
      pill(80, 860, 300, 84, p.accent2, "₹449 · 500 ml", { color: "#06343f", size: 32, font: f.body, weight: 800 }),
      T("brewhouse.co.in", 80, 980, 500, { font: f.body, size: 24, weight: 600, color: p.muted }),
    ], "Spotlight"),
  ];
}

function swipeCarousel(): Page[] {
  const p = P.sunsetRetail;
  const f = F.grotesk;
  const arrow = (n: number) => [T(`${n}/4`, 900, 980, 120, { font: f.body, size: 26, weight: 700, color: p.accent2, align: "right" }), orn("arrow", 860, 920, 120, p.accent2)];
  const tip = (n: number, title: string, body: string, art: "bokeh" | "waves" | "grid") =>
    page(p.bg, [
      G(0, 0, SQ, SQ, ["#1f0f2e", "#2c1642"], 135),
      T(`0${n}`, 80, 90, 300, { font: f.head, size: 180, color: p.accent, lh: 1 }),
      T(title, 80, 320, 900, { font: f.head, size: 72, lh: 1.05, color: p.ink }),
      T(body, 80, 520, 880, { font: f.body, size: 34, lh: 1.5, color: p.muted }),
      frame("rounded", 80, 740, 520, 260, { kind: art, colors: ["#45285e", "#ff7a59", "#ffd166"], seed: n }),
      ...arrow(n),
    ], title);
  return [
    page(p.bg, [
      G(0, 0, SQ, SQ, ["#ff7a59", "#ffd166"], 135),
      orn("sparkle", 820, 90, 160, "#ffffff"),
      T("3 ways to\ndouble your\nReels reach", 80, 220, 920, { font: f.head, size: 110, lh: 1, color: "#1f0f2e" }),
      T("Swipe →", 80, 860, 400, { font: f.body, size: 40, weight: 700, color: "#1f0f2e" }),
      T("@creatorclass.in", 600, 880, 400, { font: f.body, size: 28, weight: 600, color: "#1f0f2e", align: "right" }),
    ], "Hook"),
    tip(2, "Hook in 1.5 s", "Open on motion or a face. Put the promise in the first caption line.", "bokeh"),
    tip(3, "Post at 7–9 PM", "Our 2026 data: Indian audiences peak after dinner, Tuesday to Thursday.", "waves"),
    tip(4, "Reply in 30 min", "Early comments signal the algorithm. Pin the best one. Save this post!", "grid"),
  ];
}

function diwaliGreeting(): Page[] {
  const p = P.festiveRed;
  const f = F.festive;
  return [
    page(p.bg, [
      G(0, 0, SQ, SQ, ["#8f1a1d", "#4a0a0c"], 90, "radial"),
      orn("mandala", 190, 140, 700, p.accent, { opacity: 0.28 }),
      orn("garland", 40, 30, 1000, p.accent2),
      ...obj3d(c3d("diya"), 380, 360, 320),
      ...obj3d(c3d("diya"), 120, 560, 200),
      ...obj3d(c3d("diya"), 760, 560, 200),
      TC("Shubh Deepavali", SQ, 720, { font: F.script.head, size: 120, color: p.accent }),
      TC("May the festival of lights fill your home with joy and prosperity.", SQ, 870, { font: f.body, size: 30, color: p.ink }, 140),
      TC("— Team Sharma Jewellers", SQ, 980, { font: f.body, size: 24, weight: 700, ls: 4, upper: true, color: p.muted }),
    ], "Greeting"),
  ];
}

// ---------------------------------------------------------------- Stories 1080 × 1920

const ST_W = 1080;
const ST_H = 1920;

function countdownStory(): Page[] {
  const p = P.midnightNeon;
  const f = F.modern;
  return [
    page(p.bg, [
      G(0, 0, ST_W, ST_H, ["#0b0d1a", "#1d1450", "#0b0d1a"], 160),
      orn("rays", -200, 300, 1480, p.accent, { opacity: 0.1 }),
      TC("THE COUNTDOWN IS ON", ST_W, 260, { font: f.body, size: 36, weight: 700, ls: 10, color: p.accent2 }),
      TC("Aurora Tech\nSummit", ST_W, 340, { font: f.head, size: 130, weight: 700, lh: 1, color: p.ink }),
      ...[["07", "DAYS"], ["14", "HRS"], ["32", "MIN"]].flatMap(([v, l], i) => [
        R(110 + i * 300, 760, 260, 300, p.surface, { cornerRadius: 28, stroke: p.line, strokeWidth: 2 }),
        T(v, 110 + i * 300, 790, 260, { font: f.head, size: 150, weight: 700, color: p.ink, align: "center", lh: 1 }),
        T(l, 110 + i * 300, 970, 260, { font: f.body, size: 30, weight: 700, ls: 6, color: p.accent2, align: "center" }),
      ]),
      TC("18 March 2027 · Mumbai", ST_W, 1200, { font: f.body, size: 44, weight: 600, color: p.ink }),
      pill(290, 1340, 500, 100, p.accent, "Get your pass", { size: 40, font: f.body }),
      TC("Link in bio · Early bird ends Friday", ST_W, 1500, { font: f.body, size: 30, color: p.muted }),
      ...obj3d(s3d("notification"), 760, 1560, 240),
    ], "Countdown"),
  ];
}

function btsStory(): Page[] {
  const p = P.ivoryEditorial;
  const f = F.editorial;
  const arts = [
    { kind: "silk" as const, colors: ["#e8d5bf", "#b0532f", "#2f4a3a"] as [string, string, string] },
    { kind: "bokeh" as const, colors: ["#2f4a3a", "#6f8f72", "#e8d5bf"] as [string, string, string] },
    { kind: "arches" as const, colors: ["#f3e3cf", "#2f4a3a", "#b0532f"] as [string, string, string] },
    { kind: "marble" as const, colors: ["#efe6da", "#d9cfc0", "#6f675c"] as [string, string, string] },
    { kind: "petals" as const, colors: ["#f6c9a6", "#b0532f", "#2f4a3a"] as [string, string, string] },
  ];
  return [
    page(p.bg, [
      T("BEHIND\nTHE SCENES", 70, 110, 940, { font: F.grotesk.head, size: 140, lh: 0.92, color: p.ink }),
      T("Day 1 at the studio · Spring ’27 shoot", 70, 400, 940, { font: f.body, size: 32, color: p.muted }),
      grid([cell(0, 0, 0.6, 0.45), cell(0.6, 0, 0.4, 0.45), cell(0, 0.45, 0.4, 0.55), cell(0.4, 0.45, 0.6, 0.3), cell(0.4, 0.75, 0.6, 0.25)], 70, 500, 940, 1200, arts, { gap: 14, radius: 18 }),
      T("@lumierestudio.in", 70, 1760, 600, { font: f.head, size: 40, italic: true, color: p.accent }),
      orn("sparkle", 920, 1740, 90, p.accent),
    ], "BTS"),
  ];
}

function hiringStory(): Page[] {
  const p = P.slateSaas;
  const f = F.saas;
  return [
    page(p.bg, [
      G(0, 0, ST_W, ST_H, ["#eef4ff", "#ffffff"], 90),
      G(0, 0, ST_W, 760, ["#2563eb", "#14b8a6"], 135),
      orn("dots", 640, 60, 400, "#ffffff", { opacity: 0.25 }),
      png3d("brief-case-bag", 640, 380, 360),
      T("WE’RE", 80, 200, 700, { font: f.head, size: 120, weight: 800, color: "#ffffff", lh: 1 }),
      T("HIRING", 80, 320, 700, { font: f.head, size: 160, weight: 800, color: "#ffffff", lh: 1 }),
      T("Join Ledgerly in Bengaluru", 80, 520, 700, { font: f.body, size: 40, weight: 600, color: "#e0f2fe" }),
      ...["Senior Frontend Engineer", "Product Designer", "Customer Success Lead", "Payroll Compliance Analyst"].flatMap((role, i) => [
        R(80, 860 + i * 170, 920, 140, "#ffffff", { cornerRadius: 24, stroke: p.line, strokeWidth: 2 }),
        O(120, 900 + i * 170, 60, i % 2 ? p.accent2 : p.accent),
        T(role, 210, 900 + i * 170, 760, { font: f.head, size: 40, weight: 700, color: p.ink }),
      ]),
      pill(80, 1600, 920, 110, p.ink, "Apply: ledgerly.in/careers", { size: 40, font: f.body }),
      TC("Hybrid · ESOPs · ₹50k learning budget", ST_W, 1770, { font: f.body, size: 30, color: p.muted }),
    ], "Hiring"),
  ];
}

function weekendOffer(): Page[] {
  const p = P.marigold;
  const f = F.playful;
  return [
    page(p.bg, [
      G(0, 0, ST_W, ST_H, ["#fff6e5", "#ffe0a3"], 90),
      O(-200, 1200, 900, p.accent, { opacity: 0.9 }),
      O(600, 1400, 700, p.accent2, { opacity: 0.85 }),
      TC("THIS WEEKEND ONLY", ST_W, 200, { font: f.body, size: 40, weight: 800, ls: 8, color: p.accent2 }),
      TC("Buy 1\nGet 1", ST_W, 290, { font: f.head, size: 220, color: p.ink, lh: 0.95 }),
      TC("on all pizzas, Sat–Sun", ST_W, 740, { font: f.body, size: 48, weight: 700, color: p.ink }),
      ...obj3d(n3d("pizza"), 290, 860, 500),
      pill(240, 1500, 600, 120, "#ffffff", "Order on our app", { color: p.accent2, size: 40, font: f.body, weight: 800 }),
      TC("Fornello Pizzeria · Indiranagar", ST_W, 1700, { font: f.body, size: 36, weight: 700, color: "#ffffff" }),
    ], "Offer"),
  ];
}

// ---------------------------------------------------------------- LinkedIn & YouTube

function linkedinCarousel(): Page[] {
  const p = P.oceanCorporate;
  const f = F.serifSans;
  const LW = 1080;
  const LH = 1350;
  const foot = (n: number) => [HL(80, 1250, 920, p.line), T("Meera Rao · Head of People, Brightwave", 80, 1270, 700, { font: f.body, size: 22, weight: 600, color: p.muted }), T(`${n} / 4`, 840, 1270, 160, { font: f.body, size: 22, weight: 700, color: p.accent, align: "right" })];
  const slide = (n: number, kicker: string, title: string, body: string) =>
    page(p.bg, [
      R(0, 0, 18, LH, p.accent),
      T(kicker, 80, 140, 900, { font: f.body, size: 26, weight: 700, ls: 6, upper: true, color: p.accent }),
      T(title, 80, 200, 920, { font: f.head, size: 76, weight: 600, lh: 1.1, color: p.ink }),
      T(body, 80, 560, 900, { font: f.body, size: 34, lh: 1.55, color: p.muted }),
      ...foot(n),
    ], title.split("\n")[0]);
  return [
    page(p.bg, [
      G(0, 0, LW, LH, ["#0b2440", "#0e5aa7"], 135),
      orn("quote", 80, 140, 140, p.accent2),
      T("Hybrid work\nisn’t broken.\nOur meetings are.", 80, 360, 920, { font: f.head, size: 96, weight: 600, lh: 1.08, color: "#ffffff" }),
      T("4 lessons from 18 months of running a 600-person hybrid team →", 80, 820, 900, { font: f.body, size: 34, lh: 1.45, color: "#cfe3f5" }),
      ...foot(1).map((e) => ("color" in e && e.type === "text" ? { ...e, color: "#cfe3f5" } : e)),
    ], "Hook"),
    slide(2, "Lesson 1", "Default to async.\nMeet to decide.", "We cut recurring meetings by 40%. Updates moved to a 5-minute Loom; meetings are only for decisions."),
    slide(3, "Lesson 2", "Anchor days beat\nmandates.", "Teams pick one shared office day a week. Attendance went up 2.3× without a single policy email."),
    slide(4, "Lesson 3 & 4", "Write it down.\nThen celebrate it.", "Every decision lives in one doc. And every Friday, we share one win in the all-hands. Follow for more →"),
  ];
}

function linkedinBanner(): Page[] {
  const W = 1584;
  const H = 396;
  const p = P.onyxGold;
  const f = F.luxe;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#111014", "#2a2730"], 0),
      orn("laurel", 1120, 40, 320, p.accent, { opacity: 0.85 }),
      T("10", 1190, 110, 180, { font: f.head, size: 140, weight: 600, color: p.accent, align: "center", lh: 1 }),
      T("YEARS", 1190, 250, 180, { font: f.body, size: 22, weight: 700, ls: 8, color: p.accent, align: "center" }),
      T("A DECADE OF CELEBRATIONS", 420, 110, 700, { font: f.body, size: 22, weight: 700, ls: 8, color: p.accent }),
      T("Lumière Events · 2017–2027", 420, 150, 700, { font: f.head, size: 64, weight: 600, color: p.ink }),
      T("2,400 events · 18 cities · one promise", 420, 250, 700, { font: f.body, size: 26, color: p.muted }),
    ], "Banner"),
  ];
}

function youtubeThumb(): Page[] {
  const W = 1280;
  const H = 720;
  const p = P.charcoalCitrus;
  const f = F.anton;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#1a1a1a", "#3a3a3a"], 135),
      frame("circle", 760, 80, 520, 520, { kind: "rays", colors: ["#262626", "#d9f99d", "#facc15"] }),
      box(760, 80, 520, 520, p.accent, 10, { cornerRadius: 260 }),
      T("I QUIT MY\n₹40 LPA JOB", 60, 90, 760, { font: f.head, size: 120, lh: 0.95, color: p.ink }),
      R(60, 380, 560, 110, p.accent, { rotation: -2 }),
      T("HERE’S WHY", 80, 392, 540, { font: f.head, size: 90, color: "#1a1a1a", rotation: -2 }),
      pill(60, 560, 300, 80, "#ef4444", "EP 42 · PODCAST", { size: 28, font: f.body, weight: 800 }),
      ...obj3d(s3d("fire"), 1080, 500, 180),
    ], "Thumbnail"),
  ];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "flash-sale-promo": flashSale,
  "client-testimonial-quote": testimonial,
  "product-spotlight-3d": productSpotlight,
  "swipe-carousel-tips": swipeCarousel,
  "diwali-greetings-post": diwaliGreeting,
  "event-countdown-story": countdownStory,
  "bts-photo-grid-story": btsStory,
  "we-are-hiring-story": hiringStory,
  "weekend-offer-story": weekendOffer,
  "linkedin-thought-carousel": linkedinCarousel,
  "linkedin-milestone-banner": linkedinBanner,
  "youtube-podcast-thumbnail": youtubeThumb,
};

