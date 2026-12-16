/**
 * Phase 3 rules shared by the Worker and the app: expenses, AMC visit schedules and project profit.
 * Pure functions only.
 */
import type { FieldDef } from "./entities";
import { CURRENCIES } from "./entities";
import { PAYMENT_METHODS } from "./documents";

// ---------------------------------------------------------------------------
// Expenses
// ---------------------------------------------------------------------------

export const EXPENSE_CATEGORIES = [
  "Materials",
  "Subcontractor",
  "Transport",
  "Labour",
  "Fuel",
  "Tools and equipment",
  "Government fees",
  "Rent",
  "Utilities",
  "Office",
  // Urban Capital unit costs (Dad #490/#492)
  "Maintenance (ordinary)",
  "Maintenance (extraordinary)",
  "Kahramaa",
  "Wifi",
  "Furniture",
  "Other",
].map((c) => ({ value: c, label: c }));

/** Expense form (SPEC §6: project required, cash / transfer / cheque from a bank or cash account). */
/** Dad #1140: the month an expense belongs to, and the activities. */
export const EXPENSE_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
// Dad #1156: a fixed list for now, A-Z, with TECH.
export const EXPENSE_ACTIVITIES = ["AC", "EL", "MEP", "PL", "TECH"] as const;
export const EXPENSE_PAYMENT = [
  { value: "pending", label: "Pending" },
  { value: "paid", label: "Paid" },
];

export const EXPENSE_FIELDS: FieldDef[] = [
  { key: "projectId", col: "project_id", label: "Project", kind: "ref", required: true },
  { key: "expenseDate", col: "expense_date", label: "Date", kind: "date", required: true },
  { key: "category", col: "category", label: "Category", kind: "select", options: EXPENSE_CATEGORIES, required: true, default: "Materials" },
  // Dad #1140: Month and Activity under Date.
  { key: "expenseMonth", col: "expense_month", label: "Month", kind: "select", options: [{ value: "", label: "—" }, ...EXPENSE_MONTHS.map((m) => ({ value: m, label: m }))] },
  { key: "activity", col: "activity", label: "Activity", kind: "text", max: 30, suggestions: EXPENSE_ACTIVITIES, fixed: true },
  // Dad #1045: Supplier · Type of expense · Location, then Description · Amount · Requested by.
  { key: "supplierId", col: "supplier_id", label: "Supplier (paid to)", kind: "ref", ref: "supplier" },
  { key: "expenseType", col: "expense_type", label: "Type of expense", kind: "text", max: 60 },
  { key: "location", col: "location", label: "Location", kind: "text", max: 80 },
  // Dad #1140: the vehicle plate goes in the description; the separate Vehicle plate field is gone.
  { key: "description", col: "description", label: "Description / Vehicle plate #", kind: "text", required: true, max: 300 },
  { key: "amount", col: "amount", label: "Amount", kind: "money", required: true },
  { key: "requestedBy", col: "requested_by", label: "Requested by", kind: "text", max: 80 },
  { key: "description2", col: "description_2", label: "Description 2", kind: "text", max: 300, wide: true },
  { key: "ucUnitId", col: "uc_unit_id", label: "Unit (Urban Capital)", kind: "ref" },
  { key: "receiptToAuditors", col: "receipt_to_auditors", label: "Receipts (given to auditors)", kind: "boolean", default: false },
  { key: "paymentStatus", col: "payment_status", label: "Payment", kind: "select", options: EXPENSE_PAYMENT, default: "pending" },
  { key: "currency", col: "currency", label: "Currency", kind: "select", options: CURRENCIES.map((c) => ({ value: c, label: c })), default: "QAR" },
  { key: "method", col: "method", label: "Paid by", kind: "select", options: PAYMENT_METHODS, required: true, default: "cash" },
  { key: "bankAccountId", col: "bank_account_id", label: "From account", kind: "ref", required: true },
  { key: "chequeNumber", col: "cheque_number", label: "Cheque number", kind: "text", max: 40 },
  { key: "chequeDate", col: "cheque_date", label: "Cheque date", kind: "date" },
];

// ---------------------------------------------------------------------------
// AMC contracts
// ---------------------------------------------------------------------------

export const AMC_FREQUENCIES = [
  { value: "monthly", label: "Monthly", months: 1 },
  { value: "quarterly", label: "Quarterly", months: 3 },
  { value: "twice_yearly", label: "Twice a year", months: 6 },
  { value: "yearly", label: "Yearly", months: 12 },
] as const;
export type AmcFrequency = (typeof AMC_FREQUENCIES)[number]["value"];

export const AMC_BILLING = [
  { value: "per_period", label: "Per period" },
  { value: "per_visit", label: "Per visit" },
];

/** Adds months to an ISO date, keeping the day when it exists (31 Jan + 1 month → 28/29 Feb). */
export function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number) as [number, number, number];
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/**
 * Visit schedule of a contract: periods of the chosen frequency from the start date until the end date,
 * with `visitsPerPeriod` visits spread evenly inside each period (the first on the period's first day).
 */
export function amcSchedule(start: string, end: string, frequency: AmcFrequency, visitsPerPeriod: number): { date: string; periodNo: number }[] {
  const months = AMC_FREQUENCIES.find((f) => f.value === frequency)?.months;
  if (!months || !(visitsPerPeriod >= 1) || end < start) return [];
  const out: { date: string; periodNo: number }[] = [];
  for (let p = 0; p < 600; p++) {
    const from = addMonths(start, p * months);
    if (from > end) break;
    const days = (Date.parse(addMonths(start, (p + 1) * months)) - Date.parse(from)) / 86_400_000;
    for (let v = 0; v < visitsPerPeriod; v++) {
      const date = new Date(Date.parse(from) + Math.floor((v * days) / visitsPerPeriod) * 86_400_000).toISOString().slice(0, 10);
      if (date <= end) out.push({ date, periodNo: p + 1 });
    }
  }
  return out;
}

/** "Q1 2026" style label of a contract period for invoice lines. */
export function periodLabel(start: string, frequency: AmcFrequency, periodNo: number): string {
  const months = AMC_FREQUENCIES.find((f) => f.value === frequency)?.months ?? 12;
  const from = addMonths(start, (periodNo - 1) * months);
  const to = addMonths(start, periodNo * months);
  const last = new Date(Date.parse(to) - 86_400_000).toISOString().slice(0, 10);
  const fmt = (iso: string) => {
    const [y, m, d] = iso.split("-");
    return `${d}-${m}-${y!.slice(2)}`;
  };
  return `${fmt(from)} to ${fmt(last)}`;
}

// ---------------------------------------------------------------------------
// Project profit (decision 27)
// ---------------------------------------------------------------------------

export interface ProfitRow {
  /** Approved invoices, before VAT, in QAR. */
  revenue: number;
  /** Approved supplier POs, before VAT, in QAR. */
  purchases: number;
  /** Approved expenses not paying a supplier PO, in QAR. */
  expenses: number;
  /** Cost of products delivered from stock (not bought on a PO of the same project), in QAR. */
  goods: number;
}

export function profitOf(r: ProfitRow): { cost: number; profit: number; marginBp: number | null } {
  const cost = r.purchases + r.expenses + r.goods;
  const profit = r.revenue - cost;
  return { cost, profit, marginBp: r.revenue > 0 ? Math.round((profit * 10000) / r.revenue) : null };
}

/** AMC contract form (SPEC §6 amc_contracts). */
export const AMC_FIELDS: FieldDef[] = [
  { key: "projectId", col: "project_id", label: "Project", kind: "ref", required: true },
  { key: "startDate", col: "start_date", label: "Start date", kind: "date", required: true },
  { key: "endDate", col: "end_date", label: "End date", kind: "date", required: true },
  { key: "visitFrequency", col: "visit_frequency", label: "Visit frequency", kind: "select", options: AMC_FREQUENCIES.map((f) => ({ value: f.value, label: f.label })), required: true, default: "quarterly" },
  { key: "visitsPerPeriod", col: "visits_per_period", label: "Visits in each period", kind: "select", options: ["1", "2", "3", "4"].map((v) => ({ value: v, label: v })), required: true, default: "1" },
  // Dad #1329: Emergency visits under Start date, Currency beside it; then Invoicing, Value (as wide as Start date) and Renewal reminder.
  { key: "emergencyVisits", col: "emergency_visits", label: "Emergency visits", kind: "qty" },
  { key: "currency", col: "currency", label: "Currency", kind: "select", options: CURRENCIES.map((c) => ({ value: c, label: c })), default: "QAR" },
  { key: "billingBasis", col: "billing_basis", label: "Invoicing", kind: "select", options: AMC_BILLING, required: true, default: "per_period" },
  { key: "valuePerUnit", col: "value_per_unit", label: "Value per period / visit", kind: "money", required: true },
  { key: "renewalReminderDays", col: "renewal_reminder_days", label: "Renewal reminder", kind: "select", options: ["15", "30", "60", "90"].map((v) => ({ value: v, label: `${v} days before the end` })), default: "30" },
  { key: "scope", col: "scope", label: "Scope of work", kind: "textarea", max: 4000, wide: true },
];
