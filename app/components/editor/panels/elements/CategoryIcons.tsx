"use client";

import { useId } from "react";
import type { CategoryId } from "@/lib/elements";

/**
 * Batch 6A: Easel's own "Browse categories" icons. Each is a layered squircle
 * (a tilted back plate + a gradient front plate with a soft highlight and a
 * white glyph), drawn here as plain SVG: no third-party artwork.
 */

/** Superellipse-like squircle in a 48 × 48 box. */
const SQUIRCLE = "M24 0C40.5 0 48 7.5 48 24S40.5 48 24 48 0 40.5 0 24 7.5 0 24 0Z";

const PALETTE: Record<CategoryId, { back: string; from: string; to: string }> = {
  shapes: { back: "#99f6e4", from: "#2dd4bf", to: "#0d9488" },
  graphics: { back: "#fed7aa", from: "#fb923c", to: "#ea580c" },
  photos: { back: "#bfdbfe", from: "#60a5fa", to: "#2563eb" },
  videos: { back: "#fbcfe8", from: "#f472b6", to: "#db2777" },
  "3d": { back: "#ddd6fe", from: "#a78bfa", to: "#7c3aed" },
  forms: { back: "#bbf7d0", from: "#4ade80", to: "#16a34a" },
  animations: { back: "#d9f99d", from: "#a3e635", to: "#4d7c0f" },
  audio: { back: "#fecaca", from: "#f87171", to: "#dc2626" },
  sheets: { back: "#bae6fd", from: "#38bdf8", to: "#0369a1" },
  tables: { back: "#fde68a", from: "#fbbf24", to: "#d97706" },
  charts: { back: "#e9d5ff", from: "#c084fc", to: "#7e22ce" },
  frames: { back: "#a7f3d0", from: "#34d399", to: "#047857" },
  grids: { back: "#fbcfe8", from: "#f472b6", to: "#6366f1" },
  mockups: { back: "#a5f3fc", from: "#22d3ee", to: "#0e7490" },
};

/** White glyphs, drawn in the front plate's 48 × 48 box. */
function Glyph({ id }: { id: CategoryId }) {
  const w = "#ffffff";
  const soft = "rgba(255,255,255,0.72)";
  switch (id) {
    case "shapes":
      return (
        <>
          <circle cx="17" cy="18" r="7.5" fill={w} />
          <path d="M31 11 39 25H23Z" fill={soft} />
          <rect x="22" y="27" width="13" height="13" rx="3" fill={w} />
        </>
      );
    case "graphics":
      return (
        <>
          <path d="M22 10l3.6 8.2 8.9.8-6.7 5.9 2 8.7L22 29.1l-7.8 4.5 2-8.7-6.7-5.9 8.9-.8Z" fill={w} />
          <path d="M35 30l1.4 3.3 3.3 1.4-3.3 1.4L35 39.4l-1.4-3.3-3.3-1.4 3.3-1.4Z" fill={soft} />
        </>
      );
    case "photos":
      return (
        <>
          <rect x="9" y="12" width="30" height="24" rx="4" fill={soft} />
          <circle cx="31" cy="19" r="3" fill={w} />
          <path d="M12 33l8-10 6 7 4-4 6 7Z" fill={w} />
        </>
      );
    case "videos":
      return (
        <>
          <rect x="8" y="13" width="32" height="22" rx="5" fill={soft} />
          <path d="M21 18.5v11l9.5-5.5Z" fill={w} />
        </>
      );
    case "3d":
      return (
        <>
          <path d="M24 9l13 7.5v15L24 39l-13-7.5v-15Z" fill={soft} />
          <path d="M24 9l13 7.5L24 24l-13-7.5Z" fill={w} />
          <path d="M24 24v15l13-7.5v-15Z" fill="rgba(255,255,255,0.45)" />
        </>
      );
    case "forms":
      return (
        <>
          <rect x="10" y="11" width="9" height="9" rx="2.5" fill={w} />
          <path d="M12.3 15.6l1.9 1.9 3.3-3.7" stroke={PALETTE.forms.to} strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="22" y="13.5" width="16" height="4" rx="2" fill={soft} />
          <rect x="10" y="26" width="9" height="9" rx="2.5" fill={soft} />
          <rect x="22" y="28.5" width="12" height="4" rx="2" fill={soft} />
        </>
      );
    case "animations":
      return (
        <>
          <circle cx="29" cy="24" r="9" fill={w} />
          <rect x="8" y="16" width="10" height="3.5" rx="1.75" fill={soft} />
          <rect x="6" y="22.3" width="12" height="3.5" rx="1.75" fill={soft} />
          <rect x="9" y="28.6" width="9" height="3.5" rx="1.75" fill={soft} />
        </>
      );
    case "audio":
      return (
        <>
          <path d="M20 14l16-4v20" stroke={w} strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M20 14v19" stroke={w} strokeWidth="3.4" strokeLinecap="round" />
          <circle cx="16" cy="33" r="5" fill={w} />
          <circle cx="32" cy="30" r="5" fill={soft} />
        </>
      );
    case "sheets":
      return (
        <>
          <rect x="9" y="11" width="30" height="26" rx="4" fill={soft} />
          <rect x="9" y="11" width="30" height="7" rx="3" fill={w} />
          <path d="M19 18v19M29 18v19M9 25h30M9 31h30" stroke="rgba(3,105,161,0.45)" strokeWidth="1.4" />
        </>
      );
    case "tables":
      return (
        <>
          <rect x="9" y="12" width="30" height="24" rx="4" fill={w} />
          <path d="M9 20h30M9 28h30M21 12v24" stroke={PALETTE.tables.to} strokeWidth="1.8" />
        </>
      );
    case "charts":
      return (
        <>
          <rect x="11" y="25" width="6" height="12" rx="2" fill={soft} />
          <rect x="21" y="15" width="6" height="22" rx="2" fill={w} />
          <rect x="31" y="20" width="6" height="17" rx="2" fill={soft} />
        </>
      );
    case "frames":
      return (
        <>
          <rect x="10" y="10" width="28" height="28" rx="6" fill="none" stroke={w} strokeWidth="3.4" />
          <circle cx="24" cy="24" r="6.5" fill={soft} />
        </>
      );
    case "grids":
      return (
        <>
          <rect x="10" y="10" width="12.5" height="16" rx="2.5" fill={w} />
          <rect x="25.5" y="10" width="12.5" height="9" rx="2.5" fill={soft} />
          <rect x="25.5" y="22" width="12.5" height="16" rx="2.5" fill={w} />
          <rect x="10" y="29" width="12.5" height="9" rx="2.5" fill={soft} />
        </>
      );
    case "mockups":
      return (
        <>
          <rect x="8" y="13" width="24" height="17" rx="2.5" fill={soft} />
          <path d="M5 32h30l-2 3H7Z" fill={soft} />
          <rect x="30" y="17" width="11" height="20" rx="2.5" fill={w} />
          <rect x="33.5" y="19" width="4" height="1.4" rx="0.7" fill={PALETTE.mockups.to} />
        </>
      );
  }
}

export function CategoryIcon({ id, size = 64 }: { id: CategoryId; size?: number }) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const p = PALETTE[id];
  const g = `cg-${uid}`;
  const hl = `ch-${uid}`;
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden data-category-icon={id}>
      <defs>
        <linearGradient id={g} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={p.from} />
          <stop offset="1" stopColor={p.to} />
        </linearGradient>
        <linearGradient id={hl} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.38" />
          <stop offset="0.55" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* back plate: tilted, lighter */}
      <g transform="translate(13 5) rotate(12 24 24)">
        <path d={SQUIRCLE} fill={p.back} />
      </g>
      {/* soft drop shadow */}
      <g transform="translate(5 12)" opacity="0.18">
        <path d={SQUIRCLE} fill={p.to} transform="translate(1.5 2.5)" />
      </g>
      {/* front plate */}
      <g transform="translate(5 11)">
        <path d={SQUIRCLE} fill={`url(#${g})`} />
        <path d={SQUIRCLE} fill={`url(#${hl})`} />
        <Glyph id={id} />
      </g>
    </svg>
  );
}
