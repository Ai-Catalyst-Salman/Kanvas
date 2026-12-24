import type { FormElement, FormField, NumberFormat, TableCell, TableEdge, TableElement } from "./schema";
import { elementBase, DEFAULT_FONT } from "./factory";
import { evenFractions, normalize } from "./table";
import { contrastText, sheetTheme, tint } from "./tableKit";
import { FORM_DESIGN_W, fieldId, formHeightFor } from "./form";

/**
 * Batch 10: the Tables, Sheets and Forms catalogues. This module is only
 * reached through a dynamic import (lib/moduleCatalog), so none of this data
 * is in the editor's first chunks: it loads when Elements › Tables / Sheets /
 * Forms (or a search that needs it) opens, or when one is inserted.
 */

// ---------------------------------------------------------------- tables

export type TableGroup = "corporate" | "schedules" | "menus" | "invoices";
export const TABLE_GROUPS: { id: TableGroup; label: string }[] = [
  { id: "corporate", label: "Corporate & Pricing" },
  { id: "schedules", label: "Schedules & Itinerary" },
  { id: "menus", label: "Menus & Catalogs" },
  { id: "invoices", label: "Invoices & Budgets" },
];

export interface RichTable {
  id: string;
  label: string;
  group: TableGroup;
  keywords: string;
  rows: string[][];
  /** Relative column widths. */
  widths?: number[];
  accent: string;
  zebra?: boolean;
  total?: boolean;
  /** Per-column alignment. */
  align?: ("left" | "center" | "right")[];
  /** Merge the first row across all columns as a title band. */
  titleBand?: boolean;
}

const R = "right" as const;
const C = "center" as const;
const L = "left" as const;

export const RICH_TABLES: RichTable[] = [
  // Corporate & Pricing
  {
    id: "pricing-tiers",
    label: "Pricing tiers",
    group: "corporate",
    keywords: "pricing plans tiers saas subscription compare",
    accent: "#4f46e5",
    rows: [
      ["Feature", "Starter", "Pro", "Business"],
      ["Monthly price", "₹499", "₹1,499", "₹3,999"],
      ["Team members", "1", "5", "Unlimited"],
      ["Storage", "10 GB", "100 GB", "1 TB"],
      ["Brand kits", "—", "✓", "✓"],
      ["Priority support", "—", "—", "✓"],
    ],
    widths: [1.4, 1, 1, 1],
    align: [L, C, C, C],
    zebra: true,
  },
  {
    id: "feature-compare",
    label: "Feature comparison",
    group: "corporate",
    keywords: "comparison versus competitor features matrix",
    accent: "#0f766e",
    rows: [
      ["Capability", "Us", "Competitor A", "Competitor B"],
      ["Offline editing", "✓", "—", "✓"],
      ["Real-time comments", "✓", "✓", "—"],
      ["Brand controls", "✓", "—", "—"],
      ["Starting price", "Free", "$12", "$9"],
    ],
    widths: [1.6, 1, 1, 1],
    align: [L, C, C, C],
    zebra: true,
  },
  {
    id: "team-directory",
    label: "Team directory",
    group: "corporate",
    keywords: "team people directory contacts staff roles",
    accent: "#334155",
    rows: [
      ["Name", "Role", "Email", "Location"],
      ["Aarav Mehta", "Creative Director", "aarav@studio.in", "Mumbai"],
      ["Diya Kapoor", "Event Producer", "diya@studio.in", "Delhi"],
      ["Kabir Rao", "Account Lead", "kabir@studio.in", "Bengaluru"],
      ["Meera Iyer", "Designer", "meera@studio.in", "Chennai"],
    ],
    widths: [1.2, 1.3, 1.6, 1],
    zebra: true,
  },
  {
    id: "quarterly-kpis",
    label: "Quarterly KPIs",
    group: "corporate",
    keywords: "kpi quarterly metrics report results okr",
    accent: "#7c3aed",
    rows: [
      ["Metric", "Q1", "Q2", "Q3", "Q4"],
      ["Revenue (₹ L)", "42", "48", "55", "61"],
      ["New clients", "12", "15", "19", "22"],
      ["Retention", "88%", "90%", "91%", "93%"],
      ["NPS", "52", "56", "61", "64"],
    ],
    widths: [1.5, 1, 1, 1, 1],
    align: [L, R, R, R, R],
    zebra: true,
  },
  {
    id: "project-status",
    label: "Project status",
    group: "corporate",
    keywords: "project status tracker owner due rag progress",
    accent: "#ea580c",
    rows: [
      ["Workstream", "Owner", "Due", "Status"],
      ["Venue contract", "Diya", "12 Jan", "Done"],
      ["Stage design", "Meera", "20 Jan", "On track"],
      ["Vendor payments", "Kabir", "25 Jan", "At risk"],
      ["Guest list", "Aarav", "28 Jan", "On track"],
    ],
    widths: [1.6, 1, 0.8, 1],
    zebra: true,
  },
  {
    id: "vendor-compare",
    label: "Vendor comparison",
    group: "corporate",
    keywords: "vendor supplier quote comparison procurement",
    accent: "#0369a1",
    rows: [
      ["Vendor", "Quote", "Lead time", "Rating"],
      ["Lumen Lights", "₹1,20,000", "7 days", "4.6"],
      ["SoundCraft", "₹95,000", "5 days", "4.4"],
      ["StageWorks", "₹1,45,000", "10 days", "4.8"],
    ],
    widths: [1.4, 1.1, 1, 0.8],
    align: [L, R, C, C],
    zebra: true,
  },
  // Schedules & Itinerary
  {
    id: "run-of-show",
    label: "Event run of show",
    group: "schedules",
    keywords: "run of show event schedule timeline cue agenda",
    accent: "#be123c",
    rows: [
      ["Time", "Segment", "Lead", "Notes"],
      ["18:00", "Guest arrival & welcome drinks", "Host team", "Live acoustic set"],
      ["19:00", "Opening address", "MC", "Lights to stage"],
      ["19:20", "Awards ceremony", "Chair", "12 categories"],
      ["20:30", "Dinner service", "Catering", "Veg / non-veg"],
      ["21:30", "DJ & dance floor", "DJ", "Until 23:30"],
    ],
    widths: [0.6, 1.8, 0.9, 1.2],
    zebra: true,
  },
  {
    id: "travel-itinerary",
    label: "3-day itinerary",
    group: "schedules",
    keywords: "itinerary travel trip day plan tour",
    accent: "#0e7490",
    rows: [
      ["Day", "Morning", "Afternoon", "Evening"],
      ["Day 1", "Arrive & check in", "Old town walk", "Welcome dinner"],
      ["Day 2", "Fort tour", "Spa & pool", "Sunset cruise"],
      ["Day 3", "Market visit", "Cooking class", "Departure"],
    ],
    widths: [0.6, 1, 1, 1],
    zebra: true,
  },
  {
    id: "wedding-timeline",
    label: "Wedding day timeline",
    group: "schedules",
    keywords: "wedding day timeline schedule ceremony sangeet",
    accent: "#9d174d",
    rows: [
      ["Time", "Event", "Venue"],
      ["10:00", "Haldi", "Garden lawn"],
      ["13:00", "Lunch", "Banquet hall"],
      ["18:30", "Baraat", "Main gate"],
      ["20:00", "Pheras", "Mandap"],
      ["22:00", "Reception dinner", "Ballroom"],
    ],
    widths: [0.6, 1.4, 1.2],
    zebra: true,
  },
  {
    id: "conference-agenda",
    label: "Conference agenda",
    group: "schedules",
    keywords: "conference agenda speakers sessions tracks summit",
    accent: "#1d4ed8",
    titleBand: true,
    rows: [
      ["Summit 2026 · Day 1 agenda", "", ""],
      ["Time", "Session", "Speaker"],
      ["09:30", "Keynote: The next decade of events", "R. Sharma"],
      ["10:30", "Panel: Hybrid experiences", "4 panelists"],
      ["12:00", "Networking lunch", "—"],
      ["14:00", "Workshop: Brand storytelling", "A. Nair"],
    ],
    widths: [0.6, 2, 1],
    zebra: true,
  },
  {
    id: "class-timetable",
    label: "Weekly timetable",
    group: "schedules",
    keywords: "timetable weekly class school schedule shifts roster",
    accent: "#15803d",
    rows: [
      ["Time", "Mon", "Tue", "Wed", "Thu", "Fri"],
      ["09:00", "Design", "Strategy", "Design", "Client", "Review"],
      ["11:00", "Client", "Design", "Ops", "Design", "Team"],
      ["14:00", "Ops", "Client", "Strategy", "Ops", "Demo"],
      ["16:00", "Team", "Ops", "Client", "Strategy", "Wrap-up"],
    ],
    widths: [0.8, 1, 1, 1, 1, 1],
    align: [L, C, C, C, C, C],
    zebra: true,
  },
  // Menus & Catalogs
  {
    id: "restaurant-menu",
    label: "Restaurant menu",
    group: "menus",
    keywords: "menu restaurant food dishes price",
    accent: "#9a3412",
    rows: [
      ["Dish", "Description", "Price"],
      ["Paneer tikka", "Charred cottage cheese, mint chutney", "₹380"],
      ["Dal makhani", "Slow-cooked black lentils, butter", "₹320"],
      ["Butter chicken", "Tomato-cream gravy, kasuri methi", "₹460"],
      ["Garlic naan", "Tandoor-baked, garlic butter", "₹90"],
      ["Gulab jamun", "Warm, with saffron syrup", "₹160"],
    ],
    widths: [1, 1.9, 0.6],
    align: [L, L, R],
    zebra: true,
  },
  {
    id: "cafe-drinks",
    label: "Café drinks board",
    group: "menus",
    keywords: "cafe coffee drinks menu board beverages",
    accent: "#78350f",
    rows: [
      ["Drink", "Small", "Large"],
      ["Espresso", "₹140", "₹180"],
      ["Cappuccino", "₹190", "₹240"],
      ["Cold brew", "₹210", "₹260"],
      ["Masala chai", "₹90", "₹120"],
      ["Matcha latte", "₹230", "₹280"],
    ],
    widths: [1.4, 1, 1],
    align: [L, R, R],
    zebra: true,
  },
  {
    id: "catering-menu",
    label: "Wedding catering menu",
    group: "menus",
    keywords: "catering wedding menu buffet courses",
    accent: "#a16207",
    rows: [
      ["Course", "Vegetarian", "Non-vegetarian"],
      ["Starters", "Hara bhara kebab", "Fish amritsari"],
      ["Mains", "Paneer lababdar", "Mutton rogan josh"],
      ["Breads & rice", "Laccha paratha · Jeera rice", "Laccha paratha · Biryani"],
      ["Dessert", "Rasmalai", "Rasmalai"],
    ],
    widths: [0.8, 1.3, 1.3],
    zebra: true,
  },
  {
    id: "product-catalog",
    label: "Product catalog",
    group: "menus",
    keywords: "product catalog sku price stock inventory shop",
    accent: "#0f172a",
    rows: [
      ["SKU", "Product", "Price", "In stock"],
      ["EL-101", "Brass table lamp", "₹2,450", "24"],
      ["EL-102", "Linen cushion cover", "₹690", "120"],
      ["EL-103", "Ceramic vase set", "₹1,850", "36"],
      ["EL-104", "Jute floor rug", "₹3,200", "12"],
    ],
    widths: [0.7, 1.6, 0.8, 0.7],
    align: [L, L, R, R],
    zebra: true,
  },
  {
    id: "rate-card",
    label: "Service rate card",
    group: "menus",
    keywords: "rate card services pricing packages photography",
    accent: "#6d28d9",
    rows: [
      ["Service", "Includes", "Rate"],
      ["Photography", "8 hours · 400 edited photos", "₹45,000"],
      ["Cinematography", "Highlight film · teaser", "₹65,000"],
      ["Drone", "Aerial coverage, 2 hours", "₹18,000"],
      ["Album", "40-page premium album", "₹22,000"],
    ],
    widths: [1, 1.8, 0.7],
    align: [L, L, R],
    zebra: true,
  },
  // Invoices & Budgets
  {
    id: "gst-invoice",
    label: "GST invoice (₹)",
    group: "invoices",
    keywords: "gst invoice tax bill cgst sgst india rupee",
    accent: "#1e3a8a",
    total: true,
    rows: [
      ["#", "Description", "HSN/SAC", "Qty", "Rate (₹)", "Amount (₹)"],
      ["1", "Stage décor & setup", "998596", "1", "85,000.00", "85,000.00"],
      ["2", "Sound & lighting", "998596", "1", "45,000.00", "45,000.00"],
      ["3", "Photography (8 hrs)", "998386", "1", "30,000.00", "30,000.00"],
      ["", "Taxable value", "", "", "", "1,60,000.00"],
      ["", "CGST @ 9%", "", "", "", "14,400.00"],
      ["", "SGST @ 9%", "", "", "", "14,400.00"],
      ["", "Grand total", "", "", "", "₹1,88,800.00"],
    ],
    widths: [0.35, 2, 0.8, 0.5, 1, 1.1],
    align: [C, L, C, C, R, R],
  },
  {
    id: "simple-invoice",
    label: "Simple invoice ($)",
    group: "invoices",
    keywords: "invoice bill usd dollar client payment",
    accent: "#111827",
    total: true,
    rows: [
      ["Item", "Qty", "Unit price", "Amount"],
      ["Brand identity design", "1", "$2,400.00", "$2,400.00"],
      ["Social media kit", "1", "$850.00", "$850.00"],
      ["Revisions (hours)", "4", "$75.00", "$300.00"],
      ["Total due", "", "", "$3,550.00"],
    ],
    widths: [2, 0.5, 1, 1],
    align: [L, C, R, R],
  },
  {
    id: "monthly-budget-table",
    label: "Monthly budget",
    group: "invoices",
    keywords: "budget monthly household expenses plan",
    accent: "#047857",
    total: true,
    zebra: true,
    rows: [
      ["Category", "Budget", "Spent", "Left"],
      ["Rent", "₹25,000", "₹25,000", "₹0"],
      ["Groceries", "₹8,000", "₹6,450", "₹1,550"],
      ["Transport", "₹3,000", "₹2,200", "₹800"],
      ["Dining out", "₹4,000", "₹4,600", "-₹600"],
      ["Total", "₹40,000", "₹38,250", "₹1,750"],
    ],
    widths: [1.3, 1, 1, 1],
    align: [L, R, R, R],
  },
  {
    id: "event-budget-table",
    label: "Event budget (₹)",
    group: "invoices",
    keywords: "event budget cost wedding party planning rupee",
    accent: "#b91c1c",
    total: true,
    zebra: true,
    rows: [
      ["Head", "Estimate", "Actual"],
      ["Venue", "₹1,25,000", "₹1,20,000"],
      ["Catering", "₹2,10,000", "₹2,25,000"],
      ["Décor", "₹60,000", "₹58,500"],
      ["Entertainment", "₹45,000", "₹45,000"],
      ["Total", "₹4,40,000", "₹4,48,500"],
    ],
    widths: [1.3, 1, 1],
    align: [L, R, R],
  },
  {
    id: "quotation",
    label: "Quotation",
    group: "invoices",
    keywords: "quotation quote estimate proposal client",
    accent: "#4338ca",
    total: true,
    rows: [
      ["Deliverable", "Timeline", "Fee"],
      ["Discovery workshop", "Week 1", "₹40,000"],
      ["Concept & moodboards", "Weeks 2–3", "₹75,000"],
      ["Production design", "Weeks 4–6", "₹1,20,000"],
      ["Total (excl. GST)", "6 weeks", "₹2,35,000"],
    ],
    widths: [1.6, 0.9, 0.8],
    align: [L, C, R],
  },
  {
    id: "expense-summary",
    label: "Expense summary",
    group: "invoices",
    keywords: "expense summary reimbursement claims travel",
    accent: "#0f766e",
    total: true,
    zebra: true,
    rows: [
      ["Date", "Category", "Paid to", "Amount"],
      ["06 Jan", "Travel", "IndiGo", "₹6,840"],
      ["07 Jan", "Stay", "Taj Lands End", "₹12,500"],
      ["08 Jan", "Meals", "Various", "₹2,180"],
      ["Total", "", "", "₹21,520"],
    ],
    widths: [0.8, 1, 1.3, 0.9],
    align: [L, L, L, R],
  },
];

const edge = (width: number, color: string, style: TableEdge["style"] = "solid"): TableEdge => ({ width, color, style });

/** A rich table's model (cells, tracks, merges, borders, row-style flags). */
export function richTableModel(t: RichTable): Pick<TableElement, "cells" | "colWidths" | "rowHeights" | "merges" | "borders" | "headerRow" | "totalRow" | "zebraColor"> {
  const cols = Math.max(...t.rows.map((r) => r.length));
  const head = t.titleBand ? 1 : 0;
  const zebra = t.zebra ? tint(t.accent, 0.92) : undefined;
  const totalFill = tint(t.accent, 0.84);
  const last = t.rows.length - 1;
  const cells: TableCell[][] = t.rows.map((row, r) =>
    Array.from({ length: cols }, (_, c) => {
      const text = row[c] ?? "";
      const align = t.align?.[c];
      if (t.titleBand && r === 0) return { text, fill: t.accent, color: contrastText(t.accent), bold: true, fontSize: undefined, align: "center" };
      if (r === head) return { text, fill: t.titleBand ? tint(t.accent, 0.8) : t.accent, color: t.titleBand ? "#111827" : contrastText(t.accent), bold: true, align };
      if (t.total && r === last) return { text, fill: totalFill, bold: true, align };
      const body = r - head - 1;
      return { text, fill: zebra && body % 2 === 1 ? zebra : "transparent", align };
    }),
  );
  const line = tint(t.accent, 0.72);
  return {
    cells,
    colWidths: t.widths && t.widths.length === cols ? normalize(t.widths) : evenFractions(cols),
    rowHeights: evenFractions(t.rows.length),
    merges: t.titleBand ? [{ r: 0, c: 0, rs: 1, cs: cols }] : [],
    borders: { top: edge(1, line), bottom: edge(2, t.accent), left: edge(0, line, "none"), right: edge(0, line, "none"), innerH: edge(1, line), innerV: edge(0, line, "none") },
    headerRow: !t.titleBand,
    totalRow: !!t.total,
    zebraColor: zebra,
  };
}

function fit(cols: number, rows: number, colW: number, rowH: number, maxW: number, maxH: number) {
  const s = Math.min(1, (maxW * 0.86) / (cols * colW), (maxH * 0.86) / (rows * rowH));
  return { s, width: Math.round(cols * colW * s), height: Math.round(rows * rowH * s) };
}

export function createRichTable(t: RichTable, cx: number, cy: number, maxW = 1600, maxH = 900): TableElement {
  const model = richTableModel(t);
  const cols = model.colWidths.length;
  const { s, width, height } = fit(cols, t.rows.length, 190, 56, maxW, maxH);
  return {
    ...elementBase(cx - width / 2, cy - height / 2, width, height),
    type: "table",
    name: t.label,
    ...model,
    padding: Math.max(4, Math.round(12 * s)),
    fontFamily: DEFAULT_FONT,
    fontSize: Math.max(10, Math.round(19 * s)),
    color: "#111827",
    align: "left",
    valign: "middle",
  };
}

// ---------------------------------------------------------------- sheets

export interface SheetPreset {
  id: string;
  label: string;
  keywords: string;
  theme: string;
  rows: string[][];
  /** Number format per column (applied to body rows). */
  formats?: (NumberFormat | null)[];
  widths?: number[];
  /** The last row is a total row. */
  total?: boolean;
  /** Extra summary rows above the total that stay bold (e.g. Subtotal / GST). */
  summary?: number;
}

export const SHEET_PRESETS: SheetPreset[] = [
  {
    id: "monthly-budget",
    label: "Monthly Budget ₹",
    keywords: "budget monthly household personal expenses rupee planned actual",
    theme: "emerald",
    rows: [
      ["Category", "Planned", "Actual", "Difference"],
      ["Rent", "25000", "24000", "=B2-C2"],
      ["Groceries", "8000", "8650", "=B3-C3"],
      ["Utilities", "4500", "4200", "=B4-C4"],
      ["Transport", "3000", "3400", "=B5-C5"],
      ["Savings", "15000", "15000", "=B6-C6"],
      ["Entertainment", "5000", "6200", "=B7-C7"],
      ["Total", "=SUM(B2:B7)", "=SUM(C2:C7)", "=SUM(D2:D7)"],
    ],
    formats: [null, "currency_inr", "currency_inr", "currency_inr"],
    widths: [1.3, 1, 1, 1],
    total: true,
  },
  {
    id: "event-cost",
    label: "Event Cost Sheet ₹",
    keywords: "event cost sheet budget wedding gst rupee subtotal grand total",
    theme: "indigo",
    rows: [
      ["Item", "Qty", "Unit cost", "Amount"],
      ["Venue", "1", "125000", "=B2*C2"],
      ["Catering (per plate)", "250", "850", "=B3*C3"],
      ["Décor", "1", "60000", "=B4*C4"],
      ["Photography", "1", "45000", "=B5*C5"],
      ["Sound & lights", "1", "35000", "=B6*C6"],
      ["Invitations", "300", "40", "=B7*C7"],
      ["Subtotal", "", "", "=SUM(D2:D7)"],
      ["GST 18%", "", "", "=D8*18%"],
      ["Grand total", "", "", "=D8+D9"],
    ],
    formats: [null, "integer", "currency_inr", "currency_inr"],
    widths: [1.6, 0.6, 1, 1.1],
    total: true,
    summary: 2,
  },
  {
    id: "sales-tracker",
    label: "Sales Tracker",
    keywords: "sales tracker revenue monthly growth units",
    theme: "slate",
    rows: [
      ["Month", "Units", "Price", "Revenue", "Growth"],
      ["Jan", "120", "45", "=B2*C2", ""],
      ["Feb", "138", "45", "=B3*C3", "=(D3-D2)/D2"],
      ["Mar", "151", "47", "=B4*C4", "=(D4-D3)/D3"],
      ["Apr", "149", "47", "=B5*C5", "=(D5-D4)/D4"],
      ["May", "172", "49", "=B6*C6", "=(D6-D5)/D5"],
      ["Total", "=SUM(B2:B6)", "=AVERAGE(C2:C6)", "=SUM(D2:D6)", ""],
    ],
    formats: [null, "integer", "currency_usd", "currency_usd", "percent"],
    total: true,
  },
  {
    id: "inventory",
    label: "Inventory",
    keywords: "inventory stock reorder warehouse sku",
    theme: "clean",
    rows: [
      ["SKU", "Item", "In stock", "Reorder at", "Status"],
      ["EL-101", "Table lamp", "24", "10", '=IF(C2<=D2,"Reorder","OK")'],
      ["EL-102", "Cushion cover", "8", "20", '=IF(C3<=D3,"Reorder","OK")'],
      ["EL-103", "Vase set", "36", "12", '=IF(C4<=D4,"Reorder","OK")'],
      ["EL-104", "Floor rug", "5", "6", '=IF(C5<=D5,"Reorder","OK")'],
      ["Items", "=COUNTA(B2:B5)", "=SUM(C2:C5)", "", ""],
    ],
    formats: [null, null, "integer", "integer", null],
    widths: [0.8, 1.4, 0.8, 0.9, 0.9],
    total: true,
  },
  {
    id: "kpi-scorecard",
    label: "KPI Scorecard",
    keywords: "kpi scorecard targets okr performance dashboard",
    theme: "indigo",
    rows: [
      ["KPI", "Target", "Actual", "% of target", "Status"],
      ["Leads", "400", "436", "=C2/B2", '=IF(D2>=1,"On track","Behind")'],
      ["Conversions", "60", "51", "=C3/B3", '=IF(D3>=1,"On track","Behind")'],
      ["Avg. deal (₹K)", "180", "195", "=C4/B4", '=IF(D4>=1,"On track","Behind")'],
      ["Churn (inverse)", "20", "18", "=B5/C5", '=IF(D5>=1,"On track","Behind")'],
    ],
    formats: [null, "number", "number", "percent", null],
    widths: [1.4, 0.8, 0.8, 1, 1],
  },
  {
    id: "invoice-lines",
    label: "Invoice Line Items",
    keywords: "invoice line items tax gst billing rupee",
    theme: "slate",
    rows: [
      ["Description", "Qty", "Rate", "Amount"],
      ["Logo design", "1", "35000", "=B2*C2"],
      ["Brochure (8 pages)", "1", "28000", "=B3*C3"],
      ["Social templates", "12", "1500", "=B4*C4"],
      ["Subtotal", "", "", "=SUM(D2:D4)"],
      ["GST 18%", "", "", "=ROUND(D5*0.18,2)"],
      ["Total", "", "", "=D5+D6"],
    ],
    formats: [null, "integer", "currency_inr", "currency_inr"],
    widths: [1.7, 0.6, 1, 1.1],
    total: true,
    summary: 2,
  },
  {
    id: "roi",
    label: "ROI Calculator",
    keywords: "roi return on investment calculator payback profit",
    theme: "emerald",
    rows: [
      ["Metric", "Value"],
      ["Investment", "500000"],
      ["Annual return", "820000"],
      ["Net profit", "=B3-B2"],
      ["ROI", "=B4/B2"],
      ["Payback (months)", "=ROUND(B2/(B3/12),1)"],
    ],
    formats: [null, "currency_inr"],
    widths: [1.3, 1],
  },
  {
    id: "expense-log",
    label: "Expense Log",
    keywords: "expense log reimbursement date category claims",
    theme: "sand",
    rows: [
      ["Date", "Category", "Description", "Amount"],
      ["2026-01-06", "Travel", "Flight BOM-DEL", "6840"],
      ["2026-01-07", "Stay", "Hotel, 2 nights", "12500"],
      ["2026-01-08", "Meals", "Client dinner", "2180"],
      ["2026-01-09", "Local", "Cabs", "960"],
      ["Total", "", "", "=SUM(D2:D5)"],
    ],
    formats: ["date", null, null, "currency_inr"],
    widths: [0.9, 0.9, 1.5, 0.9],
    total: true,
  },
  {
    id: "grades",
    label: "Grades",
    keywords: "grades marks students class average result school",
    theme: "clean",
    rows: [
      ["Student", "Test 1", "Test 2", "Final", "Average", "Result"],
      ["Ananya", "78", "85", "91", "=AVERAGE(B2:D2)", '=IF(E2>=40,"Pass","Fail")'],
      ["Rohan", "64", "58", "70", "=AVERAGE(B3:D3)", '=IF(E3>=40,"Pass","Fail")'],
      ["Sara", "35", "41", "38", "=AVERAGE(B4:D4)", '=IF(E4>=40,"Pass","Fail")'],
      ["Vikram", "88", "92", "95", "=AVERAGE(B5:D5)", '=IF(E5>=40,"Pass","Fail")'],
      ["Class average", "=AVERAGE(B2:B5)", "=AVERAGE(C2:C5)", "=AVERAGE(D2:D5)", "=AVERAGE(E2:E5)", ""],
    ],
    formats: [null, "integer", "integer", "integer", "number", null],
    widths: [1.2, 0.8, 0.8, 0.8, 0.9, 0.8],
    total: true,
  },
  {
    id: "attendance",
    label: "Attendance",
    keywords: "attendance register weekly present absent staff class",
    theme: "slate",
    rows: [
      ["Name", "Mon", "Tue", "Wed", "Thu", "Fri", "Days", "Rate"],
      ["Aarav", "1", "1", "1", "0", "1", "=SUM(B2:F2)", "=G2/5"],
      ["Diya", "1", "1", "1", "1", "1", "=SUM(B3:F3)", "=G3/5"],
      ["Kabir", "0", "1", "1", "1", "0", "=SUM(B4:F4)", "=G4/5"],
      ["Meera", "1", "0", "1", "1", "1", "=SUM(B5:F5)", "=G5/5"],
    ],
    formats: [null, null, null, null, null, null, "integer", "percent"],
    widths: [1.2, 0.6, 0.6, 0.6, 0.6, 0.6, 0.7, 0.8],
  },
];

/** A Sheet's model from a preset: themed header, zebra body, bold summary / total rows, numbers right-aligned. */
export function sheetModel(p: SheetPreset): Pick<TableElement, "cells" | "colWidths" | "rowHeights" | "merges" | "borders" | "headerRow" | "totalRow" | "zebraColor" | "sheet" | "color"> {
  const th = sheetTheme(p.theme);
  const cols = Math.max(...p.rows.map((r) => r.length));
  const last = p.rows.length - 1;
  const firstSummary = p.total ? last - (p.summary ?? 0) : Infinity;
  const cells: TableCell[][] = p.rows.map((row, r) =>
    Array.from({ length: cols }, (_, c) => {
      const text = row[c] ?? "";
      const fmt = p.formats?.[c] ?? undefined;
      const numeric = !!fmt && fmt !== "date";
      if (r === 0) return { text, fill: th.header, color: contrastText(th.header), bold: true, align: numeric ? "right" : undefined };
      const total = p.total && r === last;
      const summary = r >= firstSummary;
      return {
        text,
        fill: total ? tint(th.header, 0.85) : (r - 1) % 2 === 1 && !summary ? th.zebra : "transparent",
        ...(summary ? { bold: true } : {}),
        ...(numeric ? { align: "right" as const } : {}),
        ...(fmt ? { format: fmt } : {}),
      };
    }),
  );
  const g: TableEdge = { width: 1, color: th.grid, style: "solid" };
  return {
    cells,
    colWidths: p.widths && p.widths.length === cols ? normalize(p.widths) : evenFractions(cols),
    rowHeights: evenFractions(p.rows.length),
    merges: [],
    borders: { top: g, bottom: g, left: g, right: g, innerH: g, innerV: g },
    headerRow: true,
    totalRow: !!p.total,
    zebraColor: th.zebra,
    color: th.text,
    sheet: { showHeaders: true, frozenHeader: true, theme: th.id },
  };
}

export function createSheet(p: SheetPreset, cx: number, cy: number, maxW = 1600, maxH = 900): TableElement {
  const model = sheetModel(p);
  const cols = model.colWidths.length;
  const { s, width, height } = fit(cols, p.rows.length, 170, 48, maxW, maxH);
  return {
    ...elementBase(cx - width / 2, cy - height / 2, width, height),
    type: "table",
    name: p.label,
    ...model,
    padding: Math.max(4, Math.round(10 * s)),
    fontFamily: DEFAULT_FONT,
    fontSize: Math.max(10, Math.round(17 * s)),
    align: "left",
    valign: "middle",
  };
}

// ---------------------------------------------------------------- forms

type FieldDef = Partial<Omit<FormField, "id">> & Pick<FormField, "type">;
export interface FormPreset {
  id: string;
  label: string;
  keywords: string;
  title: string;
  subtitle: string;
  accent: string;
  surface?: string;
  layout?: FormElement["layout"];
  submitLabel: string;
  showNumbers?: boolean;
  fields: FieldDef[];
}

export const FORM_PRESETS: FormPreset[] = [
  {
    id: "event-rsvp",
    label: "Event RSVP",
    keywords: "rsvp event invitation attend guests party",
    title: "You're invited · RSVP",
    subtitle: "Annual Gala Night · Saturday, 14 March · 7 PM onwards",
    accent: "#7c3aed",
    submitLabel: "Send RSVP",
    fields: [
      { type: "short_text", label: "Full name", required: true, width: "half" },
      { type: "email", label: "Email", required: true, width: "half" },
      { type: "radio", label: "Will you attend?", required: true, options: ["Joyfully accept", "Regretfully decline"] },
      { type: "dropdown", label: "Number of guests", options: ["Just me", "2", "3", "4+"] },
      { type: "rating_stars", label: "How excited are you?", maxRating: 5 },
      { type: "long_text", label: "Dietary requirements or notes", placeholder: "Allergies, accessibility…" },
    ],
  },
  {
    id: "wedding-guest",
    label: "Wedding Guest Confirmation",
    keywords: "wedding guest confirmation rsvp shaadi family",
    title: "Ananya & Rohan",
    subtitle: "Kindly confirm by 1 February · Udaipur, 21–23 February",
    accent: "#be185d",
    surface: "#fffaf5",
    submitLabel: "Confirm attendance",
    fields: [
      { type: "short_text", label: "Guest name(s)", required: true },
      { type: "phone", label: "WhatsApp number", required: true, width: "half" },
      { type: "dropdown", label: "Arriving on", options: ["20 Feb", "21 Feb", "22 Feb"], width: "half" },
      { type: "checkbox", label: "Events you will attend", options: ["Mehendi", "Sangeet", "Wedding", "Reception"] },
      { type: "radio", label: "Need accommodation?", options: ["Yes, please", "No, thank you"] },
      { type: "long_text", label: "A note for the couple", placeholder: "Your blessings…" },
    ],
  },
  {
    id: "client-feedback",
    label: "Client Feedback Survey",
    keywords: "client feedback survey satisfaction review questionnaire",
    title: "How did we do?",
    subtitle: "Your feedback helps us plan better events.",
    accent: "#0f766e",
    showNumbers: true,
    submitLabel: "Submit feedback",
    fields: [
      { type: "rating_stars", label: "Overall experience", required: true, maxRating: 5 },
      { type: "radio", label: "Was the event delivered on time?", options: ["Yes", "Mostly", "No"] },
      { type: "checkbox", label: "What stood out?", options: ["Décor", "Food", "Coordination", "Entertainment"] },
      { type: "scale_1_10", label: "How likely are you to recommend us?" },
      { type: "long_text", label: "What could we improve?" },
    ],
  },
  {
    id: "lead-capture",
    label: "Lead Capture Card",
    keywords: "lead capture contact signup card marketing",
    title: "Let's plan something great",
    subtitle: "Leave your details and we'll call you within 24 hours.",
    accent: "#ea580c",
    layout: "compact",
    submitLabel: "Request a call",
    fields: [
      { type: "short_text", label: "Name", required: true, width: "half" },
      { type: "phone", label: "Phone", required: true, width: "half" },
      { type: "email", label: "Work email", width: "half" },
      { type: "dropdown", label: "Budget", options: ["Under ₹5 L", "₹5–15 L", "₹15 L+"], width: "half" },
    ],
  },
  {
    id: "workshop-registration",
    label: "Workshop Registration",
    keywords: "workshop registration signup class course session",
    title: "Brand Storytelling Workshop",
    subtitle: "Saturday 10 AM – 1 PM · Limited to 30 seats",
    accent: "#2563eb",
    layout: "two-col",
    submitLabel: "Register",
    fields: [
      { type: "heading", label: "Your details" },
      { type: "short_text", label: "First name", required: true },
      { type: "short_text", label: "Last name", required: true },
      { type: "email", label: "Email", required: true },
      { type: "phone", label: "Phone" },
      { type: "heading", label: "Session" },
      { type: "radio", label: "Experience level", options: ["Beginner", "Intermediate", "Advanced"] },
      { type: "date", label: "Preferred date" },
    ],
  },
  {
    id: "quick-poll",
    label: "Quick Poll / Quiz",
    keywords: "poll quiz vote question audience trivia",
    title: "Quick poll",
    subtitle: "One question, ten seconds.",
    accent: "#db2777",
    showNumbers: true,
    submitLabel: "Vote",
    fields: [
      { type: "radio", label: "Which theme should we pick for the offsite?", required: true, options: ["Retro Bollywood", "Monsoon garden", "Space odyssey", "Masquerade"] },
      { type: "radio", label: "Quiz: Which city is known as the Pink City?", options: ["Jaipur", "Udaipur", "Jodhpur"] },
    ],
  },
  {
    id: "contact-inquiry",
    label: "Contact / Inquiry",
    keywords: "contact inquiry enquiry message form get in touch",
    title: "Get in touch",
    subtitle: "Tell us about your event and we'll reply within a day.",
    accent: "#111827",
    submitLabel: "Send inquiry",
    fields: [
      { type: "short_text", label: "Name", required: true, width: "half" },
      { type: "email", label: "Email", required: true, width: "half" },
      { type: "dropdown", label: "Event type", options: ["Wedding", "Corporate", "Birthday", "Other"], width: "half" },
      { type: "date", label: "Event date", width: "half" },
      { type: "long_text", label: "Message", required: true },
    ],
  },
  {
    id: "order-request",
    label: "Order Request",
    keywords: "order request purchase form product quantity delivery",
    title: "Order request",
    subtitle: "Custom hampers & return gifts",
    accent: "#a16207",
    submitLabel: "Place request",
    fields: [
      { type: "short_text", label: "Customer name", required: true },
      { type: "dropdown", label: "Hamper", options: ["Classic (₹1,200)", "Premium (₹2,500)", "Luxe (₹4,000)"], required: true, width: "half" },
      { type: "short_text", label: "Quantity", placeholder: "e.g. 50", width: "half" },
      { type: "date", label: "Delivery date", width: "half" },
      { type: "phone", label: "Phone", width: "half" },
      { type: "long_text", label: "Delivery address" },
    ],
  },
  {
    id: "nps",
    label: "NPS Rating",
    keywords: "nps net promoter score rating recommend scale",
    title: "One quick question",
    subtitle: "It takes less than a minute.",
    accent: "#16a34a",
    submitLabel: "Submit",
    fields: [
      { type: "scale_1_10", label: "How likely are you to recommend us to a friend?", required: true },
      { type: "long_text", label: "What's the main reason for your score?" },
    ],
  },
];

export function formModel(p: FormPreset): Omit<FormElement, "id" | "x" | "y" | "width" | "height" | "rotation" | "opacity" | "locked" | "lockAspect" | "shadow" | "type"> {
  return {
    name: p.label,
    title: p.title,
    subtitle: p.subtitle,
    layout: p.layout ?? "single",
    accentColor: p.accent,
    surfaceColor: p.surface ?? "#ffffff",
    textColor: "#111827",
    borderRadius: 16,
    spacing: 16,
    submitLabel: p.submitLabel,
    showNumbers: !!p.showNumbers,
    printLines: false,
    fontFamily: DEFAULT_FONT,
    fields: p.fields.map((f) => ({
      id: fieldId(),
      type: f.type,
      label: f.label ?? "",
      required: !!f.required,
      options: f.options ?? [],
      maxRating: f.maxRating ?? 5,
      width: f.width ?? "full",
      ...(f.placeholder ? { placeholder: f.placeholder } : {}),
      ...(f.helper ? { helper: f.helper } : {}),
    })),
  };
}

export function createForm(p: FormPreset, cx: number, cy: number, maxW = 1600, maxH = 900): FormElement {
  const model = formModel(p);
  const natural = formHeightFor(model, FORM_DESIGN_W);
  const s = Math.min(1, (maxH * 0.92) / natural, (maxW * 0.9) / FORM_DESIGN_W);
  const width = Math.round(FORM_DESIGN_W * s);
  const height = formHeightFor(model, width);
  return { ...elementBase(cx - width / 2, cy - height / 2, width, height), type: "form", lockAspect: true, ...model };
}

export const richTable = (id: string) => RICH_TABLES.find((t) => t.id === id);
export const sheetPreset = (id: string) => SHEET_PRESETS.find((p) => p.id === id);
export const formPreset = (id: string) => FORM_PRESETS.find((p) => p.id === id);
