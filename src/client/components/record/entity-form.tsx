import { useState, type ReactNode } from "react";
import type { FieldDef } from "@shared/entities";
import { formatCalendarMonth, formatMoney, formatQty, parseCalendarMonth, parseMoney, parseQty, tidyMoney } from "@shared/format";
import { ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { Card, CardHeader } from "@/components/ui/card";
import { t } from "@/lib/i18n";

export type RefOption = { value: number; label: string };
type Stored = Record<string, unknown>;
type FormValues = Record<string, string | boolean>;

/** Stored row (snake_case columns or camelCase keys) → form strings. */
export function toFormValues(fields: FieldDef[], row: Stored | null): FormValues {
  const out: FormValues = {};
  for (const f of fields) {
    if (f.importOnly) continue;
    const raw = row ? (row[f.key] !== undefined ? row[f.key] : row[f.col]) : undefined;
    const v = raw === undefined ? f.default ?? null : raw;
    if (f.kind === "boolean") out[f.key] = Boolean(v);
    else if (v === null || v === undefined || (f.emptyZero && Number(v) === 0)) out[f.key] = "";
    else if (f.kind === "money") out[f.key] = formatMoney(Number(v));
    else if (f.kind === "qty") out[f.key] = formatQty(Number(v));
    else if (f.kind === "month") out[f.key] = formatCalendarMonth(String(v));
    else out[f.key] = String(v);
  }
  return out;
}

/** Form strings → API JSON (minor units, milli quantities, ids). Throws a readable message on bad numbers. */
export function fromFormValues(fields: FieldDef[], values: FormValues): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (f.importOnly) continue;
    const v = values[f.key];
    if (f.kind === "boolean") out[f.key] = Boolean(v);
    else if (typeof v !== "string" || v.trim() === "") out[f.key] = f.emptyZero ? 0 : null;
    else if (f.kind === "money") {
      const n = parseMoney(v);
      if (n === null) throw new Error(`${f.label} must be an amount, e.g. 1,900.00`);
      out[f.key] = n;
    } else if (f.kind === "qty") {
      const n = parseQty(v);
      if (n === null) throw new Error(`${f.label} must be a number, e.g. 12.5`);
      out[f.key] = n;
    } else if (f.kind === "month") {
      const m = parseCalendarMonth(v);
      if (m === null) throw new Error(`${f.label} must be a month and year, e.g. 08 August 2020`);
      out[f.key] = m;
    } else if (f.kind === "ref") out[f.key] = Number(v);
    else out[f.key] = v;
  }
  return out;
}

export function ErrorBox({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2 text-danger">
      {message}
    </p>
  ) : null;
}

const OTHER = "__other__";

/** Dropdown of usual values; "Other…" (or a value not in the list) switches to a text box, "List" switches back. */
function SuggestInput({ options, value, onChange, common, fixed }: { options: readonly string[]; value: string; onChange: (v: string) => void; common: { id: string; disabled?: boolean; "data-testid": string }; fixed?: boolean }) {
  const [typing, setTyping] = useState(false);
  if (fixed) {
    // "Hotel" typed before the menu existed shows as HOTEL.
    const shown = options.find((o) => o.toLowerCase() === value.toLowerCase()) ?? value;
    return (
      <Select value={shown} onChange={(e) => onChange(e.target.value)} {...common}>
        <option value="">—</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
        {shown && !options.includes(shown) && <option value={shown}>{shown}</option>}
      </Select>
    );
  }
  if (typing || (value !== "" && !options.includes(value))) {
    return (
      <div className="flex gap-2">
        <Input value={value} onChange={(e) => onChange(e.target.value)} autoFocus={typing} {...common} />
        <Button type="button" variant="neutral" disabled={common.disabled} onClick={() => { setTyping(false); onChange(""); }}>
          List
        </Button>
      </div>
    );
  }
  return (
    <Select value={value} onChange={(e) => (e.target.value === OTHER ? setTyping(true) : onChange(e.target.value))} {...common}>
      <option value="">—</option>
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      <option value={OTHER}>Other… (type it)</option>
    </Select>
  );
}

/** Renders the inputs for a list of field definitions (two-column grid, SPEC §3). */
export function EntityFields({
  fields,
  values,
  onChange,
  refOptions = {},
  disabled = {},
  hints = {},
  idPrefix,
  custom = {},
  hide,
  gridClassName,
}: {
  /** Replaces the input of a field (e.g. a client search box). */
  custom?: Record<string, (value: string, set: (v: string) => void) => ReactNode>;
  /** Hides a field depending on the other values (e.g. Tracker division only for Elec Qatar projects). */
  hide?: (key: string, values: FormValues) => boolean;
  fields: FieldDef[];
  values: FormValues;
  onChange: (key: string, value: string | boolean) => void;
  refOptions?: Record<string, RefOption[]>;
  disabled?: Record<string, boolean>;
  hints?: Record<string, string>;
  idPrefix: string;
  /** Extra FormGrid classes, e.g. three columns on wide screens. */
  gridClassName?: string;
}) {
  return (
    <FormGrid className={gridClassName}>
      {fields
        .filter((f) => !f.importOnly && !hide?.(f.key, values))
        .map((f) => {
          const id = `${idPrefix}-${f.key}`;
          const val = values[f.key];
          const str = typeof val === "string" ? val : "";
          const common = { id, disabled: disabled[f.key], "data-testid": id };
          let control: ReactNode;
          if (f.kind === "boolean" && !custom[f.key]) {
            return (
              <label key={f.key} className={`flex items-center gap-2 self-end pb-1.5 ${f.wide ? "sm:col-span-2" : ""}`}>
                <input type="checkbox" checked={Boolean(val)} onChange={(e) => onChange(f.key, e.target.checked)} className="size-4" {...common} />
                <span className="font-medium">{f.label}</span>
              </label>
            );
          }
          if (custom[f.key]) {
            control = custom[f.key]!(typeof val === "boolean" ? String(val) : str, (v) => onChange(f.key, v));
          } else if (f.kind === "select") {
            const opts = f.options ?? [];
            control = (
              <Select value={str} onChange={(e) => onChange(f.key, e.target.value)} {...common}>
                {opts.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
                {str && !opts.some((o) => o.value === str) && <option value={str}>{str}</option>}
              </Select>
            );
          } else if (f.kind === "ref") {
            const opts = refOptions[f.key] ?? [];
            control = (
              <Select value={str} onChange={(e) => onChange(f.key, e.target.value)} {...common}>
                <option value="">{f.required ? "Choose…" : "—"}</option>
                {opts.map((o) => (
                  <option key={o.value} value={String(o.value)}>
                    {o.label}
                  </option>
                ))}
              </Select>
            );
          } else if (f.suggestions) {
            control = <SuggestInput options={f.suggestions} value={str} onChange={(v) => onChange(f.key, v)} common={common} fixed={f.fixed} />;
          } else if (f.kind === "textarea") {
            control = <Textarea value={str} onChange={(e) => onChange(f.key, e.target.value)} {...common} />;
          } else {
            const type = f.kind === "email" ? "email" : f.kind === "phone" ? "tel" : f.kind === "date" ? "date" : "text";
            const numeric = f.kind === "money" || f.kind === "qty";
            control = (
              <Input
                type={type}
                value={str}
                inputMode={numeric ? "decimal" : f.kind === "code" && f.pattern?.startsWith("^[0-9]") ? "numeric" : undefined}
                className={numeric ? "text-end" : undefined}
                placeholder={f.kind === "money" && !f.emptyZero ? "0.00" : undefined}
                onChange={(e) => onChange(f.key, e.target.value)}
                onBlur={f.kind === "money" ? (e) => onChange(f.key, tidyMoney(e.target.value)) : undefined}
                {...common}
              />
            );
          }
          return (
            <Field key={f.key} label={f.label} htmlFor={id} required={f.required} hint={hints[f.key] ?? f.hint} wide={f.wide}>
              {control}
            </Field>
          );
        })}
    </FormGrid>
  );
}

/** A modal with a generated form. `onSubmit` receives API-ready JSON. */
export function EntityFormDialog({
  title,
  fields,
  initial,
  onSubmit,
  onClose,
  refOptions,
  disabled,
  hints,
  submitLabel = t("form.save"),
  idPrefix = "f",
  before,
  onValuesChange,
  custom,
  hide,
  gridClassName,
  inline,
}: {
  custom?: Record<string, (value: string, set: (v: string) => void) => ReactNode>;
  hide?: (key: string, values: FormValues) => boolean;
  /** Render as an always-open card on the page instead of a modal; Save shows once something changed (Dad #977). */
  inline?: boolean;
  title: string;
  fields: FieldDef[];
  initial: Stored | null;
  onSubmit: (json: Record<string, unknown>) => Promise<unknown>;
  onClose: () => void;
  refOptions?: Record<string, RefOption[]>;
  disabled?: Record<string, boolean>;
  hints?: Record<string, string>;
  submitLabel?: string;
  idPrefix?: string;
  before?: ReactNode;
  onValuesChange?: (values: FormValues, key: string) => FormValues | void;
  gridClassName?: string;
}) {
  const [values, setValues] = useState<FormValues>(() => toFormValues(fields, initial));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const change = (key: string, v: string | boolean) => {
    setDirty(true);
    setValues((old) => {
      const next = { ...old, [key]: v };
      return onValuesChange?.(next, key) ?? next;
    });
  };
  const submit = async () => {
    setError(null);
    let json: Record<string, unknown>;
    try {
      json = fromFormValues(fields, values);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const missing = fields.find((f) => f.required && !f.importOnly && (json[f.key] === null || json[f.key] === undefined));
    if (missing) {
      setError(`Enter the ${missing.label.toLowerCase()}.`);
      return;
    }
    setSaving(true);
    try {
      await onSubmit(json);
      if (inline) setDirty(false);
      else onClose();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Saving failed. Try again.");
    } finally {
      setSaving(false);
    }
  };
  const form = (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {before}
      <EntityFields fields={fields} values={values} onChange={change} refOptions={refOptions} disabled={disabled} hints={hints} idPrefix={idPrefix} custom={custom} hide={hide} gridClassName={gridClassName} />
      <ErrorBox message={error} />
      {inline ? (
        dirty && (
          <div className="flex justify-end gap-2">
            <Button type="button" onClick={() => { setValues(toFormValues(fields, initial)); setDirty(false); setError(null); }}>
              {t("form.cancel")}
            </Button>
            <Button type="submit" variant="brand" disabled={saving} data-testid={`${idPrefix}-save`}>
              {saving ? t("form.saving") : submitLabel}
            </Button>
          </div>
        )
      ) : (
        <button type="submit" hidden />
      )}
    </form>
  );
  if (inline)
    return (
      <Card>
        <CardHeader title={title} />
        <div className="px-4 pb-4">{form}</div>
      </Card>
    );
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={title}
      footer={
        <>
          <Button onClick={onClose}>{t("form.cancel")}</Button>
          <Button variant="brand" onClick={submit} disabled={saving} data-testid={`${idPrefix}-save`}>
            {saving ? t("form.saving") : submitLabel}
          </Button>
        </>
      }
    >
      {form}
    </Modal>
  );
}
