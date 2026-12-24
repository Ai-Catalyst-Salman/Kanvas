import type { ChartData, ChartTypeName } from "./schema";
import { CHART_PALETTE } from "./chart";
import type { ChartPreset } from "./chartCatalog";

/**
 * Batch 11 (specs/parity/batch11-anim-3d-charts-frames-grids.md): the
 * expanded chart preset library: 42 presets in 6 groups covering 33 chart
 * types. A separate chunk, fetched only when Elements › Charts (or a search
 * that needs it, or inserting one of its presets) opens. Sample money values
 * are in rupees (₹ with Indian grouping). Plain data only.
 */

export type ChartGroup = "bar" | "line" | "pie" | "radial" | "business" | "kpi";

export const CHART_GROUPS: { id: ChartGroup; label: string }[] = [
  { id: "bar", label: "Bar & Column" },
  { id: "line", label: "Line & Area" },
  { id: "pie", label: "Pie & Donut" },
  { id: "radial", label: "Radial & Progress" },
  { id: "business", label: "Business & Analytics" },
  { id: "kpi", label: "KPI & Infographic" },
];

export interface PackChartPreset extends ChartPreset {
  group: ChartGroup;
}

const D = (labelHeader: string, series: string[], rows: [string, ...(number | null)[]][]): ChartData => ({
  labelHeader,
  series: series.map((name, k) => ({ name, color: CHART_PALETTE[k % CHART_PALETTE.length] })),
  rows: rows.map(([label, ...values]) => ({ label, values })),
});

const INR = { numberFormat: "currency_inr" as const };

const S = {
  sales: D("Month", ["Sales (₹)"], [["Jan", 125000], ["Feb", 142000], ["Mar", 138500], ["Apr", 167000], ["May", 181250], ["Jun", 204000]]),
  cities: D("City", ["Orders"], [["Mumbai", 420], ["Delhi", 380], ["Bengaluru", 350], ["Pune", 210], ["Jaipur", 160]]),
  quarters: D("Quarter", ["2024", "2025"], [["Q1", 32, 41], ["Q2", 38, 46], ["Q3", 35, 52], ["Q4", 44, 58]]),
  mix: D("Region", ["Online", "Retail", "Partners"], [["North", 42, 30, 18], ["South", 36, 34, 20], ["East", 24, 28, 22], ["West", 40, 22, 26]]),
  visits: D("Month", ["Website", "App", "Store"], [["Jan", 120, 80, 40], ["Feb", 135, 95, 42], ["Mar", 128, 110, 47], ["Apr", 150, 118, 52], ["May", 162, 131, 58], ["Jun", 171, 140, 61]]),
  users: D("Year", ["Active users (k)"], [["2020", 12], ["2021", 19], ["2022", 27], ["2023", 34], ["2024", 46], ["2025", 58]]),
  energy: D("Year", ["Solar", "Wind", "Hydro"], [["2021", 12, 18, 25], ["2022", 16, 21, 24], ["2023", 22, 25, 26], ["2024", 29, 28, 25], ["2025", 36, 31, 27]]),
  revenueMargin: D("Quarter", ["Revenue (₹ lakh)", "Margin (₹ lakh)"], [["Q1", 48, 12], ["Q2", 56, 15], ["Q3", 61, 18], ["Q4", 72, 22]]),
  budget: D("Category", ["Budget (₹)"], [["Venue", 250000], ["Catering", 180000], ["Décor", 95000], ["Photography", 60000], ["Music", 40000]]),
  share: D("Brand", ["Market share (%)"], [["Northwind", 38], ["Contoso", 27], ["Fabrikam", 18], ["Others", 17]]),
  gauge: { ...D("Metric", ["Score"], [["Satisfaction", 72], ["Remaining", 28]]), rows: [{ label: "Satisfaction", values: [72] }, { label: "Remaining", values: [28], color: "#e5e7eb" }] } as ChartData,
  seasons: D("Season", ["Bookings"], [["Spring", 34], ["Summer", 52], ["Monsoon", 18], ["Autumn", 41], ["Winter", 63], ["Festive", 88]]),
  nested: D("Channel", ["2025", "2024"], [["Direct", 44, 38], ["Referral", 26, 30], ["Social", 18, 20], ["Ads", 12, 12]]),
  course: D("Goal", ["Completion"], [["Course completion", 68]]),
  rings: D("Goal", ["Progress (%)"], [["Move", 82], ["Exercise", 64], ["Stand", 45]]),
  speed: D("Metric", ["Target achieved"], [["Monthly target", 76]]),
  oneBar: D("Goal", ["Raised"], [["Fundraiser goal", 62]]),
  goals: D("Team", ["Done (%)"], [["Design", 92], ["Engineering", 74], ["Marketing", 58], ["Sales", 41]]),
  picto: D("Stat", ["Share"], [["of guests RSVP'd", 73]]),
  pipeline: D("Stage", ["People"], [["Visitors", 12000], ["Sign-ups", 5400], ["Trials", 2100], ["Customers", 640]]),
  profit: D("Step", ["₹ lakh"], [["Revenue", 120], ["COGS", -48], ["Salaries", -30], ["Marketing", -12], ["Other", 6]]),
  skills: D("Skill", ["Alex", "Sam"], [["Design", 8, 6], ["Writing", 6, 9], ["Research", 7, 7], ["Coding", 9, 4], ["Speaking", 5, 8], ["Planning", 7, 6]]),
  heights: D("Person", ["Height (cm)", "Weight (kg)"], [["A", 152, 50], ["B", 160, 56], ["C", 165, 61], ["D", 170, 66], ["E", 174, 70], ["F", 178, 76], ["G", 183, 81], ["H", 188, 88]]),
  countries: D("Country", ["GDP per capita ($k)", "Life expectancy", "Population (m)"], [["Aland", 12, 71, 40], ["Borea", 25, 76, 12], ["Cyra", 38, 79, 65], ["Dunmor", 51, 82, 8], ["Esker", 9, 66, 110]]),
  slope: D("Product", ["2024", "2025"], [["Sarees", 42, 58], ["Kurtas", 36, 31], ["Jewellery", 28, 46], ["Footwear", 22, 25]]),
  heat: D("Day", ["9am", "12pm", "3pm", "6pm", "9pm"], [["Mon", 4, 9, 7, 12, 6], ["Tue", 5, 10, 8, 13, 7], ["Wed", 3, 8, 9, 15, 9], ["Thu", 6, 11, 10, 16, 8], ["Fri", 7, 12, 14, 20, 15]]),
  kpi: D("Month", ["Monthly revenue"], [["Jan", 98000], ["Feb", 104500], ["Mar", 101200], ["Apr", 112800], ["May", 118400], ["Jun", 125000]]),
  stats: D("Stat", ["Value"], [["Guests", 350], ["Vendors", 24], ["Days to go", 18]]),
  bullet: D("KPI", ["Actual", "Target"], [["Revenue", 78, 85], ["Profit", 62, 60], ["New customers", 48, 70]]),
  timeline: D("Milestone", ["Year"], [["Founded", 2018], ["Seed round", 2019], ["First 1k users", 2021], ["Series A", 2023], ["Pan-India", 2025]]),
  split: D("Group", ["People"], [["Bride's side", 180], ["Groom's side", 140]]),
  summary: D("Expense", ["Spent (₹)"], [["Venue", 250000], ["Food", 180000], ["Décor", 95000], ["Other", 60000]]),
};

const P = (id: string, group: ChartGroup, label: string, chartType: ChartTypeName, data: ChartData, style: ChartPreset["style"] = {}, keywords = ""): PackChartPreset => ({
  id: `b11-${id}`,
  group,
  category: group === "bar" ? "bar" : group === "line" ? "line" : group === "pie" ? "pie" : group === "business" ? "other" : "infographic",
  label,
  chartType,
  data,
  style,
  keywords,
});

export const PACK_CHART_PRESETS: PackChartPreset[] = [
  // Bar & Column (8)
  P("column", "bar", "Column", "bar", S.sales, { ...INR, rounded: 30 }, "vertical bar rupee sales"),
  P("horizontal", "bar", "Horizontal bar", "bar-horizontal", S.cities, { dataLabels: true, rounded: 40 }, "row city"),
  P("grouped-column", "bar", "Grouped column", "bar", S.quarters, { legend: true, legendPos: "top" }, "clustered compare"),
  P("grouped-horizontal", "bar", "Grouped horizontal", "bar-horizontal", S.quarters, { legend: true }, "clustered rows"),
  P("stacked-column", "bar", "Stacked column", "bar-stacked", S.mix, { legend: true }, "stack"),
  P("stacked-horizontal", "bar", "Stacked horizontal", "bar-horizontal-stacked", S.mix, { legend: true, spacing: 30 }, "stack rows"),
  P("stacked-100", "bar", "100% stacked", "bar-100", S.mix, { legend: true, dataLabels: true }, "percent share"),
  P("lollipop", "bar", "Lollipop", "lollipop", S.cities, { dataLabels: true }, "stick dot"),
  // Line & Area (7)
  P("line", "line", "Straight line", "line", S.users, {}, "trend"),
  P("line-smooth", "line", "Smooth line", "line", S.sales, { ...INR, smooth: true, markers: false }, "curve spline rupee"),
  P("line-multi", "line", "Multi-series line", "line", S.visits, { legend: true }, "lines compare"),
  P("area", "line", "Area", "area", S.users, { smooth: true }, "filled"),
  P("area-stacked", "line", "Stacked area", "area-stacked", S.energy, { legend: true }, "cumulative"),
  P("step", "line", "Step line", "line-step", S.users, { markers: false }, "staircase"),
  P("combo", "line", "Bar + line combo", "combo", S.revenueMargin, { legend: true }, "dual mixed"),
  // Pie & Donut (6)
  P("pie", "pie", "Pie", "pie", S.share, {}, "slices"),
  P("donut-kpi", "pie", "Donut with centre KPI", "donut", S.budget, { ...INR, xLabels: false, legend: true, legendPos: "right", centerLabel: "₹6.25 L" }, "doughnut total rupee"),
  P("ring-thin", "pie", "Thin ring", "donut", S.share, { donutHole: 86, xLabels: false, legend: true }, "ring"),
  P("semi-donut", "pie", "Semi-donut", "semi-donut", S.gauge, { xLabels: false, donutHole: 70 }, "half gauge"),
  P("polar", "pie", "Polar / rose", "polar", S.seasons, { dataLabels: true }, "nightingale coxcomb"),
  P("nested", "pie", "Nested donut", "donut-nested", S.nested, { legend: true, legendPos: "right", donutHole: 45 }, "double ring compare"),
  // Radial & Progress (6)
  P("progress-ring", "radial", "Progress ring", "progress-ring", S.course, { rounded: 100, donutHole: 78 }, "percent circle"),
  P("multi-ring", "radial", "Multi-ring gauge", "radial-progress", S.rings, { rounded: 100, dataLabels: true, legend: true, xLabels: false }, "activity rings"),
  P("speedometer", "radial", "Speedometer", "gauge", S.speed, { donutHole: 70 }, "dial needle meter"),
  P("progress-bar", "radial", "Single progress bar", "progress-bar", S.oneBar, { rounded: 100, dataLabels: true }, "pill"),
  P("goal-bars", "radial", "Multi-row goal bars", "progress-bar", S.goals, { rounded: 100, dataLabels: true }, "team progress"),
  P("pictogram", "radial", "Pictogram 10 × 10", "pictogram", S.picto, { dataLabels: true }, "dots waffle icons"),
  // Business & Analytics (7)
  P("funnel", "business", "Funnel", "funnel", S.pipeline, { dataLabels: true }, "conversion pipeline"),
  P("waterfall", "business", "Waterfall", "waterfall", S.profit, { dataLabels: true, numberFormat: "currency_inr" }, "bridge profit loss rupee"),
  P("radar", "business", "Radar", "radar", S.skills, { legend: true, yLabels: false }, "spider"),
  P("scatter", "business", "Scatter", "scatter", S.heights, {}, "points correlation"),
  P("bubble", "business", "Bubble", "bubble", S.countries, { dataLabels: true }, "bubbles size"),
  P("slope", "business", "Slope", "slope", S.slope, {}, "before after change"),
  P("heatmap", "business", "Heatmap", "heatmap", S.heat, { dataLabels: true, rounded: 30 }, "matrix intensity"),
  // KPI & Infographic (8)
  P("kpi", "kpi", "Big KPI + sparkline", "kpi", S.kpi, INR, "number metric rupee"),
  P("kpi-compact", "kpi", "Compact KPI", "kpi", S.users, { numberFormat: "compact" }, "number metric"),
  P("stat-row", "kpi", "3-stat row", "stat-row", S.stats, {}, "numbers facts"),
  P("bullet", "kpi", "Bullet", "bullet", S.bullet, { dataLabels: true }, "target actual"),
  P("timeline", "kpi", "Milestone timeline", "timeline", S.timeline, { dataLabels: true }, "history roadmap"),
  P("split-share", "kpi", "Split share card", "split-share", S.split, {}, "two parts percent"),
  P("donut-summary", "kpi", "Donut summary card", "donut", S.summary, { ...INR, xLabels: false, legend: true, legendPos: "right", donutHole: 72, centerLabel: "₹5.85 L", background: "#f8fafc" }, "card total rupee"),
  P("kpi-ring", "kpi", "Progress KPI ring", "progress-ring", S.picto, { rounded: 100, donutHole: 82 }, "percent metric"),
];

export const packChartPreset = (id: string) => PACK_CHART_PRESETS.find((p) => p.id === id);
