/**
 * Import wizard helpers shared by the browser (parsing, mapping, preview) and the Worker (validation).
 * The browser turns spreadsheet cells into typed JSON; the Worker validates again and writes.
 */
import { CURRENCIES, CLIENT_FIELDS, CONTACT_FIELDS, PRODUCT_FIELDS, PROJECT_FIELDS, SUPPLIER_FIELDS, type FieldDef } from "./entities";
import { ATTENDANCE_FIELDS, EMPLOYEE_FIELDS } from "./people";
import { parseCalendarMonth } from "./format";

export type ImportTarget = "clients" | "contacts" | "suppliers" | "products" | "projects" | "invoices" | "payments" | "employees" | "attendance";

/** Reference fields arrive as text (a code or a name) and the Worker looks them up. */
const clientRef: FieldDef = { key: "clientCode", col: "", label: "Client code", kind: "text", required: true, max: 20, aliases: ["client code", "client", "customer code", "client no", "codice cliente", "cliente"] };
const divisionRef: FieldDef = { key: "division", col: "", label: "Division", kind: "text", required: true, max: 80, aliases: ["division", "company", "divisione", "società"] };
const supplierRef: FieldDef = { key: "supplier", col: "", label: "Supplier (code or name)", kind: "text", max: 200, aliases: ["supplier", "supplier code", "vendor", "fornitore", "supplier name"] };
const projectCode: FieldDef = { key: "projectCode", col: "", label: "Project code (e.g. 10357-4)", kind: "text", max: 30, aliases: ["project code", "job no", "job number", "codice progetto", "commessa", "code"] };


const DOC_NUMBER = { pattern: "^\\d{2}-\\d+$", patternMessage: "use the YY-NNN form, e.g. 25-123" };
const currencyField: FieldDef = { key: "currency", col: "", label: "Currency", kind: "select", default: "QAR", options: CURRENCIES.map((c) => ({ value: c, label: c })), aliases: ["currency", "cur", "valuta"] };

/** Historical invoices: one row per invoice, imported as approved with one summary line. */
export const INVOICE_IMPORT_FIELDS: FieldDef[] = [
  { key: "number", col: "", label: "Invoice number", kind: "code", required: true, ...DOC_NUMBER, aliases: ["invoice number", "invoice no", "inv no", "invoice", "number", "no", "numero fattura", "fattura", "n fattura"] },
  clientRef,
  divisionRef,
  { ...projectCode, aliases: ["project code", "job no", "job number", "codice progetto", "commessa", "project"] },
  { key: "docDate", col: "", label: "Invoice date", kind: "date", required: true, aliases: ["date", "invoice date", "data", "data fattura"] },
  { key: "dueDate", col: "", label: "Due date", kind: "date", aliases: ["due date", "due", "scadenza"] },
  currencyField,
  { key: "type", col: "", label: "Invoice type", kind: "select", default: "final", options: [{ value: "final", label: "Final" }, { value: "advance", label: "Advance" }, { value: "progress", label: "Progress" }], aliases: ["type", "invoice type", "tipo"] },
  { key: "subject", col: "", label: "Object / description", kind: "text", max: 300, aliases: ["object", "subject", "description", "oggetto", "descrizione"] },
  { key: "clientPoNumber", col: "", label: "Client PO number", kind: "text", max: 60, aliases: ["po", "po number", "client po", "your po", "lpo"] },
  { key: "vatAmount", col: "", label: "VAT amount", kind: "money", aliases: ["vat", "vat amount", "iva"] },
  { key: "retentionAmount", col: "", label: "Retention amount", kind: "money", aliases: ["retention", "retention amount", "ritenuta"] },
  { key: "total", col: "", label: "Invoice total", kind: "money", required: true, aliases: ["total", "amount", "invoice total", "totale", "importo", "grand total"] },
];

/** Historical payments: approved, allocated to the invoice numbers given. */
export const PAYMENT_IMPORT_FIELDS: FieldDef[] = [
  { key: "number", col: "", label: "Receipt number", kind: "code", ...DOC_NUMBER, aliases: ["receipt number", "receipt no", "payment number", "payment no", "ricevuta"] },
  clientRef,
  divisionRef,
  { key: "paymentDate", col: "", label: "Payment date", kind: "date", required: true, aliases: ["date", "payment date", "received", "data", "data incasso"] },
  { key: "amount", col: "", label: "Amount", kind: "money", required: true, aliases: ["amount", "amount received", "paid", "importo", "incasso"] },
  currencyField,
  { key: "method", col: "", label: "Method", kind: "select", default: "transfer", options: [{ value: "transfer", label: "Bank transfer" }, { value: "cash", label: "Cash" }, { value: "cheque", label: "Cheque" }, { value: "transfer", label: "Transfer" }, { value: "cheque", label: "Check" }], aliases: ["method", "payment method", "type", "metodo"] },
  { key: "bank", col: "", label: "Paid into (bank name or account no.)", kind: "text", max: 120, aliases: ["bank", "account", "paid into", "banca", "conto"] },
  { key: "chequeNumber", col: "", label: "Cheque number", kind: "text", max: 40, aliases: ["cheque", "cheque no", "cheque number", "check no", "assegno"] },
  { key: "chequeDate", col: "", label: "Cheque date", kind: "date", aliases: ["cheque date", "check date", "data assegno"] },
  { key: "chequeBank", col: "", label: "Cheque bank", kind: "text", max: 120, aliases: ["cheque bank", "drawn on"] },
  { key: "reference", col: "", label: "Reference", kind: "text", max: 120, aliases: ["reference", "ref", "riferimento"] },
  { key: "invoiceNumbers", col: "", label: "Invoice number(s) paid", kind: "text", max: 300, aliases: ["invoice", "invoice no", "invoice number", "invoices", "fattura", "fatture"] },
  { key: "notes", col: "", label: "Notes", kind: "text", max: 500, aliases: ["notes", "note", "remarks"] },
];

export const IMPORT_TARGETS: Record<ImportTarget, { label: string; help: string; fields: FieldDef[]; keyLabel: string }> = {
  clients: {
    label: "Clients",
    help: "One row per client. Existing clients are matched by client code. Rows without a code get the next free code.",
    fields: CLIENT_FIELDS,
    keyLabel: "client code",
  },
  contacts: {
    label: "Client contacts",
    help: "One row per person, with the client code. Import clients first. Existing contacts are matched by client and name.",
    fields: [clientRef, ...CONTACT_FIELDS],
    keyLabel: "client code + name",
  },
  suppliers: {
    label: "Suppliers",
    help: "One row per supplier. Existing suppliers are matched by supplier code. Rows without a code get the next free code.",
    fields: SUPPLIER_FIELDS,
    keyLabel: "supplier code",
  },
  products: {
    label: "Products",
    help: "One row per product. Existing products are matched by product code. Import suppliers first to link them.",
    fields: [...PRODUCT_FIELDS.filter((f) => f.key !== "defaultSupplierId"), supplierRef],
    keyLabel: "product code",
  },
  projects: {
    label: "Projects",
    help: "One row per project, with client code and division. Import clients first. Matched by project code (e.g. 10357-4), or by client + description.",
    fields: [clientRef, divisionRef, projectCode, ...PROJECT_FIELDS.filter((f) => f.kind !== "ref")],
    keyLabel: "project code",
  },
  invoices: {
    label: "Past invoices",
    help: "One row per invoice with its number, client code, division, date and total. Saved as approved, with one line for the total. Import clients and projects first. The numbering continues after the highest number imported.",
    fields: INVOICE_IMPORT_FIELDS,
    keyLabel: "division + invoice number",
  },
  payments: {
    label: "Past payments",
    help: "One row per payment received, with client code, division, date, amount and the invoice number(s) it paid. Import invoices first. Bank balances only move for payments on or after the account's opening date.",
    fields: PAYMENT_IMPORT_FIELDS,
    keyLabel: "division + receipt number",
  },
  employees: {
    label: "Employees",
    help: "One row per employee with employee number, name, division and basic salary. Existing employees are matched by employee number.",
    fields: [...EMPLOYEE_FIELDS.filter((f) => f.key !== "divisionId"), divisionRef],
    keyLabel: "employee number",
  },
  attendance: {
    label: "Attendance",
    help: "One row per employee per month, from the attendance sheet: employee number, month, days worked, overtime hours, absent days. Import employees first. Whole days only.",
    fields: ATTENDANCE_FIELDS,
    keyLabel: "employee number + month",
  },
};

export const normalizeHeader = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/** Suggests a target field for each source column (exact label/key/alias match, each field used once). */
export function autoMatch(headers: string[], fields: FieldDef[]): Record<number, string> {
  const used = new Set<string>();
  const out: Record<number, string> = {};
  const names = fields.map((f) => ({ key: f.key, names: new Set([f.label, f.key, ...(f.aliases ?? [])].map(normalizeHeader)) }));
  headers.forEach((h, i) => {
    const n = normalizeHeader(h);
    if (!n) return;
    const hit = names.find((f) => !used.has(f.key) && f.names.has(n));
    if (hit) {
      used.add(hit.key);
      out[i] = hit.key;
    }
  });
  return out;
}

/**
 * Parses numbers written either way: "1,900.00", "1.900,00", "1900", "1 900,5", "QAR 1,900".
 * The last "." or "," followed by 1–2 digits (or 3 when it is the only separator and a decimal is expected) is the decimal mark.
 */
export function parseLooseNumber(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? input : null;
  if (typeof input !== "string") return null;
  let s = input.trim().replace(/[^\d.,-]/g, "");
  if (!s || s === "-") return null;
  const neg = s.startsWith("-");
  s = s.replace(/-/g, "");
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  const sep = Math.max(lastDot, lastComma);
  let intPart = s;
  let dec = "";
  if (sep >= 0) {
    const after = s.slice(sep + 1);
    const both = lastDot >= 0 && lastComma >= 0;
    const repeated = s.split(s[sep]!).length > 2;
    // "1,900" / "1.900" alone (3 digits, one separator kind) is a thousands separator.
    const before = s.slice(0, sep).replace(/[.,]/g, "");
    if (both || (!repeated && (after.length !== 3 || before === "" || before === "0"))) {
      intPart = s.slice(0, sep);
      dec = after;
    }
  }
  intPart = intPart.replace(/[.,]/g, "");
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(dec)) return null;
  const v = Number(`${intPart || "0"}.${dec || "0"}`);
  return Number.isFinite(v) ? (neg ? -v : v) : null;
}

/** Dates: Excel Date objects, "2026-12-04", "04/12/2026" or "4.12.26" (day first, as in Qatar and Italy). */
export function parseLooseDate(input: unknown): string | null {
  if (input instanceof Date && !Number.isNaN(input.getTime())) {
    return `${input.getUTCFullYear()}-${String(input.getUTCMonth() + 1).padStart(2, "0")}-${String(input.getUTCDate()).padStart(2, "0")}`;
  }
  if (typeof input === "number" && input > 20000 && input < 80000) {
    // Excel serial date.
    return parseLooseDate(new Date(Date.UTC(1899, 11, 30) + input * 86400000));
  }
  if (typeof input !== "string") return null;
  const s = input.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/.exec(s);
  if (m) {
    let y = Number(m[3]);
    if (y < 100) y += 2000;
    return valid(y, Number(m[2]), Number(m[1]));
  }
  return null;
}

function valid(y: number, mo: number, d: number): string | null {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

export type CellResult = { ok: true; value: string | number | boolean | null } | { ok: false; error: string };

/** Converts one spreadsheet cell to the JSON value the API expects for this field. */
export function convertCell(f: FieldDef, raw: unknown): CellResult {
  if (raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "")) return { ok: true, value: null };
  const text = raw instanceof Date ? raw.toISOString().slice(0, 10) : String(raw).trim();
  switch (f.kind) {
    case "money": {
      const n = parseLooseNumber(raw);
      if (n === null) return { ok: false, error: `${f.label}: "${text}" is not an amount` };
      return { ok: true, value: Math.round(n * 100) };
    }
    case "qty": {
      const n = parseLooseNumber(raw);
      if (n === null) return { ok: false, error: `${f.label}: "${text}" is not a number` };
      return { ok: true, value: Math.round(n * 1000) };
    }
    case "boolean": {
      const t = text.toLowerCase();
      if (["1", "yes", "y", "true", "x", "si", "sì", "active", "primary"].includes(t)) return { ok: true, value: true };
      if (["0", "no", "n", "false", "inactive", "-"].includes(t)) return { ok: true, value: false };
      return { ok: false, error: `${f.label}: use yes or no` };
    }
    case "date": {
      const d = parseLooseDate(raw);
      return d ? { ok: true, value: d } : { ok: false, error: `${f.label}: "${text}" is not a date (use dd/mm/yyyy)` };
    }
    case "month": {
      const m = raw instanceof Date ? text.slice(0, 7) : parseCalendarMonth(text);
      return m ? { ok: true, value: m } : { ok: false, error: `${f.label}: "${text}" is not a month (use 08 August 2020)` };
    }
    case "select": {
      const t = normalizeHeader(text);
      const opt = f.options?.find((o) => normalizeHeader(o.value) === t || normalizeHeader(o.label) === t);
      if (opt) return { ok: true, value: opt.value };
      return { ok: false, error: `${f.label}: "${text}" is not one of ${f.options?.filter((o) => o.value).map((o) => o.label).join(", ")}` };
    }
    case "email": {
      const e = text.toLowerCase().split(/[;,\s]+/)[0] ?? "";
      return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e) ? { ok: true, value: e } : { ok: false, error: `${f.label}: "${text}" is not an email` };
    }
    case "code": {
      // Excel turns "10357" into 10357 and sometimes "10357.0".
      const v = typeof raw === "number" && Number.isInteger(raw) ? String(raw) : text.replace(/\.0+$/, "");
      if (f.pattern && !new RegExp(f.pattern).test(v)) return { ok: false, error: `${f.label}: "${text}" — ${f.patternMessage ?? "not valid"}` };
      return { ok: true, value: v };
    }
    default: {
      const v = typeof raw === "number" && Number.isInteger(raw) ? String(raw) : text;
      if (f.max && v.length > f.max) return { ok: false, error: `${f.label} is longer than ${f.max} characters` };
      return { ok: true, value: v };
    }
  }
}

/** Builds one import row (field key → value) from a sheet row and the column mapping. */
export function buildRow(cells: unknown[], mapping: Record<number, string>, fields: FieldDef[]): { data: Record<string, string | number | boolean | null>; errors: string[] } {
  const data: Record<string, string | number | boolean | null> = {};
  const errors: string[] = [];
  for (const [col, key] of Object.entries(mapping)) {
    const f = fields.find((x) => x.key === key);
    if (!f) continue;
    const r = convertCell(f, cells[Number(col)]);
    if (r.ok) {
      if (r.value !== null) data[key] = r.value;
    } else errors.push(r.error);
  }
  return { data, errors };
}

/** Lowercase name without punctuation or company suffixes, for "possible duplicate" warnings. */
export function nameKey(name: string): string {
  return normalizeHeader(name)
    .replace(/\b(w ?l ?l|llc|l ?l ?c|co|company|est|establishment|trading|contracting|spa|s ?p ?a|srl|s ?r ?l|ltd|limited|the|and)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export const IMPORT_CHUNK = 12;
