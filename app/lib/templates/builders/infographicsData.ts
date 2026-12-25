import type { Page } from "../../schema";
import { PACK as BUSINESS } from "../../threeD/pack-business";
import { PACK as SOCIAL } from "../../threeD/pack-social";
import { P, F, T, R, O, G, HL, pill, page, obj3d, png3d, chart, series, rows, table, stat, card } from "../primitives";

/** Batch 15 · Infographics & Data (6 studio templates). */

const b3d = (id: string) => BUSINESS.items.find((i) => i.id === `business-${id}`);
const s3d = (id: string) => SOCIAL.items.find((i) => i.id === `social-${id}`);
const A4W = 1240;

function financialReport(): Page[] {
  const p = P.oceanCorporate;
  const f = F.saas;
  const one = page("#ffffff", [
    R(0, 0, A4W, 360, "#0b2440"),
    T("FY 2026–27 · INVESTOR UPDATE", 90, 100, 900, { font: f.body, size: 22, weight: 800, ls: 6, color: p.accent2 }),
    T("Financial Growth\nReport", 90, 150, 900, { font: f.head, size: 76, weight: 800, lh: 1.05, color: "#ffffff" }),
    ...obj3d(b3d("growth-arrow"), 900, 80, 260),
    chart("stat-row", 90, 420, 1060, 260, { labelHeader: "KPI", series: series(["FY27", p.accent]), rows: [{ label: "Revenue (₹ Cr)", values: [212], color: "#0e5aa7" }, { label: "EBITDA margin %", values: [18.4], color: "#f2a541" }, { label: "Customers", values: [5240], color: "#0e5aa7" }] }, { textColor: p.ink, fontSize: 24 }),
    T("Revenue by quarter (₹ Cr)", 90, 740, 1060, { font: f.head, size: 32, weight: 800, color: p.ink }),
    chart("combo", 90, 800, 1060, 560, { labelHeader: "Quarter", series: series(["Revenue", p.accent], ["EBITDA", p.accent2]), rows: rows(["Q1", 41, 6.2], ["Q2", 48, 8.1], ["Q3", 57, 10.9], ["Q4", 66, 13.8]) }, { textColor: p.muted, legend: true, legendPos: "top", numberFormat: "currency_inr", rounded: 30, fontSize: 20 }),
    T("All figures audited by an independent statutory auditor. ₹ in crore unless stated.", 90, 1640, 1060, { font: f.body, size: 18, color: p.muted }),
  ], "Overview");
  const two = page("#ffffff", [
    T("Where growth came from", 90, 100, 1060, { font: f.head, size: 52, weight: 800, color: p.ink }),
    chart("donut", 90, 200, 520, 520, { labelHeader: "Segment", series: series(["Share", p.accent]), rows: [{ label: "Enterprise", values: [46], color: "#0e5aa7" }, { label: "Mid-market", values: [34], color: "#f2a541" }, { label: "SMB", values: [20], color: "#5a6f86" }] }, { textColor: p.ink, legend: true, legendPos: "bottom", dataLabels: true, dataLabelMode: "percent", centerLabel: "₹212 Cr", fontSize: 20 }),
    chart("waterfall", 660, 200, 490, 520, { labelHeader: "Bridge", series: series(["₹ Cr", p.accent]), rows: rows(["FY26", 148], ["New logos", 38], ["Expansion", 34], ["Churn", -8], ["FY27", 212]) }, { textColor: p.muted, fontSize: 18 }),
    table({ id: "fin-pl", label: "P&L summary", group: "invoices", keywords: "", accent: "#0b2440", zebra: true, total: true, widths: [1.6, 1, 1, 0.8], align: ["left", "right", "right", "right"], rows: [["₹ Cr", "FY26", "FY27", "YoY"], ["Revenue", "148.0", "212.0", "+43%"], ["Gross profit", "103.6", "152.6", "+47%"], ["EBITDA", "19.2", "39.0", "+103%"], ["Net profit", "8.4", "21.6", "+157%"], ["Cash & equivalents", "64.0", "92.5", "+45%"]] }, 90, 800, 1060, 520),
    ...stat(90, 1420, 330, "+43%", "revenue growth", p, f, { size: 72 }),
    ...stat(455, 1420, 330, "2.1×", "EBITDA", p, f, { size: 72, color: p.accent2 }),
    ...stat(820, 1420, 330, "118%", "net retention", p, f, { size: 72 }),
  ], "Breakdown");
  return [one, two];
}

function roadmap(): Page[] {
  const W = 1920;
  const H = 1080;
  const p = P.midnightNeon;
  const f = F.modern;
  const lanes = [["Q1 · Foundations", "SSO & audit logs", "Hindi + Tamil voice", "SOC 2 Type I"], ["Q2 · Scale", "Self-serve onboarding", "WhatsApp channel", "Analytics v2"], ["Q3 · Intelligence", "Agent copilots", "Sentiment alerts", "12 languages"], ["Q4 · Platform", "Public API", "Marketplace", "SOC 2 Type II"]];
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#0b0d1a", "#151935"], 90),
      T("PRODUCT ROADMAP 2027", 120, 90, 900, { font: f.body, size: 24, weight: 700, ls: 8, color: p.accent2 }),
      T("From pilot to platform", 120, 130, 1400, { font: f.head, size: 80, weight: 700, color: p.ink }),
      R(120, 330, 1680, 6, p.line, { cornerRadius: 3 }),
      R(120, 330, 760, 6, p.accent, { cornerRadius: 3 }),
      ...lanes.flatMap(([q, a, b, c], i) => [
        O(120 + i * 430 - 2, 312, 42, i < 2 ? p.accent : p.line, { stroke: p.bg, strokeWidth: 6 }),
        T(q, 120 + i * 430, 380, 400, { font: f.head, size: 34, weight: 700, color: i < 2 ? p.ink : p.muted }),
        ...[a, b, c].flatMap((t, j) => [R(120 + i * 430, 460 + j * 150, 390, 126, p.surface, { cornerRadius: 16, stroke: j === 0 && i === 1 ? p.accent2 : p.line, strokeWidth: 2 }), T(t, 150 + i * 430, 500 + j * 150, 340, { font: f.body, size: 26, weight: 600, color: p.ink })]),
      ]),
      pill(120, 950, 220, 56, p.accent, "Shipped", { size: 22, font: f.body }),
      pill(360, 950, 260, 56, p.surface, "In progress", { size: 22, font: f.body, color: p.ink, stroke: p.accent2 }),
      pill(640, 950, 220, 56, p.surface, "Planned", { size: 22, font: f.body, color: p.muted, stroke: p.line }),
    ], "Roadmap"),
  ];
}

function comparisonMatrix(): Page[] {
  const p = P.slateSaas;
  const f = F.saas;
  return [
    page(p.bg, [
      T("Which plan fits your team?", 80, 80, 920, { font: f.head, size: 64, weight: 800, lh: 1.1, color: p.ink }),
      T("Side-by-side comparison · prices per month, billed yearly", 80, 240, 920, { font: f.body, size: 26, color: p.muted }),
      table({ id: "compare-matrix", label: "Comparison matrix", group: "corporate", keywords: "", accent: "#2563eb", zebra: true, widths: [1.5, 1, 1, 1], align: ["left", "center", "center", "center"], rows: [["Feature", "Starter", "Growth", "Scale"], ["Price", "₹999", "₹2,999", "₹7,999"], ["Users", "3", "15", "Unlimited"], ["Payslips / month", "50", "500", "Unlimited"], ["GST & TDS filing", "—", "✓", "✓"], ["Multi-state PF / ESI", "—", "✓", "✓"], ["Custom approvals", "—", "—", "✓"], ["Dedicated manager", "—", "—", "✓"], ["Support", "Email", "Chat", "24×7 phone"]] }, 80, 320, 920, 820),
      pill(80, 1200, 460, 90, p.accent, "Start 14-day free trial", { size: 30, font: f.body }),
      T("No card needed", 580, 1225, 420, { font: f.body, size: 24, color: p.muted, align: "right" }),
    ], "Matrix"),
  ];
}

function processFlow(): Page[] {
  const W = 1414;
  const H = 2000;
  const p = P.coralRetail;
  const f = F.playful;
  const steps = [["Discover", "A 30-minute call to understand your goals, guests and budget."], ["Design", "Moodboards, floor plans and a line-item budget within 5 days."], ["Book", "Venue, vendors and travel locked with one advance payment."], ["Produce", "Rehearsals, run-of-show and a dedicated crew on the day."], ["Delight", "Photos within 48 hours and a debrief with real numbers."]];
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#fff1ec", "#ffe3d6"], 90),
      T("How we plan\nyour event", 100, 120, 1200, { font: f.head, size: 130, lh: 1, color: p.ink }),
      T("Five steps from first call to final photo.", 100, 420, 1200, { font: f.body, size: 40, color: p.muted }),
      R(197, 560, 6, 1280, p.accent, { opacity: 0.4 }),
      ...steps.flatMap(([h, b], i) => [
        O(130, 560 + i * 270, 140, i % 2 ? p.accent2 : p.accent),
        T(String(i + 1), 130, 588 + i * 270, 140, { font: f.head, size: 70, color: "#ffffff", align: "center" }),
        R(320, 560 + i * 270, 990, 210, "#ffffff", { cornerRadius: 28 }),
        T(h, 370, 590 + i * 270, 900, { font: f.head, size: 52, color: p.ink }),
        T(b, 370, 660 + i * 270, 900, { font: f.body, size: 30, lh: 1.4, color: p.muted }),
      ]),
      T("Lumière Events · lumiere-events.in", 100, 1900, 1200, { font: f.body, size: 28, weight: 700, color: p.accent }),
    ], "Process"),
  ];
}

function socialSnapshot(): Page[] {
  const W = 1920;
  const H = 1080;
  const p = P.indigoTech;
  const f = F.saas;
  return [
    page(p.bg, [
      G(0, 0, W, H, ["#0f1030", "#1b1d4a"], 135),
      T("SOCIAL ANALYTICS · MARCH 2027", 100, 70, 1000, { font: f.body, size: 22, weight: 800, ls: 6, color: p.accent2 }),
      T("@kaapiandco snapshot", 100, 110, 1200, { font: f.head, size: 64, weight: 800, color: p.ink }),
      ...obj3d(s3d("like"), 1660, 60, 180),
      ...[["Followers", [["Oct", 18], ["Nov", 21], ["Dec", 26], ["Jan", 29], ["Feb", 34], ["Mar", 41]]], ["Reach (K)", [["Oct", 120], ["Nov", 140], ["Dec", 210], ["Jan", 190], ["Feb", 260], ["Mar", 340]]], ["Engagement %", [["Oct", 3.1], ["Nov", 3.4], ["Dec", 4.2], ["Jan", 3.9], ["Feb", 4.8], ["Mar", 5.6]]]].map(([name, data], i) =>
        chart("kpi", 100 + i * 580, 230, 540, 300, { labelHeader: "Month", series: series([name as string, i === 1 ? p.accent2 : p.accent]), rows: (data as [string, number][]).map(([l, v]) => ({ label: l, values: [v] })) }, { textColor: p.ink, background: p.surface, fontSize: 22, centerLabel: i === 0 ? "41.2K" : undefined }),
      ),
      chart("bar", 100, 580, 1100, 420, { labelHeader: "Format", series: series(["Avg. reach (K)", p.accent], ["Saves", p.accent2]), rows: rows(["Reels", 48, 12], ["Carousels", 31, 18], ["Stories", 22, 3], ["Static", 14, 4]) }, { textColor: p.muted, legend: true, legendPos: "top", rounded: 40, fontSize: 20, background: p.surface }),
      chart("donut", 1260, 580, 560, 420, { labelHeader: "Audience", series: series(["Share", p.accent]), rows: [{ label: "Bengaluru", values: [54], color: "#6366f1" }, { label: "Mumbai", values: [18], color: "#f472b6" }, { label: "Pune", values: [12], color: "#22d3ee" }, { label: "Other", values: [16], color: "#a7abd6" }] }, { textColor: p.ink, legend: true, legendPos: "right", dataLabels: true, dataLabelMode: "percent", fontSize: 18, background: p.surface }),
    ], "Snapshot"),
  ];
}

function surveyDashboard(): Page[] {
  const p = P.sage;
  const f = F.serifSans;
  const one = page(p.bg, [
    T("EMPLOYEE PULSE SURVEY · Q1 2027", 120, 80, 1200, { font: f.body, size: 22, weight: 800, ls: 6, color: p.accent }),
    T("Survey insights", 120, 120, 1200, { font: f.head, size: 80, weight: 600, color: p.ink }),
    png3d("draf-note", 1600, 60, 200),
    chart("stat-row", 120, 280, 1680, 240, { labelHeader: "Metric", series: series(["Q1", p.accent]), rows: [{ label: "Responses", values: [842], color: "#6b8f71" }, { label: "Response rate %", values: [87], color: "#c9a66b" }, { label: "eNPS", values: [42], color: "#6b8f71" }, { label: "Questions", values: [24], color: "#c9a66b" }] }, { textColor: p.ink, fontSize: 24 }),
    chart("bar-horizontal-stacked", 120, 580, 1100, 420, { labelHeader: "Statement", series: series(["Agree", "#6b8f71"], ["Neutral", "#d3dccf"], ["Disagree", "#c9a66b"]), rows: rows(["I see a future here", 72, 18, 10], ["My manager supports me", 81, 12, 7], ["Workload is fair", 54, 26, 20], ["I’d recommend us", 68, 20, 12]) }, { textColor: p.ink, legend: true, legendPos: "top", fontSize: 20 }),
    chart("gauge", 1300, 600, 500, 380, { labelHeader: "Score", series: series(["Engagement", p.accent]), rows: rows(["Engagement", 76]) }, { textColor: p.ink, progressMax: 100, centerLabel: "76 / 100", fontSize: 22 }),
  ], "Overview");
  const two = page(p.bg, [
    T("What people told us", 120, 90, 1200, { font: f.head, size: 72, weight: 600, color: p.ink }),
    chart("radar", 120, 220, 760, 640, { labelHeader: "Theme", series: series(["2027", p.accent], ["2026", p.accent2]), rows: rows(["Growth", 74, 61], ["Pay", 58, 55], ["Culture", 82, 76], ["Tools", 69, 52], ["Wellbeing", 63, 58], ["Leadership", 71, 64]) }, { textColor: p.ink, legend: true, legendPos: "bottom", fontSize: 20 }),
    ...card(960, 220, 840, 200, p, f, "“Hybrid days work. Keep them.”", "Most common comment · 214 mentions", { fill: p.surface }),
    ...card(960, 450, 840, 200, p, f, "“Clearer growth paths, please.”", "Top request · 167 mentions", { fill: p.surface }),
    ...card(960, 680, 840, 200, p, f, "“Fewer meetings on Fridays.”", "Quick win · 98 mentions", { fill: p.surface }),
    HL(120, 940, 1680, p.line),
    T("Next steps: career framework by June · Meeting-free Friday afternoons from April · Re-survey in July", 120, 970, 1680, { font: f.body, size: 26, color: p.muted }),
  ], "Themes");
  return [one, two];
}

export const BUILDERS: Record<string, () => Page[]> = {
  "financial-growth-report": financialReport,
  "product-roadmap": roadmap,
  "comparison-matrix": comparisonMatrix,
  "five-step-process": processFlow,
  "social-analytics-snapshot": socialSnapshot,
  "survey-insights-dashboard": surveyDashboard,
};

