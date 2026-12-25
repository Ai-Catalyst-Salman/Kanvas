/**
 * Batch 15: studio palettes and font pairings. Plain data, shared by the
 * lazily imported template builders and the lazily imported metadata index
 * (so card swatches and Brand Kit mapping use exactly the builders' colours).
 */

export interface Pal {
  /** Page background. */
  bg: string;
  /** Cards / panels. */
  surface: string;
  /** Main text. */
  ink: string;
  /** Secondary text. */
  muted: string;
  /** Primary accent (Brand Kit style maps this to the brand colour). */
  accent: string;
  /** Secondary accent. */
  accent2: string;
  /** Hairlines and dividers. */
  line: string;
}

const pal = (bg: string, surface: string, ink: string, muted: string, accent: string, accent2: string, line: string): Pal => ({ bg, surface, ink, muted, accent, accent2, line });

/** Studio palettes (each a cohesive art direction, not a two-colour swap). */
export const P = {
  onyxGold: pal("#111014", "#1c1a20", "#f5efe4", "#a39e94", "#c9a96e", "#8c6a3a", "#3a342c"),
  ivoryEditorial: pal("#f7f2ea", "#ffffff", "#1d1b18", "#6f675c", "#b0532f", "#2f4a3a", "#d9cfc0"),
  ivoryGold: pal("#f7f2ea", "#ffffff", "#1d1b18", "#6f675c", "#b08d4a", "#2f4a3a", "#d9cfc0"),
  royalMaroon: pal("#4a0e1c", "#5e1426", "#fbefd9", "#e3c79c", "#d4a64a", "#f0d48a", "#7a2a3a"),
  emeraldJewel: pal("#0d3b33", "#114a40", "#f4ecd8", "#b9cdbf", "#d6b25e", "#e07a5f", "#24594e"),
  marigold: pal("#fff6e5", "#ffffff", "#3b1d0a", "#8a5a33", "#f29f05", "#d9480f", "#f1d9b5"),
  blush: pal("#fbefea", "#ffffff", "#3d2328", "#8e6a6f", "#c8737f", "#a3916a", "#efd5d0"),
  sage: pal("#eef1ea", "#ffffff", "#24302a", "#66756b", "#6b8f71", "#c9a66b", "#d3dccf"),
  midnightNeon: pal("#0b0d1a", "#151935", "#f8fafc", "#a5adcb", "#7c5cff", "#22d3ee", "#262c52"),
  slateSaas: pal("#f8fafc", "#ffffff", "#0f172a", "#64748b", "#2563eb", "#14b8a6", "#e2e8f0"),
  indigoTech: pal("#0f1030", "#1b1d4a", "#eef0ff", "#a7abd6", "#6366f1", "#f472b6", "#2c2f66"),
  coralRetail: pal("#fff1ec", "#ffffff", "#2a1612", "#7d5a52", "#ff5a36", "#ffb000", "#ffd9cc"),
  sunsetRetail: pal("#1f0f2e", "#2c1642", "#fff4e8", "#d8b9d0", "#ff7a59", "#ffd166", "#45285e"),
  oceanCorporate: pal("#f3f7fb", "#ffffff", "#0b2440", "#5a6f86", "#0e5aa7", "#f2a541", "#dbe5ef"),
  forest: pal("#14261d", "#1d3429", "#eef3e8", "#a9bba9", "#9ccf7e", "#e8c468", "#2c4a3a"),
  lavender: pal("#f3effa", "#ffffff", "#2a2140", "#6d6386", "#7b5ea7", "#e09fb7", "#ded5ee"),
  monoInk: pal("#ffffff", "#f4f4f5", "#09090b", "#52525b", "#09090b", "#ef4444", "#e4e4e7"),
  terracotta: pal("#f4e9dd", "#fffaf3", "#3a2318", "#80604f", "#c0603d", "#4f6d5a", "#e3cfbb"),
  peacock: pal("#06343f", "#0a4654", "#f3fbf9", "#a6cfcc", "#14b8a6", "#e9b949", "#16586a"),
  festiveRed: pal("#7a0f12", "#8f1a1d", "#fff4dc", "#f2c9a0", "#f6c453", "#ff8a3d", "#a3302f"),
  charcoalCitrus: pal("#1a1a1a", "#262626", "#fafafa", "#a3a3a3", "#d9f99d", "#facc15", "#3a3a3a"),
} satisfies Record<string, Pal>;
export type PalName = keyof typeof P;

/** Curated pairings: heading + body (all in the bundled set or the Google Fonts manifest). */
export const F = {
  luxe: { head: "Cormorant Garamond", body: "Montserrat" },
  editorial: { head: "Playfair Display", body: "Inter" },
  royal: { head: "Cinzel", body: "Cormorant Garamond" },
  script: { head: "Great Vibes", body: "Cormorant Garamond" },
  modern: { head: "Space Grotesk", body: "Inter" },
  saas: { head: "Manrope", body: "Inter" },
  poster: { head: "Bebas Neue", body: "Outfit" },
  retro: { head: "Abril Fatface", body: "Josefin Sans" },
  playful: { head: "Righteous", body: "Outfit" },
  classic: { head: "DM Serif Display", body: "Lora" },
  tech: { head: "Space Grotesk", body: "JetBrains Mono" },
  fashion: { head: "Italiana", body: "Josefin Sans" },
  festive: { head: "Yeseva One", body: "Raleway" },
  grotesk: { head: "Archivo Black", body: "Archivo" },
  serifSans: { head: "Fraunces", body: "Manrope" },
  anton: { head: "Anton", body: "Raleway" },
} satisfies Record<string, { head: string; body: string }>;
export type Pair = { head: string; body: string };

/** The template's colour story: background, surface, accent, second accent, ink. */
export const swatch = (p: Pal): [string, string, string, string, string] => [p.bg, p.surface, p.accent, p.accent2, p.ink];
