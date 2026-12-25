import type { Page } from "../../schema";
import { PACK as NATURE } from "../../threeD/pack-nature";
import { P, F, T, TC, R, G, HL, box, pill, page, frame, arch, grid, cell, orn, obj3d, table, form } from "../primitives";

/** Batch 15 · Menus, Catalogs & Forms (6 studio templates). */

const n3d = (id: string) => NATURE.items.find((i) => i.id === `nature-${id}`);
const A4W = 1240;

function fineDiningMenu(): Page[] {
  const W = 1050;
  const H = 1500;
  const p = P.emeraldJewel;
  const f = F.luxe;
  const dish = (name: string, desc: string, price: string, y: number) => [
    T(name, 110, y, 640, { font: f.head, size: 38, weight: 600, color: p.ink }),
    T(price, 760, y + 4, 180, { font: f.head, size: 34, weight: 600, color: p.accent, align: "right" }),
    T(desc, 110, y + 52, 760, { font: f.body, size: 20, color: p.muted }),
  ];
  const cover = page(p.bg, [
    G(0, 0, W, H, ["#114a40", "#082621"], 90),
    box(50, 50, W - 100, H - 100, p.accent, 2),
    arch("arch-tall", 300, 200, 450, 700, { kind: "marble", colors: ["#0d3b33", "#d6b25e", "#f4ecd8"], seed: 9 }, { color: p.accent, width: 4 }),
    TC("VERDANT", W, 990, { font: f.head, size: 110, weight: 500, ls: 18, color: p.ink }),
    orn("divider", 375, 1140, 300, p.accent),
    TC("Modern Indian tasting room · Est. 2019", W, 1200, { font: f.body, size: 24, weight: 600, ls: 4, color: p.accent }),
  ], "Cover");
  const menu = page(p.bg, [
    G(0, 0, W, H, ["#0d3b33", "#082621"], 90),
    box(50, 50, W - 100, H - 100, p.accent, 2),
    TC("Tasting Menu", W, 110, { font: f.head, size: 80, weight: 500, color: p.ink }),
    TC("SEVEN COURSES · ₹4,800 · WINE PAIRING ₹3,200", W, 220, { font: f.body, size: 20, weight: 700, ls: 4, color: p.accent }),
    ...dish("Beetroot Galouti", "smoked yoghurt, puffed amaranth, mint oil", "I", 320),
    ...dish("Coastal Crab Rasam", "tamarind consommé, curry-leaf butter", "II", 470),
    ...dish("Tandoori Broccoli", "almond cream, chilli crisp, pickled shallot", "III", 620),
    ...dish("Kokum Sorbet", "a palate cleanser from the Konkan", "IV", 770),
    ...dish("Lamb Shank Nihari", "bone marrow, saffron sheermal", "V", 920),
    ...dish("Jaggery Crème Brûlée", "nolen gur, toasted sesame", "VI", 1070),
    ...dish("Paan Petits Fours", "gulkand truffle, fennel praline", "VII", 1220),
    TC("Vegetarian menu available · Please tell us about allergies", W, 1380, { font: f.body, size: 18, color: p.muted }),
  ], "Menu");
  return [cover, menu];
}

function cafePriceBoard(): Page[] {
  const W = 1920;
  const H = 1080;
  const p = P.charcoalCitrus;
  const f = F.retro;
  const col = (x: number, title: string, items: [string, string][]) => [
    T(title, x, 240, 500, { font: f.head, size: 64, color: p.accent }),
    HL(x, 330, 500, p.line, 2, "dashed"),
    ...items.flatMap(([n, pr], i) => [T(n, x, 370 + i * 92, 360, { font: f.body, size: 34, color: p.ink }), T(pr, x + 360, 370 + i * 92, 140, { font: f.body, size: 34, weight: 700, color: p.accent2, align: "right" })]),
  ];
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#1f1f1f", "#141414"], 90),
      orn("dots", 1500, 40, 380, p.ink, { opacity: 0.05 }),
      TC("Crumb & Crema", W, 70, { font: f.head, size: 110, color: p.ink }),
      ...col(110, "Coffee", [["Filter kaapi", "₹90"], ["Cappuccino", "₹180"], ["Cold brew", "₹220"], ["Mocha", "₹240"], ["Oat flat white", "₹260"]]),
      ...col(690, "Bakes", [["Butter croissant", "₹160"], ["Almond danish", "₹190"], ["Banana bread", "₹140"], ["Sourdough slice", "₹120"], ["Cinnamon roll", "₹210"]]),
      ...col(1270, "Brunch", [["Masala omelette", "₹260"], ["Avocado toast", "₹340"], ["Akuri on toast", "₹280"], ["Granola bowl", "₹300"], ["Shakshuka", "₹360"]]),
      ...obj3d(n3d("coffee"), 1650, 840, 200),
      ...obj3d(n3d("donut"), 80, 860, 180),
      TC("Ask about today’s specials · Oat & almond milk +₹40", W, 950, { font: f.body, size: 30, color: p.muted }),
    ], "Price board"),
  ];
}

function cateringMenu(): Page[] {
  const p = P.royalMaroon;
  const f = F.royal;
  return [
    page("#fbf3e6", [
      R(0, 0, A4W, 420, p.bg),
      orn("mandala", 820, -120, 520, p.accent, { opacity: 0.3 }),
      T("Wedding Catering", 90, 110, 900, { font: f.head, size: 76, weight: 700, color: p.ink }),
      T("Package menu · Annapurna Caterers · 2027", 90, 220, 900, { font: f.body, size: 32, italic: true, color: p.accent2 }),
      orn("garland", 0, 380, A4W, p.accent),
      table({ id: "catering-packages", label: "Catering packages", group: "menus", keywords: "", accent: "#7a1d33", zebra: true, widths: [1.5, 1, 1, 1], align: ["left", "center", "center", "center"], rows: [["Per plate", "Silver", "Gold", "Royal"], ["Welcome drinks", "2", "3", "5"], ["Live counters", "2", "4", "6"], ["Starters (veg / non-veg)", "4 / 2", "6 / 4", "8 / 6"], ["Main course", "6", "8", "10"], ["Desserts", "3", "4", "6"], ["Price per plate", "₹1,450", "₹2,250", "₹3,600"]] }, 90, 520, 1060, 640, f.body),
      T("Signature counters", 90, 1240, 1060, { font: f.head, size: 44, weight: 700, color: p.bg }),
      T("Rajasthani dal-baati-churma · Awadhi biryani dum · Chaat bazaar · Jalebi-rabri live · Paan bar", 90, 1310, 1060, { font: f.body, size: 26, lh: 1.6, color: "#4a0e1c" }),
      pill(90, 1500, 520, 90, p.bg, "Tasting on request", { color: p.accent2, size: 30, font: f.body }),
      T("Minimum 200 guests · Prices exclude 5% GST", 660, 1525, 490, { font: f.body, size: 22, color: "#7a2a3a", align: "right" }),
    ], "Packages"),
  ];
}

function lookbook(): Page[] {
  const p = P.ivoryEditorial;
  const f = F.fashion;
  const art = (seed: number) => ({ kind: (["silk", "arches", "marble", "petals"] as const)[seed % 4], colors: ["#efe6da", "#b0532f", "#2f4a3a"] as [string, string, string], seed });
  const cover = page(p.bg, [
    grid([cell(0, 0, 1, 1)], 0, 0, A4W, 1300, [art(1)]),
    T("Monsoon\nEdit ’27", 90, 1340, 1060, { font: f.head, size: 140, lh: 0.95, color: p.ink }),
    T("HANDLOOM · LINEN · NATURAL DYES", 90, 1640, 1060, { font: f.body, size: 22, weight: 700, ls: 8, color: p.accent }),
  ], "Cover");
  const spread = page(p.bg, [
    grid([cell(0, 0, 0.5, 0.62), cell(0.5, 0, 0.5, 0.38), cell(0.5, 0.38, 0.5, 0.62), cell(0, 0.62, 0.5, 0.38)], 60, 60, 1120, 1300, [art(2), art(3), art(4), art(5)], { gap: 14 }),
    T("The Indigo Story", 60, 1420, 700, { font: f.head, size: 64, color: p.ink }),
    T("Hand-block printed in Rajasthan, dyed with fermented indigo.", 60, 1510, 700, { font: f.body, size: 24, lh: 1.5, color: p.muted }),
    T("01 Kurta ₹3,490\n02 Wrap skirt ₹2,890\n03 Stole ₹1,690", 820, 1420, 360, { font: f.body, size: 24, lh: 1.7, color: p.ink, align: "right" }),
  ], "Collection");
  const products = page(p.bg, [
    T("Shop the edit", 60, 80, 1120, { font: f.head, size: 72, color: p.ink }),
    ...[["Linen shirt dress", "₹4,290"], ["Kantha jacket", "₹5,990"], ["Ajrakh trousers", "₹2,790"], ["Chanderi dupatta", "₹1,990"], ["Khadi tote", "₹1,290"], ["Kalamkari scarf", "₹1,490"]].flatMap(([n, pr], i) => [
      frame("rounded", 60 + (i % 3) * 380, 220 + Math.floor(i / 3) * 700, 360, 520, art(6 + i)),
      T(n, 60 + (i % 3) * 380, 760 + Math.floor(i / 3) * 700, 360, { font: f.body, size: 26, weight: 600, color: p.ink }),
      T(pr, 60 + (i % 3) * 380, 800 + Math.floor(i / 3) * 700, 360, { font: f.body, size: 24, color: p.accent }),
    ]),
    T("Order on WhatsApp +91 98290 11122 · loomandleaf.in", 60, 1650, 1120, { font: f.body, size: 22, color: p.muted }),
  ], "Products");
  return [cover, spread, products];
}

function npsSurvey(): Page[] {
  const W = 1080;
  const H = 1350;
  const p = P.peacock;
  const f = F.saas;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#06343f", "#0a4654"], 135),
      T("Your feedback, our next event", 80, 80, 920, { font: f.head, size: 56, weight: 800, lh: 1.1, color: p.ink }),
      T("Two minutes, five questions. Thank you!", 80, 160, 920, { font: f.body, size: 26, color: p.muted }),
      form({ id: "nps-survey", label: "Client NPS survey", keywords: "", title: "Client Feedback & NPS", subtitle: "Aurora Tech Summit 2027", accent: "#14b8a6", surface: "#ffffff", showNumbers: true, submitLabel: "Submit feedback", fields: [{ type: "scale_1_10", label: "How likely are you to recommend us to a colleague?", required: true }, { type: "rating_stars", label: "Overall event experience", maxRating: 5 }, { type: "radio", label: "Did the event meet your goals?", options: ["Exceeded", "Met", "Partly", "Not really"] }, { type: "checkbox", label: "What should we keep?", options: ["Speakers", "Venue", "Food", "Networking"] }, { type: "long_text", label: "One thing we should improve", placeholder: "Tell us honestly…" }] }, 80, 240, 920, 1040),
    ], "Survey"),
  ];
}

function leadCard(): Page[] {
  const W = 1080;
  const p = P.lavender;
  const f = F.modern;
  return [
    page(p.bg, [
      G(0, 0, W, 360, ["#7b5ea7", "#e09fb7"], 135),
      orn("sparkle", 900, 60, 110, "#ffffff"),
      T("Stall B-14 · India SaaS Expo", 80, 80, 800, { font: f.body, size: 26, weight: 700, ls: 3, color: "#ffffff" }),
      T("Win a free\npayroll audit", 80, 130, 820, { font: f.head, size: 84, weight: 700, lh: 1, color: "#ffffff" }),
      form({ id: "lead-registration", label: "Event lead card", keywords: "", title: "Register your interest", subtitle: "We’ll call within 48 hours", accent: "#7b5ea7", surface: "#ffffff", submitLabel: "Register", fields: [{ type: "short_text", label: "Full name", required: true, width: "half" }, { type: "short_text", label: "Company", required: true, width: "half" }, { type: "email", label: "Work email", required: true, width: "half" }, { type: "phone", label: "Mobile", width: "half" }, { type: "dropdown", label: "Team size", options: ["1–50", "51–200", "201–1,000", "1,000+"] }, { type: "checkbox", label: "Interested in", options: ["Payroll", "Compliance", "Expense", "HRMS"] }, { type: "date", label: "Best day for a demo" }] }, 80, 400, 920, 900),
    ], "Lead card"),
  ];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "fine-dining-menu": fineDiningMenu,
  "cafe-bakery-price-board": cafePriceBoard,
  "wedding-catering-menu": cateringMenu,
  "product-lookbook-catalog": lookbook,
  "client-feedback-nps": npsSurvey,
  "event-lead-registration": leadCard,
};
