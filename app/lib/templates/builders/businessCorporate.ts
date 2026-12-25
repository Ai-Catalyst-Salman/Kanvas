import type { Page } from "../../schema";
import { P, F, T, TC, R, O, G, HL, box, pill, page, frame, orn, png3d, sheet, table, bullets, stat, card } from "../primitives";

/** Batch 15 · Business (12 studio templates; the Batch 3 Modern Resume stays in lib/templates.ts). */

const A4W = 1240;
const A4H = 1754;

function businessCard(): Page[] {
  const W = 1050;
  const H = 600;
  const p = P.onyxGold;
  const f = F.luxe;
  const front = page(p.bg, [
    G(0, 0, W, H, ["#1c1a20", "#0b0a0d"], 135),
    orn("mandala", 640, 120, 360, p.accent, { opacity: 0.18 }),
    TC("LUMIÈRE", W, 210, { font: f.head, size: 96, weight: 500, ls: 18, color: p.ink }),
    orn("divider", 375, 340, 300, p.accent),
    TC("EVENTS & EXPERIENCES", W, 380, { font: f.body, size: 20, weight: 600, ls: 10, color: p.accent }),
  ], "Front");
  const back = page("#f5efe4", [
    R(0, 0, W, H, "#f5efe4"),
    R(0, 0, 14, H, p.accent),
    T("Naina Kapoor", 80, 90, 600, { font: f.head, size: 64, weight: 600, color: "#111014" }),
    T("Founder & Creative Director", 80, 180, 600, { font: f.body, size: 22, weight: 600, ls: 3, upper: true, color: "#8c6a3a" }),
    HL(80, 250, 120, p.accent, 3),
    T("+91 98110 42424\nnaina@lumiere-events.in\nlumiere-events.in\nHauz Khas Village, New Delhi 110016", 80, 290, 640, { font: f.body, size: 24, lh: 1.6, color: "#1c1a20" }),
    O(800, 330, 170, "#111014"),
    T("L", 800, 360, 170, { font: f.head, size: 100, weight: 500, color: p.accent, align: "center" }),
  ], "Back");
  return [front, back];
}

function letterhead(): Page[] {
  const p = P.oceanCorporate;
  const f = F.saas;
  return [
    page("#ffffff", [
      R(0, 0, A4W, 14, p.accent),
      O(90, 90, 90, p.accent),
      T("B", 90, 108, 90, { font: f.head, size: 52, weight: 800, color: "#ffffff", align: "center" }),
      T("Brightwave Events Pvt. Ltd.", 200, 98, 700, { font: f.head, size: 34, weight: 800, color: p.ink }),
      T("Corporate events · Offsites · Conferences", 200, 146, 700, { font: f.body, size: 20, color: p.muted }),
      T("CIN U74999KA2015PTC081234\nGSTIN 29AAKCB1234M1Z5", 860, 104, 290, { font: f.body, size: 16, lh: 1.5, color: p.muted, align: "right" }),
      HL(90, 230, 1060, p.line),
      T("24 January 2027", 90, 300, 600, { font: f.body, size: 22, color: p.muted }),
      T("To,\nThe Head of Administration\nVertex Systems Ltd., Bengaluru", 90, 370, 800, { font: f.body, size: 24, lh: 1.5, color: p.ink }),
      T("Subject: Confirmation of venue booking for the Leadership Offsite, 4–6 August 2027", 90, 540, 1060, { font: f.body, size: 24, weight: 700, color: p.ink }),
      T("Dear Ms. Krishnan,\n\nWe are pleased to confirm 92 rooms and the Grand Hall at Misty Hills Resort, Coorg, for the dates above. The detailed programme and cost sheet are attached for your review.\n\nPlease countersign and return a copy of this letter by 15 February 2027 to hold the inventory.\n\nWarm regards,", 90, 620, 1060, { font: f.body, size: 24, lh: 1.65, color: p.ink }),
      T("Priya Natarajan", 90, 1180, 600, { font: F.script.head, size: 64, color: p.accent }),
      T("Account Director", 90, 1270, 600, { font: f.body, size: 20, weight: 600, color: p.muted }),
      G(0, 1580, A4W, 174, ["#f3f7fb", "#dbe5ef"], 0),
      T("No. 18, 2nd Floor, Residency Road, Bengaluru 560025  ·  +91 80 4567 8901  ·  hello@brightwave.in  ·  brightwave.in", 90, 1650, 1060, { font: f.body, size: 18, color: p.muted, align: "center" }),
    ], "Letterhead"),
  ];
}

function executiveResume(): Page[] {
  const p = P.slateSaas;
  const f = F.serifSans;
  const side = 400;
  return [
    page("#ffffff", [
      R(0, 0, side, A4H, "#0f172a"),
      frame("circle", 80, 90, 240, 240, { kind: "silk", colors: ["#334155", "#2563eb", "#14b8a6"] }),
      T("CONTACT", 60, 400, 300, { font: f.body, size: 18, weight: 800, ls: 5, color: p.accent2 }),
      T("+91 98765 43210\nrohan.verma@mail.in\nlinkedin.com/in/rohanverma\nGurugram, India", 60, 440, 300, { font: f.body, size: 18, lh: 1.7, color: "#e2e8f0" }),
      T("SKILLS", 60, 680, 300, { font: f.body, size: 18, weight: 800, ls: 5, color: p.accent2 }),
      ...["P&L ownership", "Go-to-market", "Team building", "Pricing strategy", "Board reporting"].flatMap((s, i) => [T(s, 60, 720 + i * 70, 300, { font: f.body, size: 18, color: "#e2e8f0" }), R(60, 752 + i * 70, 280, 6, "#334155", { cornerRadius: 3 }), R(60, 752 + i * 70, 280 * (0.95 - i * 0.08), 6, p.accent2, { cornerRadius: 3 })]),
      T("EDUCATION", 60, 1110, 300, { font: f.body, size: 18, weight: 800, ls: 5, color: p.accent2 }),
      T("MBA, 2011\nB.Tech, Computer Science · 2008", 60, 1150, 300, { font: f.body, size: 18, lh: 1.7, color: "#e2e8f0" }),
      T("Rohan Verma", 460, 100, 720, { font: f.head, size: 76, weight: 700, color: p.ink }),
      T("Vice President, Sales · B2B SaaS", 460, 200, 720, { font: f.body, size: 26, weight: 600, color: p.accent }),
      T("Revenue leader with 15 years building sales teams from ₹10 Cr to ₹300 Cr ARR across India and South-East Asia.", 460, 260, 720, { font: f.body, size: 22, lh: 1.6, color: p.muted }),
      HL(460, 400, 720, p.line),
      T("EXPERIENCE", 460, 430, 720, { font: f.body, size: 18, weight: 800, ls: 5, color: p.ink }),
      ...[["2021 – now", "VP Sales, Ledgerly", "Grew ARR from ₹48 Cr to ₹210 Cr; built a 90-person team across 6 cities."], ["2016 – 2021", "Director, Enterprise Sales, Northwind Cloud", "Opened the BFSI vertical; 38 enterprise logos, 3 of India’s top-5 banks."], ["2011 – 2016", "Regional Manager, Kestrel Systems", "Turned around the North region: +140% bookings in two years."]].flatMap(([d, r, b], i) => [
        T(d, 460, 480 + i * 230, 720, { font: f.body, size: 18, weight: 700, color: p.accent }),
        T(r, 460, 512 + i * 230, 720, { font: f.head, size: 30, weight: 700, color: p.ink }),
        T(b, 460, 560 + i * 230, 720, { font: f.body, size: 20, lh: 1.6, color: p.muted }),
      ]),
      T("KEY WINS", 460, 1200, 720, { font: f.body, size: 18, weight: 800, ls: 5, color: p.ink }),
      ...stat(460, 1250, 230, "4.4×", "ARR growth", p, f, { size: 64 }),
      ...stat(700, 1250, 230, "118%", "net retention", p, f, { size: 64, color: p.accent2 }),
      ...stat(940, 1250, 240, "90", "people hired", p, f, { size: 64 }),
    ], "Resume"),
  ];
}

function gstInvoice(): Page[] {
  const p = P.oceanCorporate;
  const f = F.saas;
  return [
    page("#ffffff", [
      R(0, 0, A4W, 260, "#0b2440"),
      T("TAX INVOICE", 90, 80, 600, { font: f.head, size: 56, weight: 800, color: "#ffffff" }),
      T("Original for recipient", 90, 160, 600, { font: f.body, size: 20, color: "#cfe3f5" }),
      T("Brightwave Events Pvt. Ltd.\nGSTIN 29AAKCB1234M1Z5", 700, 90, 450, { font: f.body, size: 20, lh: 1.6, color: "#ffffff", align: "right" }),
      T("Invoice no.\nBW/26-27/0418", 90, 310, 340, { font: f.body, size: 20, lh: 1.6, color: p.ink }),
      T("Invoice date\n24 Jan 2027", 450, 310, 340, { font: f.body, size: 20, lh: 1.6, color: p.ink }),
      T("Place of supply\nKarnataka (29)", 810, 310, 340, { font: f.body, size: 20, lh: 1.6, color: p.ink }),
      R(90, 420, 1060, 170, "#f3f7fb", { cornerRadius: 12 }),
      T("BILL TO", 120, 440, 400, { font: f.body, size: 16, weight: 800, ls: 4, color: p.accent }),
      T("Vertex Systems Ltd.\nGSTIN 29AABCV5678K1Z2 · Whitefield, Bengaluru 560066", 120, 470, 1000, { font: f.body, size: 22, lh: 1.6, color: p.ink }),
      sheet({ id: "gst-invoice-live", label: "GST invoice", keywords: "", theme: "slate", rows: [["Description", "SAC", "Qty", "Rate", "Amount"], ["Stage design & fabrication", "998596", "1", "185000", "=C2*D2"], ["Sound, light & LED wall", "998596", "1", "240000", "=C3*D3"], ["Event photography (2 days)", "998386", "2", "45000", "=C4*D4"], ["Hospitality staff", "998599", "24", "3500", "=C5*D5"], ["Taxable value", "", "", "", "=SUM(E2:E5)"], ["CGST 9%", "", "", "", "=ROUND(E6*0.09,2)"], ["SGST 9%", "", "", "", "=ROUND(E6*0.09,2)"], ["Grand total", "", "", "", "=E6+E7+E8"]], formats: [null, null, "integer", "currency_inr", "currency_inr"], widths: [2.2, 0.8, 0.5, 1, 1.2], total: true, summary: 3 }, 90, 640, 1060, 720),
      T("Amount in words: Seven lakh six thousand eight hundred and twenty rupees only", 90, 1400, 1060, { font: f.body, size: 20, italic: true, color: p.muted }),
      T("Bank: Indus National Bank · A/C 50200012345678 · IFSC INNB0001234\nPayment due within 15 days. Late payments attract 18% p.a. interest.", 90, 1460, 700, { font: f.body, size: 18, lh: 1.6, color: p.muted }),
      T("For Brightwave Events Pvt. Ltd.", 820, 1460, 330, { font: f.body, size: 18, color: p.ink, align: "right" }),
      HL(880, 1600, 270, p.ink, 2),
      T("Authorised signatory", 820, 1620, 330, { font: f.body, size: 18, color: p.muted, align: "right" }),
    ], "Invoice"),
  ];
}

function quotation(): Page[] {
  const p = P.terracotta;
  const f = F.serifSans;
  return [
    page(p.surface, [
      R(0, 0, A4W, A4H, p.surface),
      R(0, 0, 30, A4H, p.accent),
      T("Quotation", 110, 110, 700, { font: f.head, size: 96, weight: 600, color: p.ink }),
      T("QT-2027-031 · Valid until 28 February 2027", 110, 240, 800, { font: f.body, size: 22, color: p.muted }),
      T("Brand refresh & website\nfor Tanaka Teas", 110, 330, 1000, { font: f.head, size: 52, weight: 600, lh: 1.15, color: p.accent }),
      T("SCOPE", 110, 520, 500, { font: f.body, size: 18, weight: 800, ls: 5, color: p.ink }),
      bullets(["Brand strategy workshop (2 days, Darjeeling)", "Logo refinement, packaging system for 12 SKUs", "Online store with subscriptions", "Launch photography and 6 social templates"], 110, 560, 1020, p, f, 24),
      table({ id: "quote-lines", label: "Quotation", group: "invoices", keywords: "", accent: "#c0603d", total: true, widths: [2, 0.8, 1], align: ["left", "center", "right"], rows: [["Deliverable", "Weeks", "Fee (₹)"], ["Strategy & naming", "2", "2,40,000"], ["Identity & packaging", "5", "6,80,000"], ["Website & store", "6", "5,60,000"], ["Photography", "1", "1,90,000"], ["Total (excl. GST 18%)", "14", "16,70,000"]] }, 110, 820, 1020, 520),
      T("Terms: 50% advance, 30% at design sign-off, 20% at launch. Two revision rounds per stage.", 110, 1420, 1020, { font: f.body, size: 20, lh: 1.5, color: p.muted }),
      T("Studio Parallel · hello@studioparallel.in · +91 22 4000 1234", 110, 1640, 1020, { font: f.body, size: 18, weight: 600, ls: 2, color: p.muted }),
    ], "Quotation"),
  ];
}

function rateCard(): Page[] {
  const p = P.lavender;
  const f = F.saas;
  return [
    page(p.bg, [
      G(0, 0, A4W, 520, ["#7b5ea7", "#e09fb7"], 135),
      T("2027 RATE CARD", 90, 110, 800, { font: f.body, size: 24, weight: 800, ls: 8, color: "#ffffff" }),
      T("Wedding\nphotography", 90, 160, 900, { font: f.head, size: 110, weight: 800, lh: 1, color: "#ffffff" }),
      ...[["Essential", "₹85,000", "1 day · 1 photographer"], ["Signature", "₹1,85,000", "2 days · film + album"], ["Grand", "₹3,40,000", "3 days · full crew + drone"]].flatMap(([t, price, d], i) => [
        R(90 + i * 360, 440, 340, 330, i === 1 ? p.ink : "#ffffff", { cornerRadius: 24, stroke: p.line, strokeWidth: i === 1 ? 0 : 2 }),
        T(t, 120 + i * 360, 470, 280, { font: f.body, size: 22, weight: 800, ls: 4, upper: true, color: i === 1 ? "#e09fb7" : p.accent }),
        T(price, 120 + i * 360, 520, 280, { font: f.head, size: 52, weight: 800, color: i === 1 ? "#ffffff" : p.ink }),
        T(d, 120 + i * 360, 620, 280, { font: f.body, size: 20, lh: 1.5, color: i === 1 ? "#ded5ee" : p.muted }),
      ]),
      table({ id: "rate-compare", label: "Compare packages", group: "corporate", keywords: "", accent: "#7b5ea7", zebra: true, widths: [1.6, 1, 1, 1], align: ["left", "center", "center", "center"], rows: [["Includes", "Essential", "Signature", "Grand"], ["Edited photos", "400", "900", "1,500"], ["Cinematic film", "—", "8 min", "15 min"], ["Premium album", "—", "40 pages", "60 pages"], ["Drone coverage", "—", "—", "✓"], ["Delivery", "4 weeks", "6 weeks", "6 weeks"]] }, 90, 840, 1060, 560),
      T("Travel outside Jaipur billed at actuals · Prices exclude 18% GST", 90, 1470, 1060, { font: f.body, size: 20, color: p.muted }),
      pill(90, 1560, 480, 90, p.accent, "Book a free call", { size: 32, font: f.body }),
      T("aanyadesai.com", 620, 1585, 530, { font: f.head, size: 34, weight: 700, color: p.ink, align: "right" }),
    ], "Rate card"),
  ];
}

function brochure(): Page[] {
  const p = P.peacock;
  const f = F.serifSans;
  const cover = page(p.bg, [
    G(0, 0, A4W, A4H, ["#06343f", "#0a4654"], 90),
    frame("arch", 170, 160, 900, 980, { kind: "waves", colors: ["#0a4654", "#14b8a6", "#e9b949"] }),
    TC("Aqualis Water Systems", A4W, 1220, { font: f.head, size: 72, weight: 600, color: p.ink }),
    TC("Company profile 2027", A4W, 1320, { font: f.body, size: 30, color: p.accent2 }),
    orn("wave", 320, 1460, 600, p.accent, { opacity: 0.8 }),
  ], "Cover");
  const inside = page("#ffffff", [
    T("Clean water,\nengineered for India.", 90, 110, 1060, { font: f.head, size: 72, weight: 600, lh: 1.1, color: p.bg }),
    T("Since 2009 we have designed and run 1,400 water-treatment plants for cities, factories and hospitals, from Ladakh to Kanyakumari.", 90, 310, 1060, { font: f.body, size: 26, lh: 1.6, color: "#365a5f" }),
    ...stat(90, 520, 330, "1,400", "plants installed", p, f, { size: 80, labelColor: "#365a5f" }),
    ...stat(455, 520, 330, "38 cr L", "treated every day", p, f, { size: 80, color: "#0a4654", labelColor: "#365a5f" }),
    ...stat(820, 520, 330, "22", "states served", p, f, { size: 80, labelColor: "#365a5f" }),
    ...card(90, 800, 510, 420, { ...p, surface: "#eef7f6", ink: "#06343f", muted: "#365a5f" }, f, "Municipal", "Sewage and drinking-water plants for 60 urban local bodies under AMRUT."),
    ...card(640, 800, 510, 420, { ...p, surface: "#eef7f6", ink: "#06343f", muted: "#365a5f" }, f, "Industrial", "Zero-liquid-discharge systems for pharma, textile and food plants."),
    frame("rounded", 90, 1280, 1060, 380, { kind: "bokeh", colors: ["#0a4654", "#14b8a6", "#e9b949"] }),
  ], "Inside");
  const back = page(p.bg, [
    R(0, 0, A4W, A4H, p.bg),
    T("Certifications", 90, 120, 1060, { font: f.head, size: 56, weight: 600, color: p.ink }),
    bullets(["ISO 9001:2015 and ISO 14001:2015", "BIS-approved membranes", "Member, national water-works association"], 90, 220, 1060, p, f, 28, p.ink),
    T("Talk to us", 90, 620, 1060, { font: f.head, size: 56, weight: 600, color: p.ink }),
    T("Aqualis Water Systems Pvt. Ltd.\nPlot 42, MIDC Taloja, Navi Mumbai 410208\n+91 22 2741 0000 · hello@aqualis.in\naqualis.in", 90, 720, 1060, { font: f.body, size: 30, lh: 1.6, color: p.muted }),
    orn("wave", 0, 1500, A4W, p.accent, { opacity: 0.6 }),
    orn("wave", 0, 1580, A4W, p.accent2, { opacity: 0.5 }),
  ], "Back");
  return [cover, inside, back];
}

function newsletterHeader(): Page[] {
  const W = 1200;
  const H = 480;
  const p = P.sage;
  const f = F.editorial;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#eef1ea", "#dfe7da"], 0),
      frame("circle", 820, 60, 360, 360, { kind: "petals", colors: ["#cfe0c3", "#6b8f71", "#c9a66b"] }),
      T("THE GREEN LEDGER · ISSUE 27 · JANUARY 2027", 60, 90, 760, { font: f.body, size: 18, weight: 800, ls: 4, color: p.accent }),
      T("What we learned\nplanting 1 million trees", 60, 140, 760, { font: f.head, size: 56, weight: 700, lh: 1.1, color: p.ink }),
      T("Monthly notes from the Green Roots team", 60, 330, 760, { font: f.body, size: 22, color: p.muted }),
      orn("leaf", 760, 330, 30, p.accent),
    ], "Header"),
  ];
}

function hiringAnnouncement(): Page[] {
  const W = 1200;
  const H = 1200;
  const p = P.indigoTech;
  const f = F.modern;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#0f1030", "#2b1760"], 135),
      orn("dots", 760, 60, 380, p.accent, { opacity: 0.3 }),
      png3d("rocket", 760, 640, 400),
      T("JOIN THE CREW", 90, 120, 700, { font: f.body, size: 26, weight: 700, ls: 10, color: p.accent2 }),
      T("We’re hiring\n12 engineers", 90, 170, 1000, { font: f.head, size: 120, weight: 700, lh: 1, color: p.ink }),
      T("Bengaluru · Pune · Remote (India)", 90, 450, 900, { font: f.body, size: 34, color: p.muted }),
      bullets(["Backend (Go, Postgres)", "Mobile (Kotlin, Swift)", "ML (speech, LLMs)", "Platform & SRE"], 90, 560, 640, p, f, 34, p.ink),
      pill(90, 960, 520, 96, p.accent, "kestrel.ai/careers", { size: 36, font: f.body }),
    ], "Announcement"),
  ];
}

function certificate(): Page[] {
  const W = 1754;
  const H = 1240;
  const p = P.ivoryGold;
  const f = F.royal;
  return [
    page(p.bg, [
      R(0, 0, W, H, p.bg),
      box(50, 50, W - 100, H - 100, p.accent, 6),
      box(80, 80, W - 160, H - 160, p.accent, 2),
      orn("corner", 90, 90, 160, p.accent),
      orn("corner", W - 250, 90, 160, p.accent, { rotation: 90 }),
      orn("corner", 90, H - 250, 160, p.accent, { rotation: 270 }),
      orn("corner", W - 250, H - 250, 160, p.accent, { rotation: 180 }),
      TC("CERTIFICATE", W, 200, { font: f.head, size: 96, weight: 700, ls: 16, color: p.ink }),
      TC("OF APPRECIATION", W, 320, { font: f.head, size: 40, weight: 600, ls: 14, color: p.accent }),
      TC("This certificate is proudly presented to", W, 430, { font: f.body, size: 36, italic: true, color: p.muted }),
      TC("Ananya Pillai", W, 500, { font: F.script.head, size: 150, color: p.ink }),
      HL(477, 700, 800, p.accent, 2),
      TC("for outstanding leadership as Stage Manager at Aurora Tech Summit 2027,\nbringing 40 sessions and 3,200 guests together without a single delay.", W, 740, { font: f.body, size: 32, color: p.ink, lh: 1.5 }, 200),
      T("Arjun Bhat\nChief Executive Officer", 260, 980, 460, { font: F.luxe.body, size: 24, lh: 1.5, color: p.ink, align: "center" }),
      HL(260, 960, 460, p.ink, 2),
      T("24 March 2027\nMumbai", 1034, 980, 460, { font: F.luxe.body, size: 24, lh: 1.5, color: p.ink, align: "center" }),
      HL(1034, 960, 460, p.ink, 2),
      orn("laurel", 787, 900, 180, p.accent),
    ], "Certificate"),
  ];
}

function pressRelease(): Page[] {
  const p = P.monoInk;
  const f = F.classic;
  return [
    page("#ffffff", [
      T("PRESS RELEASE", 90, 100, 600, { font: F.grotesk.head, size: 34, color: p.accent2 }),
      T("FOR IMMEDIATE RELEASE · 24 JANUARY 2027", 90, 150, 1060, { font: f.body, size: 18, weight: 700, ls: 3, color: p.muted }),
      HL(90, 210, 1060, p.ink, 3),
      T("Kestrel AI raises ₹12 crore to bring voice support agents to 12 Indian languages", 90, 250, 1060, { font: f.head, size: 54, lh: 1.15, color: p.ink }),
      T("Seed round led by Northstar Ventures; funds will expand engineering and vernacular datasets.", 90, 470, 1060, { font: f.body, size: 28, italic: true, lh: 1.45, color: p.muted }),
      T("BENGALURU — Kestrel AI, the voice-agent platform used by 126 Indian D2C brands, today announced a ₹12 crore seed round led by Northstar Ventures, with participation from Monsoon Capital and angel investors.\n\nKestrel’s agents answer customer calls in Hindi, Tamil, Bengali and nine other languages, resolving 61% of tickets without a human. The company grew revenue 4.2× in 2026.\n\n“Indians deserve support in the language they think in,” said Arjun Bhat, co-founder and CEO. “This round lets us reach every major Indian language by 2028.”", 90, 600, 1060, { font: f.body, size: 24, lh: 1.7, color: p.ink }),
      HL(90, 1380, 1060, p.line, 2),
      T("About Kestrel AI", 90, 1410, 1060, { font: f.head, size: 30, color: p.ink }),
      T("Founded in 2024 and headquartered in Bengaluru, Kestrel AI builds multilingual voice agents for customer support.", 90, 1460, 1060, { font: f.body, size: 20, lh: 1.6, color: p.muted }),
      T("Media contact: Tara Fernandes · press@kestrel.ai · +91 80 4000 2200", 90, 1600, 1060, { font: f.body, size: 20, weight: 700, color: p.ink }),
      TC("###", A4W, 1670, { font: f.body, size: 24, color: p.muted }),
    ], "Press release"),
  ];
}

function vipBadge(): Page[] {
  const W = 750;
  const H = 1200;
  const p = P.onyxGold;
  const f = F.modern;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#1c1a20", "#0b0a0d"], 90),
      R(300, 50, 150, 34, "#3a342c", { cornerRadius: 17 }),
      G(0, 120, W, 260, ["#c9a96e", "#8c6a3a"], 0),
      TC("AURORA TECH SUMMIT 2027", W, 200, { font: f.body, size: 26, weight: 800, ls: 5, color: "#111014" }, 40),
      TC("18–19 MARCH · MUMBAI", W, 260, { font: f.body, size: 22, weight: 600, ls: 4, color: "#2a2116" }, 40),
      frame("circle", 225, 420, 300, 300, { kind: "silk", colors: ["#2a2730", "#c9a96e", "#8c6a3a"] }),
      TC("Meera Rao", W, 760, { font: f.head, size: 64, weight: 700, color: p.ink }, 40),
      TC("Head of People · Brightwave", W, 850, { font: f.body, size: 26, color: p.muted }, 40),
      pill(225, 940, 300, 76, p.accent, "VIP · ALL ACCESS", { color: "#111014", size: 24, font: f.body, weight: 800 }),
      ...Array.from({ length: 24 }, (_, i) => R(160 + i * 18, 1060, i % 3 ? 8 : 12, 80, p.ink, { opacity: 0.85 })),
    ], "Badge"),
  ];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "modern-business-card": businessCard,
  "company-letterhead": letterhead,
  "executive-resume": executiveResume,
  "gst-tax-invoice": gstInvoice,
  "project-quotation": quotation,
  "pricing-rate-card": rateCard,
  "company-profile-brochure": brochure,
  "email-newsletter-header": newsletterHeader,
  "corporate-hiring-announcement": hiringAnnouncement,
  "certificate-of-appreciation": certificate,
  "official-press-release": pressRelease,
  "vip-lanyard-badge": vipBadge,
};

