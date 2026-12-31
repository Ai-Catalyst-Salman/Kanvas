"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function IconButton({
  label,
  onClick,
  children,
  active,
  disabled,
  className,
  keepFocus,
}: {
  label: string;
  onClick?: () => void;
  children: React.ReactNode;
  active?: boolean;
  disabled?: boolean;
  className?: string;
  /** Prevent the button from stealing focus (keeps text selection while editing). */
  keepFocus?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={keepFocus ? (e) => e.preventDefault() : undefined}
      onClick={onClick}
      className={cx(
        "inline-flex h-8 min-w-8 items-center justify-center rounded-md px-1.5 text-sm transition-colors",
        "disabled:cursor-not-allowed disabled:opacity-40",
        active ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100",
        className,
      )}
    >
      {children}
    </button>
  );
}

/**
 * Labelled slider + number box (parity spec §2.3). A pointer drag on the
 * slider is one history step (beginGesture/endGesture); keyboard and number
 * box edits coalesce through `onChange(value, coalesceKey)`.
 */
export function SliderField({
  label,
  value,
  min,
  max,
  step = 1,
  onChange,
  onGesture,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
  /** Called with "begin" on pointer-down and "end" on pointer-up. */
  onGesture?: (phase: "begin" | "end") => void;
}) {
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const shown = Math.round(value * 100) / 100;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs text-neutral-600">
        <span>{label}</span>
      </div>
      <div className="flex items-center gap-2">
        <input
          type="range"
          aria-label={label}
          min={min}
          max={max}
          step={step}
          value={value}
          onPointerDown={() => onGesture?.("begin")}
          onPointerUp={() => onGesture?.("end")}
          onPointerCancel={() => onGesture?.("end")}
          onLostPointerCapture={() => onGesture?.("end")}
          onChange={(e) => onChange(clamp(Number(e.target.value)))}
          onKeyDown={(e) => e.stopPropagation()}
          className="min-w-0 flex-1 accent-violet-600"
        />
        <div className="flex items-center rounded-md border border-neutral-300">
          <button type="button" aria-label={`Decrease ${label.toLowerCase()}`} className="px-1.5 text-neutral-500 hover:text-neutral-900" onClick={() => onChange(clamp(value - step))}>
            −
          </button>
          <input
            type="number"
            role="spinbutton"
            aria-label={label}
            min={min}
            max={max}
            step={step}
            value={shown}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v)) onChange(clamp(v));
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="h-7 w-12 bg-transparent text-center text-xs outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
          />
          <button type="button" aria-label={`Increase ${label.toLowerCase()}`} className="px-1.5 text-neutral-500 hover:text-neutral-900" onClick={() => onChange(clamp(value + step))}>
            +
          </button>
        </div>
      </div>
    </div>
  );
}

/** Colour input styled as a swatch button. */
export function ColorButton({ label, value, onChange, className }: { label: string; value: string; onChange: (v: string) => void; className?: string }) {
  const safe = /^#[0-9a-f]{6}$/i.test(value) ? value : "#000000";
  return (
    <label title={label} className={cx("relative inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-md hover:bg-neutral-100", className)}>
      <span
        className="h-5 w-5 rounded-full border border-neutral-300"
        style={{ background: value === "transparent" ? "repeating-conic-gradient(#ddd 0% 25%, #fff 0% 50%) 50% / 8px 8px" : value }}
      />
      <input aria-label={label} type="color" value={safe} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
    </label>
  );
}

/** Click-outside / Escape dismissable popover anchored under its trigger. */
export function Popover({
  label,
  trigger,
  children,
  triggerClassName,
  align = "left",
  active,
  panelClassName,
}: {
  label: string;
  trigger: React.ReactNode;
  children: React.ReactNode;
  triggerClassName?: string;
  align?: "left" | "right" | "center";
  active?: boolean;
  /** Overrides the default panel width (w-64). */
  panelClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // Batch 27: keep the panel inside the viewport (8 px margin). A panel past the edge let a focused field
  // scroll the overflow-hidden app root sideways, shifting the whole editor until the popover closed.
  const [shift, setShift] = useState(0);
  useLayoutEffect(() => {
    if (!open) return;
    const el = panelRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const max = document.documentElement.clientWidth - 8;
    setShift(r.right > max ? Math.max(8 - r.left, max - r.right) : r.left < 8 ? 8 - r.left : 0);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-haspopup="dialog"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setShift(0); // measured afresh at each opening
          setOpen((o) => !o);
        }}
        className={cx(
          "inline-flex h-8 min-w-8 items-center justify-center gap-1 rounded-md px-1.5 text-sm",
          open || active ? "bg-violet-100 text-violet-700" : "text-neutral-700 hover:bg-neutral-100",
          triggerClassName,
        )}
      >
        {trigger}
      </button>
      {open && (
        <div
          ref={panelRef}
          role="dialog"
          aria-label={label}
          style={shift ? { marginLeft: shift } : undefined}
          className={cx(
            "absolute top-full z-50 mt-1 rounded-xl border border-neutral-200 bg-white p-3 shadow-xl",
            panelClassName ?? "w-64",
            align === "right" ? "right-0" : align === "center" ? "left-1/2 -translate-x-1/2" : "left-0",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

export function SectionTitle({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-sm font-semibold text-neutral-800">{children}</h3>
      {action}
    </div>
  );
}

export function SearchBox({ label, value, onChange, placeholder }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <div role="search" className="relative">
      <svg aria-hidden viewBox="0 0 24 24" width="16" height="16" className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-500" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()}
        className="h-10 w-full rounded-xl border border-neutral-300 bg-white pl-9 pr-9 text-sm outline-none focus:border-violet-500 [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button type="button" aria-label="Clear" onClick={() => onChange("")} className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full text-neutral-500 hover:bg-neutral-100">
          ×
        </button>
      )}
    </div>
  );
}

export function Divider() {
  return <div className="mx-1 h-6 w-px bg-neutral-200" />;
}

export type MenuItem =
  | "divider"
  | {
      label: string;
      onSelect?: () => void;
      disabled?: boolean;
      /** Renders as menuitemcheckbox with a trailing check. */
      checked?: boolean;
      /** Keyboard hint chip, e.g. "Shift+R". */
      hint?: string;
      /** Nested flyout (opens on hover, click or ArrowRight). */
      submenu?: MenuItem[];
      /** Batch 34: small right-aligned status text (e.g. "All changes saved"). */
      detail?: string;
      /** Batch 34: optional disabled-reason / tooltip. */
      title?: string;
    };

/**
 * Batch 34: `fixedSub` renders flyouts with position: fixed, clamped to the viewport, so a menu that scrolls
 * (the File menu on a short screen) never clips them; on a narrow screen they drop below their row.
 */
export function MenuList({ items, onDone, label, className, fixedSub }: { items: MenuItem[]; onDone: () => void; label?: string; className?: string; fixedSub?: boolean }) {
  const [openSub, setOpenSub] = useState<number | null>(null);
  const [subPos, setSubPos] = useState<{ left: number; top: number } | null>(null);
  const place = (i: number, el: HTMLElement) => {
    setOpenSub(i);
    if (!fixedSub) return;
    const r = el.getBoundingClientRect();
    const w = 248;
    const vw = window.innerWidth;
    const right = r.right + w + 4 <= vw;
    setSubPos(right ? { left: r.right + 2, top: Math.max(8, r.top - 4) } : { left: Math.max(8, Math.min(r.left + 24, vw - w - 8)), top: r.bottom });
  };
  return (
    <div role="menu" aria-label={label} className={cx("min-w-56 rounded-lg border border-neutral-200 bg-white py-1 text-neutral-800 shadow-xl", className)}>
      {items.map((it, i) => {
        if (it === "divider") return <div key={i} role="separator" className="my-1 h-px bg-neutral-200" />;
        const role = it.checked !== undefined ? "menuitemcheckbox" : "menuitem";
        const content = (
          <>
            <span className="flex-1">{it.label}</span>
            {it.detail && <span className="whitespace-nowrap text-[11px] text-neutral-500">{it.detail}</span>}
            {it.hint && <kbd className="rounded bg-neutral-100 px-1.5 py-0.5 font-sans text-[10px] text-neutral-500">{it.hint}</kbd>}
            {it.checked && <span aria-hidden className="text-violet-600">✓</span>}
            {it.submenu && <span aria-hidden className="text-neutral-400">›</span>}
          </>
        );
        if (it.submenu)
          return (
            <div key={i} className="relative" onMouseEnter={(e) => place(i, e.currentTarget)} onMouseLeave={() => setOpenSub((o) => (o === i ? null : o))}>
              <button
                role="menuitem"
                type="button"
                aria-haspopup="menu"
                aria-expanded={openSub === i}
                onClick={(e) => (openSub === i ? setOpenSub(null) : place(i, e.currentTarget))}
                onKeyDown={(e) => {
                  if (e.key === "ArrowRight") {
                    e.preventDefault();
                    place(i, e.currentTarget);
                    requestAnimationFrame(() => (e.currentTarget.nextElementSibling?.querySelector('[role^="menuitem"]') as HTMLElement | null)?.focus());
                  }
                }}
                className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none"
              >
                {content}
              </button>
              {openSub === i && (
                <div
                  data-kv-submenu=""
                  className={fixedSub ? "fixed z-[90]" : "absolute left-full top-0 z-50 -mt-1 pl-1"}
                  style={fixedSub && subPos ? { left: subPos.left, top: subPos.top, maxHeight: `calc(100dvh - ${Math.round(subPos.top) + 8}px)`, overflowY: "auto" } : undefined}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      e.stopPropagation();
                      setOpenSub(null);
                      (e.currentTarget.previousElementSibling as HTMLElement | null)?.focus();
                    }
                  }}
                >
                  <MenuList items={it.submenu} onDone={onDone} label={it.label} fixedSub={fixedSub} />
                </div>
              )}
            </div>
          );
        return (
          <button
            key={i}
            role={role}
            aria-checked={it.checked !== undefined ? it.checked : undefined}
            type="button"
            disabled={it.disabled}
            title={it.title}
            onClick={() => {
              onDone();
              it.onSelect?.();
            }}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-neutral-100 focus:bg-neutral-100 focus:outline-none disabled:opacity-40"
          >
            {content}
          </button>
        );
      })}
    </div>
  );
}

/** Minimal accessible dropdown menu (with optional checkbox items and one level of submenus). */
export function Menu({
  label,
  trigger,
  items,
  triggerClassName,
}: {
  label: string;
  trigger: React.ReactNode;
  items: MenuItem[];
  triggerClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        className={cx("inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-sm hover:bg-white/15", triggerClassName)}
      >
        {trigger}
      </button>
      {open && (
        <div data-kv-menu-pop="" className="absolute left-0 top-full z-50 mt-1">
          <MenuList items={items} onDone={() => setOpen(false)} />
        </div>
      )}
    </div>
  );
}
