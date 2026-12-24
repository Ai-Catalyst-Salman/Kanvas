"use client";

import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, Copy, CopyPlus, Download, Palette, Plus, Trash2 } from "lucide-react";
import { useEditor, getActivePage } from "@/store/editor";
import { useBrand } from "@/store/brand";
import { showToast } from "@/store/app";
import type { FormElement, FormField, FormFieldType } from "@/lib/schema";
import { FORM_FIELD_TYPES } from "@/lib/schema";
import { FIELD_TYPE_LABELS, FORM_LABEL, FORM_MAX_FIELDS, addField, deleteField, duplicateField, formHeightFor, formSchemaText, hasOptions, moveField, updateField } from "@/lib/form";
import { sanitizeFilename } from "@/lib/security";
import { downloadBlob } from "@/lib/export";
import { ColorButton, SectionTitle, cx } from "../ui";

/**
 * Batch 10: the form builder (side panel; lazy chunk). Every edit is one undo
 * step and keeps the element tall enough for its content. Forms are visual /
 * printable: "Copy Form Schema" and "Download Schema JSON" are the only
 * outputs besides the usual image / PDF / PPTX exports. No network calls.
 */

const NO_COLORS: { hex: string }[] = [];
const input = "h-8 w-full rounded-lg border border-neutral-200 px-2 text-xs focus:border-violet-600 focus:outline-none";
const btn = "inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-neutral-200 px-2.5 text-xs font-medium text-neutral-800 hover:bg-neutral-50 disabled:opacity-40";
const iconBtn = "flex h-7 w-7 items-center justify-center rounded-md text-neutral-600 hover:bg-neutral-100 disabled:opacity-30";

function useSelectedForm(): FormElement | null {
  return useEditor((s) => {
    const id = s.selectedIds.length === 1 ? s.selectedIds[0] : null;
    const el = id ? getActivePage().elements.find((e) => e.id === id) : undefined;
    return el?.type === "form" ? el : null;
  });
}

/** Commit a form patch; the height follows the content at the current width (one step; typing coalesces). */
export function editForm(f: FormElement, patch: Partial<FormElement>, coalesce?: string) {
  if (f.locked) return;
  const next = { ...f, ...patch };
  const height = formHeightFor(next, f.width);
  useEditor.getState().updateElements([f.id], { ...patch, height }, coalesce ? { coalesce } : undefined);
}

export async function copyFormSchema(f: FormElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(formSchemaText(f));
    showToast("Form schema copied as JSON");
    return true;
  } catch {
    showToast("Couldn't copy: use Download Schema JSON");
    return false;
  }
}

export function downloadFormSchema(f: FormElement) {
  downloadBlob(`${sanitizeFilename(f.title || f.name || "form", "form")}.form.json`, new Blob([formSchemaText(f)], { type: "application/json" }));
  showToast("Form schema downloaded");
}

export default function FormPanel() {
  const f = useSelectedForm();
  if (!f) return <p className="text-sm text-neutral-500">Select a form to edit its fields.</p>;
  return <Body key={f.id} f={f} />;
}

function Body({ f }: { f: FormElement }) {
  const [open, setOpen] = useState<string | null>(f.fields[0]?.id ?? null);
  const [addType, setAddType] = useState<FormFieldType>("short_text");
  const kit = useBrand((s) => s.activeKit()?.colors ?? NO_COLORS);
  const brand = useMemo(() => kit.map((c) => c.hex).filter((h) => /^#[0-9a-f]{6}$/i.test(h)), [kit]);
  const set = (patch: Partial<FormElement>, coalesce?: string) => editForm(f, patch, coalesce);
  const setFields = (fields: FormField[] | null) => fields && set({ fields });

  return (
    <div className="space-y-4" data-form-builder="">
      <p className="rounded-lg bg-violet-50 px-3 py-2 text-[11px] text-violet-900" data-form-label="">
        {FORM_LABEL}. Nothing is submitted or collected.
      </p>
      <section aria-label="Form" className="space-y-2">
        <SectionTitle>Form</SectionTitle>
        <input aria-label="Form title" className={input} value={f.title} maxLength={200} onChange={(e) => set({ title: e.target.value }, `form-title-${f.id}`)} />
        <input aria-label="Form subtitle" className={input} value={f.subtitle} maxLength={400} placeholder="Subtitle" onChange={(e) => set({ subtitle: e.target.value }, `form-sub-${f.id}`)} />
        <div className="grid grid-cols-2 gap-2">
          <label className="text-[11px] text-neutral-600">
            Layout
            <select aria-label="Layout" className={cx(input, "mt-0.5 bg-white")} value={f.layout} onChange={(e) => set({ layout: e.target.value as FormElement["layout"] })}>
              <option value="single">Single column</option>
              <option value="two-col">Two columns</option>
              <option value="compact">Compact</option>
            </select>
          </label>
          <label className="text-[11px] text-neutral-600">
            Button label
            <input aria-label="Submit label" className={cx(input, "mt-0.5")} value={f.submitLabel} maxLength={60} onChange={(e) => set({ submitLabel: e.target.value }, `form-btn-${f.id}`)} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ColorButton label="Accent colour" value={f.accentColor} onChange={(v) => set({ accentColor: v }, `form-accent-${f.id}`)} />
          <ColorButton label="Card colour" value={f.surfaceColor} onChange={(v) => set({ surfaceColor: v }, `form-surface-${f.id}`)} />
          <button type="button" className={btn} disabled={!brand.length} title={brand.length ? undefined : "Add colours to your Brand Kit first"} data-apply-brand="" onClick={() => set({ accentColor: brand[0] })}>
            <Palette size={14} aria-hidden /> Brand
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px] text-neutral-600">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={f.showNumbers} onChange={(e) => set({ showNumbers: e.target.checked })} /> Number questions
          </label>
          <label className="flex items-center gap-1.5">
            <input type="checkbox" checked={f.printLines} data-print-lines="" onChange={(e) => set({ printLines: e.target.checked })} /> Print lines
          </label>
          <label className="col-span-2">
            Corner radius {f.borderRadius}px
            <input aria-label="Corner radius" type="range" min={0} max={32} value={f.borderRadius} onChange={(e) => set({ borderRadius: Number(e.target.value) }, `form-radius-${f.id}`)} className="w-full" />
          </label>
          <label className="col-span-2">
            Spacing {f.spacing}px
            <input aria-label="Spacing" type="range" min={4} max={40} value={f.spacing} onChange={(e) => set({ spacing: Number(e.target.value) }, `form-space-${f.id}`)} className="w-full" />
          </label>
        </div>
      </section>

      <section aria-label="Fields" className="space-y-2">
        <SectionTitle>
          Fields <span className="font-normal text-neutral-500">· {f.fields.length}</span>
        </SectionTitle>
        <ol className="space-y-1.5" aria-label="Form fields">
          {f.fields.map((field, i) => (
            <li key={field.id} data-field-row={field.type} className={cx("rounded-lg border", open === field.id ? "border-violet-400" : "border-neutral-200")}>
              <div className="flex items-center gap-1 px-2 py-1">
                <button type="button" aria-expanded={open === field.id} onClick={() => setOpen(open === field.id ? null : field.id)} className="min-w-0 flex-1 truncate text-left text-xs">
                  <span className="font-medium text-neutral-900">{field.label || "Untitled"}</span>
                  <span className="text-neutral-500"> · {FIELD_TYPE_LABELS[field.type]}</span>
                  {field.required && <span className="text-violet-700"> *</span>}
                </button>
                <button type="button" aria-label={`Move ${field.label} up`} className={iconBtn} disabled={i === 0} onClick={() => setFields(moveField(f.fields, field.id, -1))}>
                  <ArrowUp size={14} />
                </button>
                <button type="button" aria-label={`Move ${field.label} down`} className={iconBtn} disabled={i === f.fields.length - 1} onClick={() => setFields(moveField(f.fields, field.id, 1))}>
                  <ArrowDown size={14} />
                </button>
                <button type="button" aria-label={`Duplicate ${field.label}`} className={iconBtn} disabled={f.fields.length >= FORM_MAX_FIELDS} onClick={() => setFields(duplicateField(f.fields, field.id))}>
                  <CopyPlus size={14} />
                </button>
                <button type="button" aria-label={`Delete ${field.label}`} className={iconBtn} onClick={() => setFields(deleteField(f.fields, field.id))}>
                  <Trash2 size={14} />
                </button>
              </div>
              {open === field.id && <FieldEditor f={f} field={field} onChange={(patch, key) => set({ fields: updateField(f.fields, field.id, patch) }, key)} />}
            </li>
          ))}
        </ol>
        <div className="flex gap-2">
          <select aria-label="New field type" className={cx(input, "bg-white")} value={addType} onChange={(e) => setAddType(e.target.value as FormFieldType)}>
            {FORM_FIELD_TYPES.map((t) => (
              <option key={t} value={t}>
                {FIELD_TYPE_LABELS[t]}
              </option>
            ))}
          </select>
          <button
            type="button"
            className={cx(btn, "shrink-0")}
            data-add-field=""
            disabled={f.fields.length >= FORM_MAX_FIELDS}
            onClick={() => {
              const next = addField(f.fields, addType);
              if (next) {
                set({ fields: next });
                setOpen(next[next.length - 1].id);
              }
            }}
          >
            <Plus size={14} aria-hidden /> Add field
          </button>
        </div>
      </section>

      <section aria-label="Schema" className="space-y-2">
        <SectionTitle>Schema</SectionTitle>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={btn} data-copy-schema="" onClick={() => void copyFormSchema(f)}>
            <Copy size={14} aria-hidden /> Copy Form Schema
          </button>
          <button type="button" className={btn} data-download-schema="" onClick={() => downloadFormSchema(f)}>
            <Download size={14} aria-hidden /> Schema JSON
          </button>
        </div>
        <p className="text-[11px] text-neutral-500">Use Share › Download for PNG, PDF or PPTX (print-ready).</p>
      </section>
    </div>
  );
}

function FieldEditor({ f, field, onChange }: { f: FormElement; field: FormField; onChange: (patch: Partial<Omit<FormField, "id">>, coalesce?: string) => void }) {
  const key = (k: string) => `form-${f.id}-${field.id}-${k}`;
  return (
    <div className="space-y-2 border-t border-neutral-100 px-2 pb-2 pt-2" data-field-editor={field.id}>
      <label className="block text-[11px] text-neutral-600">
        {field.type === "heading" ? "Heading" : "Question"}
        <input aria-label="Field label" className={cx(input, "mt-0.5")} value={field.label} maxLength={300} onChange={(e) => onChange({ label: e.target.value }, key("label"))} />
      </label>
      {field.type !== "heading" && !hasOptions(field.type) && field.type !== "rating_stars" && field.type !== "scale_1_10" && (
        <label className="block text-[11px] text-neutral-600">
          Placeholder
          <input aria-label="Field placeholder" className={cx(input, "mt-0.5")} value={field.placeholder ?? ""} maxLength={200} onChange={(e) => onChange({ placeholder: e.target.value || undefined }, key("ph"))} />
        </label>
      )}
      <label className="block text-[11px] text-neutral-600">
        Helper text
        <input aria-label="Field helper" className={cx(input, "mt-0.5")} value={field.helper ?? ""} maxLength={300} onChange={(e) => onChange({ helper: e.target.value || undefined }, key("help"))} />
      </label>
      {hasOptions(field.type) && (
        <label className="block text-[11px] text-neutral-600">
          Options (one per line)
          <textarea
            aria-label="Field options"
            rows={Math.min(8, Math.max(3, field.options.length + 1))}
            className="mt-0.5 w-full rounded-lg border border-neutral-200 px-2 py-1 text-xs focus:border-violet-600 focus:outline-none"
            value={field.options.join("\n")}
            onChange={(e) => onChange({ options: e.target.value.split("\n").slice(0, 20).map((o) => o.slice(0, 120)) }, key("opts"))}
          />
        </label>
      )}
      {field.type === "rating_stars" && (
        <label className="block text-[11px] text-neutral-600">
          Stars
          <select aria-label="Number of stars" className={cx(input, "mt-0.5 bg-white")} value={field.maxRating} onChange={(e) => onChange({ maxRating: Number(e.target.value) })}>
            {[3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
      )}
      {field.type !== "heading" && (
        <div className="flex items-center justify-between gap-2 text-[11px] text-neutral-700">
          <label className="flex items-center gap-1.5">
            <input type="checkbox" data-required="" checked={field.required} onChange={(e) => onChange({ required: e.target.checked })} /> Required
          </label>
          <div role="group" aria-label="Field width" className="flex overflow-hidden rounded-md border border-neutral-200">
            {(["full", "half"] as const).map((w) => (
              <button key={w} type="button" aria-pressed={field.width === w} onClick={() => onChange({ width: w })} className={cx("h-6 px-2", field.width === w ? "bg-violet-600 text-white" : "hover:bg-neutral-50")}>
                {w === "full" ? "Full" : "Half"}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
