/**
 * Batch 4E-1: original vector graphics library for Elements › Graphics and
 * Stickers. Every artwork here is drawn for Easel (clean-room, no third-party
 * assets). Colours are plain hex fills / strokes so each distinct colour is a
 * palette slot the user can retint (lib/svgPalette). Markup is still run
 * through DOMPurify (sanitizeSvg) on insert and at render.
 */
import type { AnimationKindName } from "./schema";

export const GRAPHIC_CATEGORIES = [
  { id: "illustrations", label: "Illustrations" },
  { id: "badges", label: "Badges" },
  { id: "arrows", label: "Arrows" },
  { id: "ribbons", label: "Ribbons" },
  { id: "dividers", label: "Dividers" },
  { id: "decorative", label: "Decorative" },
] as const;

export type GraphicCategory = (typeof GRAPHIC_CATEGORIES)[number]["id"];

export interface Graphic {
  id: string;
  name: string;
  category: GraphicCategory;
  tags: string;
  /** viewBox width / height (drives the inserted aspect ratio). */
  w: number;
  h: number;
  /** Inner SVG content (no root element). */
  body: string;
}

export interface Sticker {
  id: string;
  name: string;
  tags: string;
  w: number;
  h: number;
  body: string;
  /** Element animation applied on insert (plays in Present / view / GIF). */
  animation: AnimationKindName;
}

const G = (id: string, name: string, category: GraphicCategory, tags: string, w: number, h: number, body: string): Graphic => ({ id, name, category, tags, w, h, body });

export const GRAPHICS: Graphic[] = [
  // ---------------------------------------------------------------- illustrations
  G("sunrise-hills", "Sunrise hills", "illustrations", "landscape sun mountain nature outdoor", 100, 100,
    '<circle cx="50" cy="52" r="46" fill="#fde68a"/><circle cx="50" cy="44" r="14" fill="#f97316"/><path d="M4 70 Q28 44 52 70 T100 66 V100 H0 V70Z" fill="#22c55e"/><path d="M0 80 Q30 62 60 82 T100 78 V100 H0Z" fill="#15803d"/>'),
  G("potted-plant", "Potted plant", "illustrations", "plant leaf pot home nature green", 100, 100,
    '<path d="M50 62 C30 58 22 40 26 22 C40 26 50 40 50 62Z" fill="#22c55e"/><path d="M50 62 C70 58 78 40 74 22 C60 26 50 40 50 62Z" fill="#16a34a"/><path d="M50 64 C46 46 48 30 50 14 C52 30 54 46 50 64Z" fill="#4ade80"/><path d="M30 62 H70 L64 94 H36Z" fill="#ea580c"/><rect x="27" y="58" width="46" height="9" rx="3" fill="#c2410c"/>'),
  G("coffee-cup", "Coffee cup", "illustrations", "coffee cafe drink mug cup morning", 100, 100,
    '<path d="M38 10 C34 16 42 20 38 28 M52 10 C48 16 56 20 52 28" fill="none" stroke="#a8a29e" stroke-width="4" stroke-linecap="round"/><path d="M20 36 H72 V70 A18 18 0 0 1 54 88 H38 A18 18 0 0 1 20 70Z" fill="#7c3aed"/><path d="M72 44 H78 A10 10 0 0 1 78 66 H72" fill="none" stroke="#7c3aed" stroke-width="6"/><rect x="20" y="36" width="52" height="8" fill="#a78bfa"/><ellipse cx="46" cy="92" rx="34" ry="5" fill="#e7e5e4"/>'),
  G("rocket", "Rocket", "illustrations", "rocket launch space startup growth", 100, 100,
    '<path d="M50 6 C68 20 72 46 64 70 H36 C28 46 32 20 50 6Z" fill="#e5e7eb"/><circle cx="50" cy="38" r="9" fill="#38bdf8"/><path d="M36 54 L22 72 L36 70Z M64 54 L78 72 L64 70Z" fill="#ef4444"/><path d="M40 70 H60 L56 80 H44Z" fill="#6b7280"/><path d="M44 80 Q50 100 56 80Z" fill="#f59e0b"/>'),
  G("light-bulb", "Light bulb", "illustrations", "idea bulb light think creative", 100, 100,
    '<path d="M50 8 A28 28 0 0 1 66 59 V70 H34 V59 A28 28 0 0 1 50 8Z" fill="#facc15"/><path d="M42 40 L50 50 L58 40" fill="none" stroke="#ca8a04" stroke-width="3" stroke-linejoin="round"/><rect x="36" y="70" width="28" height="7" rx="2" fill="#9ca3af"/><rect x="38" y="79" width="24" height="7" rx="2" fill="#6b7280"/><rect x="43" y="88" width="14" height="5" rx="2" fill="#4b5563"/>'),
  G("rain-cloud", "Rain cloud", "illustrations", "weather cloud rain sky", 100, 100,
    '<path d="M26 62 A16 16 0 0 1 28 30 A22 22 0 0 1 70 26 A18 18 0 0 1 76 62Z" fill="#93c5fd"/><path d="M34 70 L30 82 M50 70 L46 86 M66 70 L62 82" stroke="#2563eb" stroke-width="5" stroke-linecap="round"/>'),

  // ---------------------------------------------------------------- badges
  G("star-badge", "Star badge", "badges", "badge star award best quality", 100, 100,
    '<circle cx="50" cy="50" r="46" fill="#1d4ed8"/><circle cx="50" cy="50" r="38" fill="none" stroke="#fde047" stroke-width="3" stroke-dasharray="4 4"/><path d="M50 26 L57 42 L74 43 L61 54 L65 71 L50 62 L35 71 L39 54 L26 43 L43 42Z" fill="#fde047"/>'),
  G("shield-badge", "Shield badge", "badges", "shield security safe protect badge", 100, 100,
    '<path d="M50 6 L86 18 V48 C86 72 70 88 50 96 C30 88 14 72 14 48 V18Z" fill="#059669"/><path d="M50 16 L76 25 V48 C76 66 65 78 50 85Z" fill="#10b981"/><path d="M34 50 L46 62 L68 38" fill="none" stroke="#ffffff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>'),
  G("rosette", "Rosette", "badges", "award prize winner rosette ribbon medal", 100, 100,
    '<path d="M36 56 L24 96 L38 88 L46 98 L52 62Z M64 56 L76 96 L62 88 L54 98 L48 62Z" fill="#dc2626"/><circle cx="50" cy="40" r="34" fill="#f59e0b"/><circle cx="50" cy="40" r="25" fill="#fbbf24"/><circle cx="50" cy="40" r="16" fill="#fef3c7"/>'),
  G("seal", "Starburst seal", "badges", "seal burst sale offer sticker badge", 100, 100,
    '<path d="M50 2 L58 14 L72 8 L74 23 L89 24 L84 38 L97 46 L86 56 L94 70 L79 73 L77 88 L63 83 L54 96 L45 84 L31 91 L27 76 L12 74 L18 60 L5 50 L17 41 L11 27 L26 25 L28 10 L42 16Z" fill="#e11d48"/><circle cx="50" cy="50" r="28" fill="#fff1f2"/><circle cx="50" cy="50" r="22" fill="none" stroke="#e11d48" stroke-width="3"/>'),
  G("check-badge", "Check badge", "badges", "check verified done tick approved", 100, 100,
    '<path d="M50 4 L61 12 L75 10 L80 23 L93 30 L89 44 L96 56 L86 66 L86 80 L72 83 L63 94 L50 88 L37 94 L28 83 L14 80 L14 66 L4 56 L11 44 L7 30 L20 23 L25 10 L39 12Z" fill="#7c3aed"/><path d="M31 51 L45 65 L70 38" fill="none" stroke="#ffffff" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>'),
  G("heart-badge", "Heart badge", "badges", "heart love like favourite badge", 100, 100,
    '<circle cx="50" cy="50" r="46" fill="#fce7f3"/><path d="M50 78 C20 58 18 36 32 28 C42 22 50 30 50 36 C50 30 58 22 68 28 C82 36 80 58 50 78Z" fill="#db2777"/>'),

  // ---------------------------------------------------------------- arrows
  G("bold-arrow", "Bold arrow", "arrows", "arrow right next direction point", 100, 60,
    '<path d="M4 20 H60 V4 L96 30 L60 56 V40 H4Z" fill="#2563eb"/>'),
  G("curved-arrow", "Curved arrow", "arrows", "arrow curve turn bend direction", 100, 100,
    '<path d="M16 84 C16 40 40 22 72 22" fill="none" stroke="#0f172a" stroke-width="8" stroke-linecap="round"/><path d="M62 6 L88 22 L62 38Z" fill="#0f172a"/>'),
  G("sketch-arrow", "Sketch arrow", "arrows", "hand drawn sketch doodle arrow loop squiggle", 100, 100,
    '<path d="M10 80 C30 86 44 70 36 58 C28 46 12 60 24 70 C40 82 70 62 84 30" fill="none" stroke="#f43f5e" stroke-width="4.5" stroke-linecap="round"/><path d="M70 30 L85 28 L88 43" fill="none" stroke="#f43f5e" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/>'),
  G("cycle-arrows", "Cycle arrows", "arrows", "refresh cycle loop repeat recycle process", 100, 100,
    '<path d="M80 42 A32 32 0 0 0 22 34" fill="none" stroke="#16a34a" stroke-width="9"/><path d="M12 22 L24 46 L38 26Z" fill="#16a34a"/><path d="M20 58 A32 32 0 0 0 78 66" fill="none" stroke="#0d9488" stroke-width="9"/><path d="M88 78 L76 54 L62 74Z" fill="#0d9488"/>'),
  G("double-arrow", "Double arrow", "arrows", "arrow both ways swap exchange left right", 100, 40,
    '<path d="M2 20 L22 4 V13 H78 V4 L98 20 L78 36 V27 H22 V36Z" fill="#9333ea"/>'),
  G("chevrons", "Chevrons", "arrows", "chevron fast forward next arrows", 100, 50,
    '<path d="M6 4 H26 L46 25 L26 46 H6 L26 25Z" fill="#fb923c"/><path d="M36 4 H56 L76 25 L56 46 H36 L56 25Z" fill="#f97316"/><path d="M66 4 H76 L96 25 L76 46 H66 L86 25Z" fill="#ea580c"/>'),

  // ---------------------------------------------------------------- ribbons
  G("banner-ribbon", "Banner ribbon", "ribbons", "banner ribbon title label heading", 200, 70,
    '<path d="M0 22 H30 V60 H0 L12 41Z" fill="#b91c1c"/><path d="M200 22 H170 V60 H200 L188 41Z" fill="#b91c1c"/><path d="M30 60 L40 50 V60Z M170 60 L160 50 V60Z" fill="#7f1d1d"/><rect x="20" y="10" width="160" height="40" fill="#ef4444"/>'),
  G("scroll-banner", "Scroll banner", "ribbons", "scroll parchment banner vintage", 200, 70,
    '<rect x="24" y="12" width="152" height="46" fill="#fef3c7"/><path d="M24 12 A10 10 0 0 0 24 32 H34 V12Z M176 38 A10 10 0 0 1 176 58 H166 V38Z" fill="#fcd34d"/><rect x="14" y="12" width="10" height="46" rx="5" fill="#d97706"/><rect x="176" y="12" width="10" height="46" rx="5" fill="#d97706"/>'),
  G("corner-ribbon", "Corner ribbon", "ribbons", "corner ribbon sash new sale", 100, 100,
    '<path d="M30 0 H58 L100 42 V70Z" fill="#0ea5e9"/><path d="M30 0 L22 0 L30 8Z M100 70 V78 L92 70Z" fill="#0369a1"/>'),
  G("wave-ribbon", "Wave ribbon", "ribbons", "wavy ribbon flowing banner", 200, 70,
    '<path d="M4 30 C40 6 70 54 100 30 C130 6 160 54 196 30 V50 C160 74 130 26 100 50 C70 74 40 26 4 50Z" fill="#8b5cf6"/><path d="M4 30 C40 6 70 54 100 30 C130 6 160 54 196 30 V36 C160 60 130 12 100 36 C70 60 40 12 4 36Z" fill="#c4b5fd"/>'),
  G("tag-ribbon", "Tag", "ribbons", "tag label price sale", 120, 70,
    '<path d="M4 8 H88 L116 35 L88 62 H4Z" fill="#14b8a6"/><circle cx="88" cy="35" r="6" fill="#f0fdfa"/>'),
  G("bookmark", "Bookmark", "ribbons", "bookmark save ribbon flag", 60, 100,
    '<path d="M6 0 H54 V96 L30 74 L6 96Z" fill="#f43f5e"/><path d="M6 0 H54 V12 H6Z" fill="#be123c"/>'),

  // ---------------------------------------------------------------- dividers
  G("wave-divider", "Wave divider", "dividers", "divider wave line separator", 200, 30,
    '<path d="M0 15 C16 0 34 30 50 15 S84 0 100 15 S134 30 150 15 S184 0 200 15" fill="none" stroke="#0ea5e9" stroke-width="4" stroke-linecap="round"/>'),
  G("dot-divider", "Dot divider", "dividers", "divider dots dotted separator", 200, 20,
    '<circle cx="10" cy="10" r="4" fill="#64748b"/><circle cx="40" cy="10" r="4" fill="#64748b"/><circle cx="70" cy="10" r="4" fill="#64748b"/><circle cx="100" cy="10" r="7" fill="#f59e0b"/><circle cx="130" cy="10" r="4" fill="#64748b"/><circle cx="160" cy="10" r="4" fill="#64748b"/><circle cx="190" cy="10" r="4" fill="#64748b"/>'),
  G("leaf-flourish", "Leaf flourish", "dividers", "divider flourish leaf floral elegant", 200, 40,
    '<path d="M4 20 H80 M120 20 H196" stroke="#166534" stroke-width="2.5" stroke-linecap="round"/><path d="M100 20 C90 6 84 6 80 20 C84 34 90 34 100 20Z M100 20 C110 6 116 6 120 20 C116 34 110 34 100 20Z" fill="#22c55e"/><circle cx="100" cy="20" r="4" fill="#166534"/>'),
  G("zigzag-divider", "Zigzag divider", "dividers", "divider zigzag zig zag line", 200, 24,
    '<path d="M2 18 L14 6 L26 18 L38 6 L50 18 L62 6 L74 18 L86 6 L98 18 L110 6 L122 18 L134 6 L146 18 L158 6 L170 18 L182 6 L194 18" fill="none" stroke="#ec4899" stroke-width="3.5" stroke-linejoin="round" stroke-linecap="round"/>'),
  G("diamond-rule", "Diamond rule", "dividers", "divider diamond rule line classic", 200, 24,
    '<path d="M4 12 H84 M116 12 H196" stroke="#1f2937" stroke-width="2"/><path d="M100 2 L110 12 L100 22 L90 12Z" fill="#1f2937"/><path d="M84 12 L88 8 L92 12 L88 16Z M108 12 L112 8 L116 12 L112 16Z" fill="#9ca3af"/>'),
  G("double-rule", "Double rule", "dividers", "divider double line rule", 200, 20,
    '<rect x="0" y="5" width="200" height="3" fill="#7c3aed"/><rect x="0" y="12" width="200" height="1.5" fill="#c4b5fd"/>'),

  // ---------------------------------------------------------------- decorative
  G("blob", "Organic blob", "decorative", "blob shape organic abstract background", 100, 100,
    '<path d="M52 6 C74 6 94 22 92 46 C90 70 76 94 50 94 C26 94 8 76 8 52 C8 26 30 6 52 6Z" fill="#a5f3fc"/><path d="M60 22 C76 26 82 44 74 58 C66 72 46 76 34 64 C22 52 28 30 42 24 C48 21 54 20 60 22Z" fill="#22d3ee"/>'),
  G("sparkles", "Sparkles", "decorative", "sparkle shine star twinkle magic", 100, 100,
    '<path d="M40 10 C43 32 48 37 70 40 C48 43 43 48 40 70 C37 48 32 43 10 40 C32 37 37 32 40 10Z" fill="#facc15"/><path d="M76 56 C78 68 80 70 92 72 C80 74 78 76 76 88 C74 76 72 74 60 72 C72 70 74 68 76 56Z" fill="#fb923c"/><path d="M74 8 C75 15 77 17 84 18 C77 19 75 21 74 28 C73 21 71 19 64 18 C71 17 73 15 74 8Z" fill="#fde047"/>'),
  G("confetti", "Confetti", "decorative", "confetti party celebrate festive", 100, 100,
    '<rect x="12" y="14" width="10" height="5" rx="2" transform="rotate(30 17 16)" fill="#ef4444"/><rect x="62" y="10" width="10" height="5" rx="2" transform="rotate(-20 67 12)" fill="#3b82f6"/><circle cx="40" cy="30" r="4" fill="#facc15"/><rect x="80" y="40" width="10" height="5" rx="2" transform="rotate(60 85 42)" fill="#22c55e"/><circle cx="20" cy="60" r="4" fill="#a855f7"/><rect x="46" y="62" width="10" height="5" rx="2" transform="rotate(-40 51 64)" fill="#f97316"/><circle cx="78" cy="80" r="4" fill="#ef4444"/><rect x="24" y="84" width="10" height="5" rx="2" transform="rotate(15 29 86)" fill="#3b82f6"/><circle cx="58" cy="40" r="3" fill="#22c55e"/>'),
  G("flower", "Flower", "decorative", "flower floral bloom petal spring", 100, 100,
    '<g fill="#f472b6"><ellipse cx="50" cy="24" rx="14" ry="20"/><ellipse cx="50" cy="76" rx="14" ry="20"/><ellipse cx="24" cy="50" rx="20" ry="14"/><ellipse cx="76" cy="50" rx="20" ry="14"/></g><g fill="#f9a8d4"><ellipse cx="32" cy="32" rx="12" ry="16" transform="rotate(-45 32 32)"/><ellipse cx="68" cy="68" rx="12" ry="16" transform="rotate(-45 68 68)"/><ellipse cx="68" cy="32" rx="12" ry="16" transform="rotate(45 68 32)"/><ellipse cx="32" cy="68" rx="12" ry="16" transform="rotate(45 32 68)"/></g><circle cx="50" cy="50" r="12" fill="#facc15"/>'),
  G("leaf-sprig", "Leaf sprig", "decorative", "leaf sprig branch botanical plant", 100, 100,
    '<path d="M20 90 C40 64 58 40 82 12" fill="none" stroke="#3f6212" stroke-width="3" stroke-linecap="round"/><path d="M36 70 C22 66 18 54 22 46 C32 50 38 60 36 70Z M50 52 C36 48 32 36 36 28 C46 32 52 42 50 52Z M64 34 C52 28 50 18 54 10 C62 16 66 24 64 34Z" fill="#65a30d"/><path d="M40 68 C50 74 62 72 68 64 C60 58 48 60 40 68Z M54 50 C64 56 76 54 82 46 C74 40 62 42 54 50Z" fill="#84cc16"/>'),
  G("ring-cluster", "Ring cluster", "decorative", "circles rings abstract geometric pattern", 100, 100,
    '<circle cx="36" cy="40" r="26" fill="none" stroke="#6366f1" stroke-width="6"/><circle cx="64" cy="58" r="22" fill="#fda4af"/><circle cx="70" cy="26" r="10" fill="#fbbf24"/><circle cx="28" cy="78" r="8" fill="#34d399"/>'),
];

const S = (id: string, name: string, tags: string, w: number, h: number, animation: AnimationKindName, body: string): Sticker => ({ id, name, tags, w, h, animation, body });

/** Animated stickers: original artwork + an entrance/exit animation. */
export const STICKERS: Sticker[] = [
  S("pop-heart", "Pop heart", "heart love like", 100, 100, "pop",
    '<path d="M50 88 C14 64 8 36 26 24 C38 16 50 26 50 34 C50 26 62 16 74 24 C92 36 86 64 50 88Z" fill="#ef4444"/><path d="M30 34 C32 28 38 26 42 28" fill="none" stroke="#fecaca" stroke-width="5" stroke-linecap="round"/>'),
  S("party-popper", "Party popper", "party celebrate confetti", 100, 100, "pop",
    '<path d="M10 92 L34 30 L72 68Z" fill="#f59e0b"/><path d="M18 72 L48 86 M24 56 L60 74" stroke="#b45309" stroke-width="4"/><circle cx="64" cy="20" r="5" fill="#ec4899"/><circle cx="84" cy="40" r="5" fill="#3b82f6"/><path d="M50 12 L54 26 M78 14 L70 26 M90 60 L76 56" stroke="#22c55e" stroke-width="5" stroke-linecap="round"/>'),
  S("balloon", "Balloon", "balloon party birthday float", 80, 100, "drift",
    '<ellipse cx="40" cy="36" rx="30" ry="34" fill="#8b5cf6"/><path d="M36 70 L44 70 L40 76Z" fill="#6d28d9"/><path d="M40 76 C34 84 46 90 40 98" fill="none" stroke="#6b7280" stroke-width="2"/><ellipse cx="30" cy="24" rx="7" ry="11" fill="#c4b5fd"/>'),
  S("lightning", "Lightning bolt", "lightning bolt energy power flash", 70, 100, "tumble",
    '<path d="M42 2 L6 58 H32 L24 98 L64 38 H38Z" fill="#facc15"/><path d="M42 2 L6 58 H18Z" fill="#fde68a"/>'),
  S("smiley", "Smiley", "smile happy face emoji", 100, 100, "pop",
    '<circle cx="50" cy="50" r="44" fill="#fde047"/><circle cx="35" cy="40" r="6" fill="#1f2937"/><circle cx="65" cy="40" r="6" fill="#1f2937"/><path d="M28 58 Q50 82 72 58" fill="none" stroke="#1f2937" stroke-width="6" stroke-linecap="round"/>'),
  S("flame", "Flame", "fire flame hot trending", 80, 100, "breathe",
    '<path d="M40 4 C56 24 74 40 70 66 C66 88 52 96 40 96 C26 96 12 86 10 66 C8 48 22 38 24 22 C34 32 36 42 34 50 C44 40 46 22 40 4Z" fill="#f97316"/><path d="M40 52 C50 62 56 72 52 82 C48 92 32 92 28 82 C24 72 34 66 40 52Z" fill="#fde047"/>'),
  S("rainbow", "Rainbow", "rainbow colour happy weather", 120, 70, "wipe",
    '<path d="M8 66 A52 52 0 0 1 112 66" fill="none" stroke="#ef4444" stroke-width="10"/><path d="M18 66 A42 42 0 0 1 102 66" fill="none" stroke="#f59e0b" stroke-width="10"/><path d="M28 66 A32 32 0 0 1 92 66" fill="none" stroke="#22c55e" stroke-width="10"/><path d="M38 66 A22 22 0 0 1 82 66" fill="none" stroke="#3b82f6" stroke-width="10"/>'),
  S("twinkle-star", "Twinkle star", "star shine sparkle twinkle", 100, 100, "breathe",
    '<path d="M50 4 L62 36 L96 38 L70 60 L78 94 L50 76 L22 94 L30 60 L4 38 L38 36Z" fill="#fbbf24"/><path d="M50 22 L56 40 L74 41 L60 52" fill="none" stroke="#fef3c7" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>'),
];

/** Standalone SVG document for an artwork. */
export function graphicMarkup(g: { w: number; h: number; body: string }): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${g.w} ${g.h}">${g.body}</svg>`;
}

function matches(q: string, text: string) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const hay = text.toLowerCase();
  return terms.every((t) => hay.includes(t));
}

export function searchGraphics(q: string, list: Graphic[] = GRAPHICS): Graphic[] {
  if (!q.trim()) return list;
  return list.filter((g) => matches(q, `${g.name} ${g.tags} ${g.category} graphic illustration vector`));
}

export function searchStickers(q: string, list: Sticker[] = STICKERS): Sticker[] {
  if (!q.trim()) return list;
  return list.filter((s) => matches(q, `${s.name} ${s.tags} sticker animated animation ${s.animation}`));
}
