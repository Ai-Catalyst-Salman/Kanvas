import type { EditorElement, Page } from "../../schema";
import { PACK as BUSINESS } from "../../threeD/pack-business";
import { PACK as TECH } from "../../threeD/pack-tech";
import { P, F, T, TC, R, O, G, HL, pill, page, deck, frame, grid, cell, orn, obj3d, png3d, chart, series, rows, sheet, table, card, stat, bullets, slideHead, type Pal, type Pair, type SlotArt } from "../primitives";

/** Batch 15 · Presentations (11 studio decks, 16:9; the Batch 3 Quarterly Business Review stays in lib/templates.ts). */

const W = 1920;
const H = 1080;
const b3d = (id: string) => BUSINESS.items.find((i) => i.id === `business-${id}`);
const t3d = (id: string) => TECH.items.find((i) => i.id === `tech-${id}`);

interface Kit {
  p: Pal;
  f: Pair;
  brand: string;
}

/** Split cover: copy on the left, artwork panel on the right. */
function coverSplit(k: Kit, kicker: string, title: string, sub: string, art: SlotArt, extra: EditorElement[] = []): Page {
  return page(k.p.bg, [
    R(0, 0, W, H, k.p.bg),
    frame("rounded", 1100, 0, 820, H, art, { name: "Cover image" }),
    R(1100, 0, 6, H, k.p.accent),
    T(kicker, 140, 260, 900, { font: k.f.body, size: 24, weight: 700, ls: 8, upper: true, color: k.p.accent }),
    T(title, 140, 320, 920, { font: k.f.head, size: 110, weight: 700, lh: 1.0, color: k.p.ink }),
    T(sub, 140, 320 + 110 * title.split("\n").length + 40, 860, { font: k.f.body, size: 30, lh: 1.45, color: k.p.muted }),
    T(k.brand, 140, 960, 900, { font: k.f.body, size: 18, weight: 700, ls: 5, upper: true, color: k.p.muted }),
    ...extra,
  ], "Cover");
}

/** Full-bleed gradient cover with a centred title. */
function coverCentered(k: Kit, kicker: string, title: string, sub: string, stops: string[], extra: EditorElement[] = []): Page {
  return page(k.p.bg, [
    G(0, 0, W, H, stops, 135),
    ...extra,
    TC(kicker, W, 300, { font: k.f.body, size: 26, weight: 700, ls: 10, upper: true, color: k.p.accent2 }),
    TC(title, W, 360, { font: k.f.head, size: 130, weight: 700, lh: 1, color: k.p.ink }),
    TC(sub, W, 360 + 130 * title.split("\n").length + 40, { font: k.f.body, size: 32, color: k.p.muted }),
    TC(k.brand, W, 960, { font: k.f.body, size: 18, weight: 700, ls: 6, upper: true, color: k.p.muted }),
  ], "Cover");
}

/** Closing slide: big thank-you plus contact. */
function closing(k: Kit, title: string, contact: string, n: number, stops?: string[]): Page {
  return page(k.p.bg, [
    stops ? G(0, 0, W, H, stops, 135) : R(0, 0, W, H, k.p.bg),
    orn("sparkle", 1560, 180, 160, k.p.accent, { opacity: 0.8 }),
    T(title, 140, 330, 1500, { font: k.f.head, size: 120, weight: 700, lh: 1, color: k.p.ink }),
    HL(140, 330 + 120 * title.split("\n").length + 40, 200, k.p.accent, 6),
    T(contact, 140, 330 + 120 * title.split("\n").length + 90, 1300, { font: k.f.body, size: 32, lh: 1.5, color: k.p.muted }),
    T(String(n).padStart(2, "0"), W - 200, 96, 80, { font: k.f.body, size: 20, weight: 600, align: "right", color: k.p.muted }),
  ], "Thank you");
}

// ---------------------------------------------------------------- 1. Startup Investor Pitch Deck (6)

function investorPitch(): Page[] {
  const k: Kit = { p: P.midnightNeon, f: F.modern, brand: "Kestrel AI · Seed round 2027" };
  const { p, f } = k;
  return deck([
    coverCentered(k, "Seed round · ₹12 Cr", "Kestrel AI", "Voice agents that close support tickets in any Indian language.", ["#0b0d1a", "#1d1450", "#0b0d1a"], [orn("rays", 460, -300, 1000, p.accent, { opacity: 0.12 }), ...obj3d(t3d("robot"), 1460, 620, 320), ...obj3d(t3d("ai-sparkle"), 180, 640, 240)]),
    page(p.bg, [
      ...slideHead(W, "The problem", "Support teams drown in repetitive calls", p, f, 2, k.brand),
      ...stat(140, 400, 480, "68%", "of support calls in India are\nrepeat “where is my order” queries", p, f, { size: 120 }),
      ...stat(720, 400, 480, "11 min", "average hold time across\nD2C brands in 2026", p, f, { size: 120, color: p.accent2 }),
      ...stat(1300, 400, 480, "₹410", "cost per resolved ticket\nwith human-only teams", p, f, { size: 120 }),
      R(140, 780, 1640, 2, p.line),
      T("Source: Kestrel survey of 214 support leaders, Nov 2026", 140, 810, 1200, { font: f.body, size: 20, color: p.muted }),
    ], "Problem"),
    page(p.bg, [
      ...slideHead(W, "The product", "One agent, twelve languages, zero hold music", p, f, 3, k.brand),
      frame("laptop", 980, 300, 820, 560, { kind: "grid", colors: ["#151935", "#7c5cff", "#22d3ee"] }, { chrome: "#1f2937" }),
      bullets(["Answers in Hindi, Tamil, Bengali and 9 more", "Plugs into your store, CRM and helpdesk in a day", "Hands off to a human with full context", "DPDP-compliant: data stays in India"], 140, 330, 780, p, f, 30, p.ink),
      pill(140, 720, 360, 72, p.accent, "Live in 48 hours", { size: 26, font: f.body }),
    ], "Product"),
    page(p.bg, [
      ...slideHead(W, "Traction", "Revenue up 4.2× in 12 months", p, f, 4, k.brand),
      chart("area", 120, 320, 1100, 600, { labelHeader: "Month", series: series(["MRR (₹ lakh)", p.accent]), rows: rows(["Jan", 6], ["Mar", 9], ["May", 13], ["Jul", 16], ["Sep", 19], ["Nov", 25]) }, { textColor: p.muted, fontSize: 20, smooth: true, fillStyle: "gradient", numberFormat: "plain", gridlines: false }),
      chart("kpi", 1300, 330, 500, 280, { labelHeader: "Month", series: series(["Paying brands", p.accent2]), rows: rows(["Q1", 38], ["Q2", 61], ["Q3", 88], ["Q4", 126]) }, { textColor: p.ink, fontSize: 22 }),
      chart("progress-ring", 1360, 640, 380, 300, { labelHeader: "Metric", series: series(["Net revenue retention", p.accent]), rows: rows(["NRR", 132]) }, { textColor: p.ink, progressMax: 150, centerLabel: "132% NRR", fontSize: 22 }),
    ], "Traction"),
    page(p.bg, [
      ...slideHead(W, "Business model", "Priced per resolved conversation", p, f, 5, k.brand),
      ...[["Starter", "₹14,999 / mo", "2,000 resolutions · 3 languages"], ["Growth", "₹49,999 / mo", "10,000 resolutions · all languages"], ["Enterprise", "Custom", "Private cloud · SLA · SSO"]].flatMap(([t, price, d], i) => [
        R(140 + i * 560, 330, 520, 520, i === 1 ? p.accent : p.surface, { cornerRadius: 24 }),
        T(t, 190 + i * 560, 380, 420, { font: f.body, size: 26, weight: 700, ls: 4, upper: true, color: i === 1 ? "#ffffff" : p.accent2 }),
        T(price, 190 + i * 560, 440, 420, { font: f.head, size: 60, weight: 700, color: p.ink }),
        T(d, 190 + i * 560, 540, 420, { font: f.body, size: 26, lh: 1.5, color: i === 1 ? "#ede9fe" : p.muted }),
      ]),
      T("Gross margin 78% · CAC payback 7 months", 140, 900, 1200, { font: f.body, size: 26, weight: 600, color: p.ink }),
    ], "Model"),
    page(p.bg, [
      ...slideHead(W, "The ask", "Raising ₹12 Cr to own vernacular support", p, f, 6, k.brand),
      chart("donut", 140, 320, 700, 600, { labelHeader: "Use", series: series(["Share", p.accent]), rows: [{ label: "Engineering", values: [45], color: "#7c5cff" }, { label: "Go-to-market", values: [30], color: "#22d3ee" }, { label: "Languages & data", values: [15], color: "#f472b6" }, { label: "Runway buffer", values: [10], color: "#a5adcb" }] }, { textColor: p.ink, legend: true, legendPos: "right", dataLabels: true, dataLabelMode: "percent", centerLabel: "₹12 Cr", fontSize: 20 }),
      ...card(960, 340, 820, 240, p, f, "18-month milestones", "500 paying brands · ₹6 Cr ARR · 20 languages · SOC 2 Type II", { fill: p.surface }),
      T("Arjun Bhat, CEO · arjun@kestrel.ai · +91 98450 12345", 960, 640, 820, { font: f.body, size: 26, color: p.muted }),
    ], "Ask"),
  ], p.accent, "push");
}

// ---------------------------------------------------------------- 2. Creative Agency Credentials (5)

function agencyCredentials(): Page[] {
  const k: Kit = { p: P.ivoryEditorial, f: F.editorial, brand: "Studio Parallel · Credentials 2027" };
  const { p, f } = k;
  const warm: SlotArt = { kind: "silk", colors: ["#e8d5bf", "#b0532f", "#2f4a3a"] };
  return deck([
    page(p.bg, [
      T("STUDIO\nPARALLEL", 120, 120, 1200, { font: F.grotesk.head, size: 190, weight: 400, lh: 0.9, color: p.ink }),
      grid([cell(0, 0, 0.5, 1), cell(0.5, 0, 0.5, 0.5), cell(0.5, 0.5, 0.25, 0.5), cell(0.75, 0.5, 0.25, 0.5)], 1060, 120, 740, 840, [warm, { kind: "arches", colors: ["#f3e3cf", "#2f4a3a", "#b0532f"] }, { kind: "marble", colors: ["#efe6da", "#d9cfc0", "#6f675c"] }, { kind: "sunset", colors: ["#f6c9a6", "#b0532f", "#2f4a3a"] }], { gap: 14 }),
      T("Brand, film and digital for\nbrands that want to be remembered.", 120, 620, 860, { font: f.head, size: 48, italic: true, lh: 1.25, color: p.ink }),
      HL(120, 820, 120, p.accent, 4),
      T("Mumbai · Bengaluru · Lisbon", 120, 860, 800, { font: f.body, size: 24, weight: 600, ls: 4, upper: true, color: p.muted }),
    ], "Cover"),
    page(p.bg, [
      ...slideHead(W, "Who we are", "A studio of 42 makers, since 2014", p, f, 2, k.brand),
      ...stat(120, 380, 400, "180+", "brands launched or reimagined", p, f, { size: 110 }),
      ...stat(560, 380, 400, "27", "Cannes, D&AD and Kyoorius awards", p, f, { size: 110, color: p.accent2 }),
      ...stat(1000, 380, 400, "9 yrs", "average client relationship", p, f, { size: 110 }),
      frame("circle", 1480, 330, 340, 340, warm),
      T("“They think like strategists\nand finish like craftspeople.”", 120, 720, 1300, { font: f.head, size: 44, italic: true, lh: 1.3, color: p.ink }),
      T("— Head of Marketing, Tanaka Teas", 120, 860, 900, { font: f.body, size: 22, color: p.muted }),
    ], "About"),
    page(p.bg, [
      ...slideHead(W, "Capabilities", "What we do", p, f, 3, k.brand),
      ...[["01", "Brand strategy", "Positioning, naming, architecture and voice."], ["02", "Identity systems", "Logos, type, colour and motion guidelines."], ["03", "Film & content", "Campaign films, social series and photography."], ["04", "Digital products", "Websites, apps and design systems that scale."]].flatMap(([n, h, b], i) => card(120 + (i % 2) * 850, 320 + Math.floor(i / 2) * 320, 810, 280, p, f, h, b, { num: n, fill: p.surface, border: p.line })),
    ], "Capabilities"),
    page(p.bg, [
      ...slideHead(W, "Selected work", "Case study · Tanaka Teas", p, f, 4, k.brand),
      grid([cell(0, 0, 0.62, 1), cell(0.62, 0, 0.38, 0.5), cell(0.62, 0.5, 0.38, 0.5)], 120, 320, 1100, 620, [{ kind: "petals", colors: ["#d7e3cf", "#2f4a3a", "#b0532f"] }, { kind: "waves", colors: ["#e8d5bf", "#b0532f", "#2f4a3a"] }, { kind: "bokeh", colors: ["#2f4a3a", "#6f8f72", "#e8d5bf"] }], { gap: 12 }),
      T("The brief", 1290, 330, 520, { font: f.body, size: 22, weight: 700, ls: 4, upper: true, color: p.accent }),
      T("Take a 90-year-old Darjeeling estate to a new generation of tea drinkers.", 1290, 370, 520, { font: f.head, size: 34, lh: 1.3, color: p.ink }),
      ...stat(1290, 640, 260, "3.4×", "online sales", p, f, { size: 70 }),
      ...stat(1560, 640, 260, "+61%", "brand recall", p, f, { size: 70, color: p.accent2 }),
    ], "Work"),
    closing(k, "Let’s make\nsomething lasting.", "hello@studioparallel.in · +91 22 4000 1234\nstudioparallel.in", 5),
  ], p.accent);
}

// ---------------------------------------------------------------- 3. Client Proposal & Cost Sheet (5, live ₹ + 18% GST)

function clientProposal(): Page[] {
  const k: Kit = { p: P.oceanCorporate, f: F.saas, brand: "Brightwave Events · Proposal #BW-2027-118" };
  const { p, f } = k;
  return deck([
    coverSplit(k, "Proposal for Vertex Systems", "Annual Leadership\nOffsite 2027", "Three days in Coorg for 180 leaders: venue, travel, programme and production, priced in one place.", { kind: "sunset", colors: ["#cfe3f5", "#0e5aa7", "#0b2440"] }),
    page(p.bg, [
      ...slideHead(W, "Understanding", "What success looks like", p, f, 2, k.brand),
      ...card(120, 330, 530, 560, p, f, "Reconnect", "Senior leaders meet in person for the first time since the reorganisation.", { num: "01", fill: p.surface, border: p.line }),
      ...card(695, 330, 530, 560, p, f, "Align on 2028", "Facilitated strategy sessions end with a signed-off plan on one page.", { num: "02", fill: p.surface, border: p.line }),
      ...card(1270, 330, 530, 560, p, f, "Zero friction", "Flights, transfers and rooms handled; every guest gets one WhatsApp contact.", { num: "03", fill: p.surface, border: p.line }),
    ], "Understanding"),
    page(p.bg, [
      ...slideHead(W, "Scope", "Programme & deliverables", p, f, 3, k.brand),
      table({ id: "proposal-scope", label: "Scope of work", group: "schedules", keywords: "", accent: "#0e5aa7", zebra: true, widths: [0.7, 2, 1.4], rows: [["Day", "Programme", "We deliver"], ["Day 1", "Arrivals, welcome lunch, CEO address, bonfire dinner", "Charters, transfers, AV, décor"], ["Day 2", "Strategy labs ×4, coffee-estate walk, awards night", "Facilitators, breakout kits, show"], ["Day 3", "Plan sign-off, wellness morning, departures", "Printed plan, gifting, logistics"]] }, 120, 320, 1680, 460),
      pill(120, 840, 440, 68, p.accent, "Venue: Misty Hills Resort, Coorg", { size: 24, font: f.body }),
      pill(590, 840, 360, 68, p.surface, "Dates: 4–6 Aug 2027", { size: 24, font: f.body, color: p.ink, stroke: p.line }),
    ], "Scope"),
    page(p.bg, [
      ...slideHead(W, "Investment", "Live cost sheet (₹, GST 18%)", p, f, 4, k.brand),
      sheet({ id: "proposal-cost", label: "Cost sheet", keywords: "", theme: "indigo", rows: [["Item", "Qty", "Rate", "Amount"], ["Venue & stay (3 nights)", "180", "18500", "=B2*C2"], ["Flights & transfers", "180", "9200", "=B3*C3"], ["Production & AV", "1", "850000", "=B4*C4"], ["Facilitation & content", "1", "420000", "=B5*C5"], ["Subtotal", "", "", "=SUM(D2:D5)"], ["GST 18%", "", "", "=ROUND(D6*0.18,2)"], ["Total", "", "", "=D6+D7"]], formats: [null, "integer", "currency_inr", "currency_inr"], widths: [2, 0.6, 1, 1.2], total: true, summary: 2 }, 120, 310, 1160, 640),
      ...card(1340, 330, 460, 280, p, f, "Payment terms", "40% to confirm, 40% thirty days out, 20% on completion.", { fill: p.surface, border: p.line }),
      ...card(1340, 640, 460, 280, p, f, "Valid until", "31 March 2027. Rates held for 180 rooms.", { fill: p.surface, border: p.line }),
    ], "Cost sheet"),
    closing(k, "Ready when\nyou are.", "Priya Natarajan · Account Director\npriya@brightwave.in · +91 80 4567 8901", 5),
  ], p.accent, "slide");
}

// ---------------------------------------------------------------- 4. Product Launch Keynote (5)

function productLaunch(): Page[] {
  const k: Kit = { p: P.indigoTech, f: F.saas, brand: "Orbit Labs · Launch keynote" };
  const { p, f } = k;
  return deck([
    page(p.bg, [
      G(0, 0, W, H, ["#0f1030", "#2b1760", "#0f1030"], 160),
      O(1160, 120, 820, p.accent, { opacity: 0.18 }),
      O(1320, 280, 500, p.accent2, { opacity: 0.18 }),
      frame("phone", 1340, 160, 380, 780, { kind: "waves", colors: ["#1b1d4a", "#6366f1", "#f472b6"] }),
      T("INTRODUCING", 140, 300, 900, { font: f.body, size: 28, weight: 700, ls: 12, color: p.accent2 }),
      T("Orbit One", 140, 360, 1100, { font: f.head, size: 180, weight: 800, lh: 1, color: p.ink }),
      T("The smart ring that understands your sleep.", 140, 580, 1000, { font: f.body, size: 40, color: p.muted }),
      pill(140, 700, 300, 72, p.accent, "From ₹19,999", { size: 28, font: f.body }),
    ], "Hero"),
    page(p.bg, [
      ...slideHead(W, "Why now", "Sleep is the new fitness", p, f, 2, k.brand),
      ...stat(140, 380, 500, "1 in 3", "Indian adults sleep\nless than 6 hours", p, f, { size: 130 }),
      ...stat(720, 380, 500, "₹3,400 Cr", "wearables market\nin 2026", p, f, { size: 130, color: p.accent2 }),
      ...stat(1300, 380, 500, "4.6★", "beta rating from\n2,100 testers", p, f, { size: 130 }),
    ], "Why now"),
    page(p.bg, [
      ...slideHead(W, "Features", "Small ring. Big insight.", p, f, 3, k.brand),
      ...([["Sleep stages", "Deep, REM and light sleep, scored every morning.", t3d("brain")], ["Readiness", "Heart-rate variability tells you when to push.", t3d("bolt")], ["7-day battery", "Titanium, waterproof to 100 m, 4 g.", t3d("battery")], ["Private", "On-device AI; your data never leaves India.", b3d("lock")]] as const).flatMap(([h, b, item], i) => [
        ...card(120 + i * 430, 330, 400, 560, p, f, h, b, { fill: p.surface, headSize: 34 }),
        ...obj3d(item, 180 + i * 430, 660, 180),
      ]),
    ], "Features"),
    page(p.bg, [
      ...slideHead(W, "Performance", "Accuracy vs. lab polysomnography", p, f, 4, k.brand),
      chart("bar", 120, 320, 1100, 620, { labelHeader: "Metric", series: series(["Orbit One", p.accent], ["Leading wristband", "#a7abd6"]), rows: rows(["Deep sleep", 92, 71], ["REM", 89, 66], ["Wake events", 94, 74], ["Heart rate", 98, 93]) }, { textColor: p.muted, legend: true, legendPos: "top", rounded: 40, numberFormat: "percent", fontSize: 20 }),
      ...card(1290, 340, 510, 560, p, f, "Validated", "Independent university sleep-lab study, 2026. 312 nights, 104 participants.", { fill: p.surface }),
    ], "Performance"),
    page(p.bg, [
      G(0, 0, W, H, ["#2b1760", "#6366f1"], 135),
      TC("Available 15 August", W, 340, { font: f.head, size: 120, weight: 800, color: "#ffffff" }),
      TC("Pre-order today at orbitlabs.in · EMI from ₹1,667 / month", W, 520, { font: f.body, size: 36, color: "#e0e7ff" }),
      pill(710, 640, 500, 88, "#ffffff", "Reserve yours", { color: "#2b1760", size: 34, font: f.body }),
    ], "Availability"),
  ], p.accent, "zoom");
}

// ---------------------------------------------------------------- 5. Marketing Campaign Strategy (5)

function campaignStrategy(): Page[] {
  const k: Kit = { p: P.coralRetail, f: F.grotesk, brand: "Monsoon ’27 · Campaign strategy" };
  const { p, f } = k;
  return deck([
    page(p.bg, [
      R(0, 0, W, H, p.bg),
      R(0, 640, W, 440, p.accent),
      T("MONSOON\nMOOD", 120, 160, 1200, { font: f.head, size: 170, lh: 0.95, color: p.ink }),
      T("Campaign strategy · Hearth & Home · June–Sept 2027", 120, 700, 1200, { font: f.body, size: 34, weight: 600, color: "#ffffff" }),
      frame("circle", 1300, 200, 520, 520, { kind: "waves", colors: ["#ffd9cc", "#ff5a36", "#ffb000"] }),
      orn("burst", 1660, 160, 180, p.accent2),
    ], "Cover"),
    page(p.bg, [
      ...slideHead(W, "Audience", "Who we are talking to", p, f, 2, k.brand),
      ...[["Nesters", "28–36, first home, Tier-1 cities", "52%"], ["Upgraders", "35–45, renovating, value design", "31%"], ["Gifters", "Festive & wedding shoppers", "17%"]].flatMap(([h, b, s], i) => [
        R(120 + i * 570, 330, 530, 560, i === 0 ? p.accent : p.surface, { cornerRadius: 28 }),
        T(s, 170 + i * 570, 380, 430, { font: f.head, size: 110, color: i === 0 ? "#ffffff" : p.accent }),
        T(h, 170 + i * 570, 540, 430, { font: f.head, size: 44, color: i === 0 ? "#ffffff" : p.ink }),
        T(b, 170 + i * 570, 610, 430, { font: f.body, size: 26, lh: 1.45, color: i === 0 ? "#fff1ec" : p.muted }),
      ]),
    ], "Audience"),
    page(p.bg, [
      ...slideHead(W, "Channels", "Where the budget goes", p, f, 3, k.brand),
      chart("bar-horizontal", 120, 320, 1000, 600, { labelHeader: "Channel", series: series(["Budget (₹ lakh)", p.accent]), rows: rows(["Instagram Reels", 42], ["YouTube pre-roll", 28], ["Influencers", 24], ["Search", 18], ["OOH metro", 12]) }, { textColor: p.ink, dataLabels: true, rounded: 60, fontSize: 22, gridlines: false }),
      chart("stat-row", 1180, 360, 620, 240, { labelHeader: "KPI", series: series(["Target", p.accent]), rows: [{ label: "Reach (M)", values: [38], color: "#ff5a36" }, { label: "CTR %", values: [2.4], color: "#ffb000" }, { label: "ROAS", values: [4.1], color: "#2a1612" }] }, { textColor: p.ink, fontSize: 22 }),
      T("Total budget ₹1.24 Cr", 1180, 700, 620, { font: f.head, size: 48, color: p.ink }),
    ], "Channels"),
    page(p.bg, [
      ...slideHead(W, "Calendar", "Three waves, one story", p, f, 4, k.brand),
      chart("timeline", 120, 330, 1680, 330, { labelHeader: "Wave", series: series(["Wave", p.accent]), rows: rows(["Jun · Tease", 1], ["Jul · Launch film", 2], ["Aug · Creator collabs", 3], ["Sep · Festive push", 4]) }, { textColor: p.ink, fontSize: 24 }),
      ...card(120, 720, 820, 220, p, f, "Hero film", "“Rain Checks” — a 60 s film. Launches 1 July.", { fill: p.surface }),
      ...card(980, 720, 820, 220, p, f, "Always-on", "Daily Reels, UGC contests and a shared monsoon playlist.", { fill: p.surface }),
    ], "Calendar"),
    closing(k, "Let’s make it\npour.", "Campaign lead: Tara Fernandes · tara@hearthandhome.in", 5, ["#fff1ec", "#ffd9cc"]),
  ], p.accent, "slide");
}

// ---------------------------------------------------------------- 6. Annual Impact Report (5)

function impactReport(): Page[] {
  const k: Kit = { p: P.forest, f: F.serifSans, brand: "Green Roots Foundation · Impact report 2026" };
  const { p, f } = k;
  return deck([
    coverSplit(k, "Annual impact report", "A greener\n2026", "1.2 million trees, 340 villages and the people who planted them.", { kind: "petals", colors: ["#2c4a3a", "#9ccf7e", "#e8c468"] }, [orn("leaf", 960, 220, 60, p.accent)]),
    page(p.bg, [
      ...slideHead(W, "At a glance", "The year in numbers", p, f, 2, k.brand),
      chart("stat-row", 120, 330, 1680, 300, { labelHeader: "Metric", series: series(["2026", p.accent]), rows: [{ label: "Trees planted (lakh)", values: [12], color: "#9ccf7e" }, { label: "Villages", values: [340], color: "#e8c468" }, { label: "Farmers trained", values: [8600], color: "#9ccf7e" }, { label: "Water bodies revived", values: [74], color: "#e8c468" }] }, { textColor: p.ink, fontSize: 26 }),
      T("Every number on this page is verified by an independent auditor.", 120, 720, 1400, { font: f.body, size: 26, color: p.muted }),
    ], "Numbers"),
    page(p.bg, [
      ...slideHead(W, "Growth", "Trees planted per year", p, f, 3, k.brand),
      chart("bar", 120, 320, 1100, 620, { labelHeader: "Year", series: series(["Trees (lakh)", p.accent]), rows: rows(["2022", 2.1], ["2023", 4.6], ["2024", 7.2], ["2025", 9.8], ["2026", 12]) }, { textColor: p.muted, dataLabels: true, rounded: 50, fontSize: 22, gridlines: false }),
      ...card(1290, 340, 510, 560, p, f, "Survival rate 87%", "Saplings are geotagged and checked at 6, 12 and 24 months by community stewards.", { fill: p.surface }),
    ], "Growth"),
    page(p.bg, [
      ...slideHead(W, "Stories", "Meet the stewards", p, f, 4, k.brand),
      ...[["Lakshmi, Kolar", "Turned 2 acres of dry land into a mango orchard."], ["Ravi, Wardha", "Leads a 40-farmer water collective."], ["Meena, Dungarpur", "Runs our first all-women nursery."]].flatMap(([h, b], i) => [
        frame("arch", 120 + i * 570, 320, 520, 380, { kind: "sunset", colors: ["#2c4a3a", "#9ccf7e", "#e8c468"], seed: 5 + i }),
        T(h, 120 + i * 570, 730, 520, { font: f.head, size: 36, weight: 600, color: p.ink }),
        T(b, 120 + i * 570, 790, 520, { font: f.body, size: 24, lh: 1.45, color: p.muted }),
      ]),
    ], "Stories"),
    page(p.bg, [
      ...slideHead(W, "Finances", "Where every rupee went", p, f, 5, k.brand),
      chart("donut", 120, 320, 760, 620, { labelHeader: "Use", series: series(["Share", p.accent]), rows: [{ label: "Programmes", values: [82], color: "#9ccf7e" }, { label: "Monitoring", values: [9], color: "#e8c468" }, { label: "Fundraising", values: [5], color: "#a9bba9" }, { label: "Admin", values: [4], color: "#2c4a3a" }] }, { textColor: p.ink, legend: true, legendPos: "right", dataLabels: true, dataLabelMode: "percent", centerLabel: "₹18.4 Cr", fontSize: 22 }),
      ...card(960, 340, 840, 260, p, f, "82 paise of every rupee", "goes straight to programmes on the ground. FCRA and 80G registered.", { fill: p.surface }),
      T("Thank you to our 4,200 donors and 31 CSR partners.", 960, 660, 840, { font: f.head, size: 34, italic: true, color: p.ink }),
    ], "Finances"),
  ], p.accent);
}

// ---------------------------------------------------------------- 7. Event Sponsorship Deck (5)

function sponsorshipDeck(): Page[] {
  const k: Kit = { p: P.sunsetRetail, f: F.poster, brand: "Harbour Arts Weekender · Partnerships" };
  const { p, f } = k;
  const tiers = [["Title", "₹50 L", "Naming rights · main stage · 40 passes"], ["Gold", "₹20 L", "Stage branding · 20 passes · lounge"], ["Silver", "₹8 L", "Zone branding · 10 passes"], ["Community", "₹2 L", "Logo wall · 4 passes"]];
  return deck([
    coverCentered(k, "Sponsorship opportunities", "ARTS\nWEEKENDER ’27", "Mumbai · 6–14 February · 1.5 lakh visitors", ["#2c1642", "#ff7a59", "#ffd166"], [orn("rays", 460, -200, 1000, "#ffffff", { opacity: 0.1 })]),
    page(p.bg, [
      ...slideHead(W, "Audience", "Who comes to the Weekender", p, f, 2, k.brand),
      chart("bar-100", 120, 330, 900, 560, { labelHeader: "Segment", series: series(["18–24", "#ff7a59"], ["25–34", "#ffd166"], ["35+", "#d8b9d0"]), rows: rows(["Visitors", 34, 41, 25], ["Social reach", 46, 38, 16]) }, { textColor: p.ink, legend: true, legendPos: "bottom", fontSize: 22 }),
      ...stat(1100, 360, 700, "1.5 L", "visitors over 9 days", p, f, { size: 120 }),
      ...stat(1100, 620, 700, "62 M", "social impressions in 2026", p, f, { size: 120, color: p.accent2 }),
    ], "Audience"),
    page(p.bg, [
      ...slideHead(W, "Packages", "Partnership tiers", p, f, 3, k.brand),
      ...tiers.flatMap(([t, price, d], i) => [
        R(120 + i * 430, 330, 400, 560, i === 0 ? p.accent : p.surface, { cornerRadius: 20 }),
        T(t.toUpperCase(), 160 + i * 430, 380, 320, { font: f.head, size: 56, color: i === 0 ? "#1f0f2e" : p.accent2 }),
        T(price, 160 + i * 430, 460, 320, { font: f.head, size: 96, color: i === 0 ? "#1f0f2e" : p.ink }),
        T(d, 160 + i * 430, 600, 320, { font: f.body, size: 24, lh: 1.5, color: i === 0 ? "#2c1642" : p.muted }),
      ]),
    ], "Packages"),
    page(p.bg, [
      ...slideHead(W, "Activations", "Ideas we can build with you", p, f, 4, k.brand),
      grid([cell(0, 0, 0.5, 1), cell(0.5, 0, 0.5, 0.5), cell(0.5, 0.5, 0.5, 0.5)], 120, 320, 900, 620, [{ kind: "confetti", colors: ["#2c1642", "#ff7a59", "#ffd166"] }, { kind: "rays", colors: ["#45285e", "#ff7a59", "#ffd166"] }, { kind: "bokeh", colors: ["#2c1642", "#d8b9d0", "#ff7a59"] }], { gap: 12, radius: 16 }),
      bullets(["Branded art installation on the heritage walk", "Late-night gallery walk presented by you", "Creator residency with 5 Instagram artists", "Sampling lounge with live portrait artists"], 1100, 340, 700, p, f, 30),
    ], "Activations"),
    closing(k, "Let’s create\ntogether.", "partners@harbourarts.in · +91 22 2284 0000", 5, ["#2c1642", "#45285e"]),
  ], p.accent, "push");
}

// ---------------------------------------------------------------- 8. Workshop & Training Deck (4)

function workshopDeck(): Page[] {
  const k: Kit = { p: P.marigold, f: F.playful, brand: "Design Thinking Bootcamp · Module 2" };
  const { p, f } = k;
  return deck([
    page(p.bg, [
      R(0, 0, W, H, p.bg),
      O(1300, -200, 900, p.accent, { opacity: 0.9 }),
      O(1500, 600, 500, p.accent2, { opacity: 0.85 }),
      ...obj3d(b3d("lightbulb"), 1420, 220, 380),
      T("WORKSHOP · MODULE 2", 140, 280, 900, { font: f.body, size: 26, weight: 700, ls: 8, color: p.accent2 }),
      T("From insight\nto idea", 140, 340, 1100, { font: f.head, size: 140, lh: 1, color: p.ink }),
      T("A 3-hour hands-on session · Facilitator: Kavya Iyer", 140, 680, 1000, { font: f.body, size: 32, color: p.muted }),
    ], "Title"),
    page(p.bg, [
      ...slideHead(W, "Agenda", "Today’s plan", p, f, 2, k.brand),
      table({ id: "workshop-agenda", label: "Agenda", group: "schedules", keywords: "", accent: "#d9480f", zebra: true, widths: [0.8, 2.2, 0.8], align: ["left", "left", "center"], rows: [["Time", "Activity", "Format"], ["10:00", "Warm-up: the worst idea challenge", "Pairs"], ["10:20", "How-might-we questions", "Teams"], ["11:00", "Crazy 8s sketching", "Solo"], ["11:40", "Dot voting and storyboards", "Teams"], ["12:30", "Share-out and reflections", "Room"]] }, 120, 320, 1200, 600),
      ...obj3d(b3d("clock"), 1460, 380, 320),
    ], "Agenda"),
    page(p.bg, [
      ...slideHead(W, "Exercise", "Crazy 8s", p, f, 3, k.brand),
      ...Array.from({ length: 8 }, (_, i) => [R(120 + (i % 4) * 300, 330 + Math.floor(i / 4) * 300, 270, 270, p.surface, { cornerRadius: 16, stroke: p.line, strokeWidth: 2 }), T(String(i + 1), 140 + (i % 4) * 300, 345 + Math.floor(i / 4) * 300, 60, { font: f.head, size: 40, color: p.accent })]).flat(),
      ...card(1360, 330, 440, 570, p, f, "8 ideas, 8 minutes", "Fold an A4 sheet into eight. Sketch one idea per panel. No words, no judging. Speed beats polish.", { fill: p.accent, ink: "#ffffff", muted: "#fff6e5" }),
    ], "Exercise"),
    page(p.bg, [
      ...slideHead(W, "Takeaways", "What to try on Monday", p, f, 4, k.brand),
      ...["Start every brief with five how-might-we questions.", "Sketch before you slide: ugly ideas are cheap.", "Test with three real users before you build."].flatMap((t, i) => [
        O(140, 340 + i * 180, 100, i === 1 ? p.accent2 : p.accent),
        T(String(i + 1), 140, 362 + i * 180, 100, { font: f.head, size: 48, color: "#ffffff", align: "center" }),
        T(t, 280, 360 + i * 180, 1400, { font: f.head, size: 48, color: p.ink }),
      ]),
    ], "Takeaways"),
  ], p.accent, "slide");
}

// ---------------------------------------------------------------- 9. Brand Guidelines Deck (5)

function brandGuidelines(): Page[] {
  const k: Kit = { p: P.monoInk, f: F.grotesk, brand: "Halcyon · Brand guidelines v2.0" };
  const { p, f } = k;
  const sw = ["#09090b", "#ef4444", "#f4f4f5", "#a1a1aa", "#fde68a"];
  return deck([
    page(p.bg, [
      R(0, 0, 960, H, "#09090b"),
      T("halcyon", 120, 420, 760, { font: f.head, size: 150, color: "#ffffff" }),
      O(780, 440, 60, p.accent2),
      T("Brand guidelines · Version 2.0 · 2027", 1080, 460, 760, { font: f.body, size: 32, color: p.ink }),
      T("For partners, agencies and the Halcyon team.", 1080, 520, 760, { font: f.body, size: 26, color: p.muted }),
    ], "Cover"),
    page(p.bg, [
      ...slideHead(W, "01 · Logo", "Our mark", p, f, 2, k.brand),
      R(120, 320, 820, 560, "#09090b", { cornerRadius: 12 }),
      T("halcyon", 220, 540, 620, { font: f.head, size: 110, color: "#ffffff", align: "center" }),
      R(980, 320, 820, 560, p.surface, { cornerRadius: 12 }),
      T("halcyon", 1080, 540, 620, { font: f.head, size: 110, color: "#09090b", align: "center" }),
      T("Clear space = the height of the dot on all sides. Minimum width 96 px.", 120, 910, 1400, { font: f.body, size: 24, color: p.muted }),
    ], "Logo"),
    page(p.bg, [
      ...slideHead(W, "02 · Colour", "Palette", p, f, 3, k.brand),
      ...sw.flatMap((c, i) => [R(120 + i * 340, 330, 310, 420, c, { cornerRadius: 12, stroke: p.line, strokeWidth: c === "#f4f4f5" ? 2 : 0 }), T(["Ink", "Signal", "Mist", "Stone", "Butter"][i], 120 + i * 340, 780, 310, { font: f.head, size: 30, color: p.ink }), T(c.toUpperCase(), 120 + i * 340, 830, 310, { font: F.tech.body, size: 22, color: p.muted })]),
    ], "Colour"),
    page(p.bg, [
      ...slideHead(W, "03 · Typography", "Type system", p, f, 4, k.brand),
      T("Aa", 120, 320, 500, { font: f.head, size: 320, color: p.ink, lh: 1 }),
      T("Archivo Black — Headlines", 700, 360, 1100, { font: f.head, size: 56, color: p.ink }),
      T("Archivo — Body copy, captions and UI", 700, 460, 1100, { font: f.body, size: 40, color: p.ink }),
      T("H1 96 / H2 64 / Body 20 / Caption 14 · line height 1.4", 700, 560, 1100, { font: F.tech.body, size: 26, color: p.muted }),
      HL(700, 660, 1100, p.line),
      T("Never stretch, outline or add shadows to type.", 700, 700, 1100, { font: f.body, size: 28, color: p.accent2 }),
    ], "Type"),
    page(p.bg, [
      ...slideHead(W, "04 · Voice", "How we sound", p, f, 5, k.brand),
      ...[["Calm", "We explain, we don’t shout."], ["Precise", "Numbers over adjectives."], ["Kind", "Every message respects the reader’s time."]].flatMap(([h, b], i) => card(120 + i * 570, 340, 530, 420, p, f, h, b, { fill: p.surface, headSize: 56, bodySize: 28 })),
      T("Say “Your refund is on its way” — not “We are pleased to inform you…”", 120, 820, 1680, { font: f.body, size: 28, italic: true, color: p.ink }),
    ], "Voice"),
  ], p.accent2, "dissolve");
}

// ---------------------------------------------------------------- 10. Portfolio Showcase (4)

function portfolio(): Page[] {
  const k: Kit = { p: P.blush, f: F.fashion, brand: "Aanya Desai · Photography portfolio" };
  const { p, f } = k;
  const art = (seed: number): SlotArt => ({ kind: seed % 2 ? "petals" : "silk", colors: ["#f3dcd5", "#c8737f", "#a3916a"], seed });
  return deck([
    page(p.bg, [
      grid([cell(0, 0, 0.34, 1), cell(0.34, 0, 0.33, 0.55), cell(0.67, 0, 0.33, 0.55), cell(0.34, 0.55, 0.66, 0.45)], 900, 80, 940, 920, [art(1), art(2), art(3), art(4)], { gap: 10 }),
      T("Aanya\nDesai", 120, 300, 760, { font: f.head, size: 170, lh: 0.95, color: p.ink }),
      T("Wedding & editorial photographer · Jaipur", 120, 680, 760, { font: f.body, size: 28, weight: 600, ls: 3, color: p.muted }),
      HL(120, 760, 160, p.accent, 3),
    ], "Cover"),
    page(p.bg, [
      ...slideHead(W, "Weddings", "Quiet moments, honestly kept", p, f, 2, k.brand),
      grid([cell(0, 0, 0.5, 1), cell(0.5, 0, 0.25, 0.5), cell(0.75, 0, 0.25, 0.5), cell(0.5, 0.5, 0.5, 0.5)], 120, 300, 1680, 660, [art(5), art(6), art(7), art(8)], { gap: 12 }),
    ], "Weddings"),
    page(p.bg, [
      ...slideHead(W, "Editorial", "For leading fashion titles", p, f, 3, k.brand),
      frame("rounded", 120, 300, 520, 660, art(9)),
      frame("rounded", 680, 300, 520, 660, art(10)),
      frame("rounded", 1240, 300, 560, 660, art(11)),
    ], "Editorial"),
    page(p.bg, [
      frame("arch", 1180, 140, 600, 800, art(12)),
      T("Let’s tell\nyour story.", 120, 300, 1000, { font: f.head, size: 140, lh: 1, color: p.ink }),
      T("hello@aanyadesai.com · @aanya.frames · +91 98290 55667", 120, 660, 1000, { font: f.body, size: 28, color: p.muted }),
      pill(120, 760, 400, 76, p.accent, "Booking 2027–28", { size: 28, font: f.body }),
    ], "Contact"),
  ], p.accent);
}

// ---------------------------------------------------------------- 11. Sales Playbook (4)

function salesPlaybook(): Page[] {
  const k: Kit = { p: P.peacock, f: F.saas, brand: "Ledgerly · Sales playbook FY27" };
  const { p, f } = k;
  return deck([
    coverSplit(k, "Sales playbook · FY27", "Win more\nmid-market\ndeals", "Our ideal customer, the 5-step motion and the answers to every objection.", { kind: "grid", colors: ["#0a4654", "#14b8a6", "#e9b949"] }, [png3d("target", 1290, 340, 420)]),
    page(p.bg, [
      ...slideHead(W, "Ideal customer", "Who we sell to", p, f, 2, k.brand),
      table({ id: "playbook-icp", label: "ICP", group: "corporate", keywords: "", accent: "#14b8a6", zebra: false, widths: [1, 2], rows: [["Attribute", "Profile"], ["Company size", "200–2,000 employees"], ["Industry", "Manufacturing, retail, logistics"], ["Buyer", "CFO / Head of HR"], ["Trigger", "New state expansion or audit finding"], ["Deal size", "₹8–25 lakh ARR"]] }, 120, 320, 1100, 600),
      ...stat(1320, 360, 480, "34%", "win rate when the CFO joins the demo", p, f, { size: 110 }),
      ...stat(1320, 640, 480, "41 days", "median sales cycle", p, f, { size: 110, color: p.accent2 }),
    ], "ICP"),
    page(p.bg, [
      ...slideHead(W, "Sales motion", "Five steps to signature", p, f, 3, k.brand),
      chart("funnel", 120, 320, 900, 620, { labelHeader: "Stage", series: series(["Deals", p.accent]), rows: rows(["Discovery", 420], ["Demo", 260], ["Pilot", 140], ["Proposal", 96], ["Closed won", 58]) }, { textColor: p.ink, dataLabels: true, fontSize: 22 }),
      bullets(["Discovery: map payroll pain in 30 min", "Demo: show their own payslip, live", "Pilot: one state, one month, free", "Proposal: ROI sheet signed by finance", "Close: legal pack ready on day one"], 1080, 340, 720, p, f, 28),
    ], "Motion"),
    page(p.bg, [
      ...slideHead(W, "Objections", "What we hear, what we say", p, f, 4, k.brand),
      ...[["“We already have accounting software.”", "Ledgerly syncs with it both ways; keep your books, lose the spreadsheets."], ["“Switching is risky.”", "We run parallel payroll for a month at no cost."], ["“Too expensive.”", "Customers save 26 HR hours a month: ₹2.1 lakh a year."]].flatMap(([q, a], i) => card(120 + i * 570, 330, 530, 560, p, f, q, a, { fill: p.surface, headSize: 36, bodySize: 24 })),
    ], "Objections"),
  ], p.accent, "slide");
}

export const BUILDERS: Record<string, () => Page[]> = {
  "startup-investor-pitch": investorPitch,
  "agency-credentials": agencyCredentials,
  "client-proposal-cost-sheet": clientProposal,
  "product-launch-keynote": productLaunch,
  "marketing-campaign-strategy": campaignStrategy,
  "annual-impact-report": impactReport,
  "event-sponsorship-deck": sponsorshipDeck,
  "workshop-training-deck": workshopDeck,
  "brand-guidelines-deck": brandGuidelines,
  "portfolio-showcase": portfolio,
  "sales-playbook": salesPlaybook,
};

