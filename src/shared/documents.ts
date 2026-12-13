/**
 * Documents run by one engine (SPEC §5, §6): Estimates, Client POs, Invoices, Delivery Notes (to clients)
 * and RFQs, Supplier POs (to suppliers). Shared by the Worker (validation, totals) and the app (forms, lists, PDFs).
 */
import type { FieldDef } from "./entities";
import { CURRENCIES, PAYMENT_TERMS } from "./entities";
import type { DocType } from "./numbering";

export type SalesDocType =
  | "estimate"
  | "client_po"
  | "invoice"
  | "delivery_note"
  | "rfq"
  | "supplier_po";
export const SALES_DOC_TYPES: SalesDocType[] = [
  "estimate",
  "client_po",
  "invoice",
  "delivery_note",
  "rfq",
  "supplier_po",
];

/** Who the document is addressed to. */
export type Party = "client" | "supplier";

/**
 * Columns and SQL for each party. `join` aliases the party as `c` and its contact as `ct` with the same
 * column names for both, so lists, record pages, PDFs and emails read them the same way.
 */
export const PARTY = {
  client: {
    label: "Client",
    key: "clientId",
    col: "client_id",
    contactKey: "contactId",
    contactCol: "contact_id",
    contactsTable: "contacts",
    path: "/clients",
    join: "JOIN clients c ON c.id = d.client_id LEFT JOIN contacts ct ON ct.id = d.contact_id",
  },
  supplier: {
    label: "Supplier",
    key: "supplierId",
    col: "supplier_id",
    contactKey: "supplierContactId",
    contactCol: "supplier_contact_id",
    contactsTable: "supplier_contacts",
    path: "/suppliers",
    join: `JOIN (SELECT id, code, name, address, city, po_box, country, phone, email, NULL AS tax_number, super_admin_only FROM suppliers) c ON c.id = d.supplier_id
           LEFT JOIN (SELECT id, title, name, email, phone, NULL AS mobile FROM supplier_contacts) ct ON ct.id = d.supplier_contact_id`,
  },
} as const;

export interface DocConfig {
  type: SalesDocType;
  label: string;
  plural: string;
  /** Title printed on the PDF. */
  pdfTitle: string;
  table: string;
  linesTable: string | null;
  lineFk: string | null;
  /** Permission module (src/shared/modules.ts). */
  module: string;
  /** App route base, e.g. "/estimates". */
  path: string;
  numberType: DocType;
  /** Lines carry prices (false for delivery notes, which list quantities only). */
  prices: boolean;
  /** Header discount / VAT / retention in the totals box. */
  discount: boolean;
  retention: boolean;
  party: Party;
  /** Lines keep an internal unit cost (estimates, invoices). */
  lineCost: boolean;
}

export const SALES_DOCS: Record<SalesDocType, DocConfig> = {
  estimate: {
    type: "estimate",
    label: "Estimate",
    plural: "Estimates",
    pdfTitle: "Estimate",
    table: "estimates",
    linesTable: "estimate_lines",
    lineFk: "estimate_id",
    module: "estimates",
    path: "/estimates",
    numberType: "estimate",
    prices: true,
    discount: true,
    retention: false,
    party: "client",
    lineCost: true,
  },
  client_po: {
    type: "client_po",
    label: "Client PO",
    plural: "Client POs",
    pdfTitle: "Client Purchase Order",
    table: "client_purchase_orders",
    linesTable: null,
    lineFk: null,
    module: "client_pos",
    path: "/client-pos",
    numberType: "client_po",
    prices: true,
    discount: false,
    retention: false,
    party: "client",
    lineCost: false,
  },
  invoice: {
    type: "invoice",
    label: "Invoice",
    plural: "Invoices",
    pdfTitle: "Invoice",
    table: "invoices",
    linesTable: "invoice_lines",
    lineFk: "invoice_id",
    module: "invoices",
    path: "/invoices",
    numberType: "invoice",
    prices: true,
    discount: true,
    retention: true,
    party: "client",
    lineCost: true,
  },
  delivery_note: {
    type: "delivery_note",
    label: "Delivery Note",
    plural: "Delivery Notes",
    pdfTitle: "Delivery Note",
    table: "delivery_notes",
    linesTable: "delivery_note_lines",
    lineFk: "delivery_note_id",
    module: "delivery_notes",
    path: "/delivery-notes",
    numberType: "delivery_note",
    prices: false,
    discount: false,
    retention: false,
    party: "client",
    lineCost: false,
  },
  rfq: {
    type: "rfq",
    label: "RFQ",
    plural: "RFQs",
    pdfTitle: "Request for Quotation",
    table: "rfqs",
    linesTable: "rfq_lines",
    lineFk: "rfq_id",
    module: "rfqs",
    path: "/rfqs",
    numberType: "rfq",
    prices: false,
    discount: false,
    retention: false,
    party: "supplier",
    lineCost: false,
  },
  supplier_po: {
    type: "supplier_po",
    label: "Supplier PO",
    plural: "Supplier POs",
    pdfTitle: "Purchase Order",
    table: "supplier_purchase_orders",
    linesTable: "supplier_po_lines",
    lineFk: "supplier_po_id",
    module: "supplier_pos",
    path: "/supplier-pos",
    numberType: "supplier_po",
    prices: true,
    discount: true,
    retention: false,
    party: "supplier",
    lineCost: false,
  },
};

export function isSalesDocType(v: string): v is SalesDocType {
  return (SALES_DOC_TYPES as string[]).includes(v);
}

export const INVOICE_TYPES = [
  { value: "advance", label: "Advance" },
  { value: "progress", label: "Progress" },
  { value: "final", label: "Final" },
  { value: "amc", label: "AMC" },
  { value: "rent", label: "Rent" },
];

/** Estimate states after approval (SPEC §6). "Uncompleted" = anything but accepted / lost / cancelled. */
export const ESTIMATE_DONE_STATUSES = ["accepted", "lost", "cancelled"];
/** Statuses that count as "approved" (usable downstream: numbered, stamped, emailed, converted). */
export const APPROVED_STATUSES = ["approved", "sent", "accepted", "lost"];
export const EDITABLE_STATUSES = ["draft", "rejected"];

const currencyOptions = CURRENCIES.map((c) => ({ value: c, label: c }));

const COMMON_FIELDS: FieldDef[] = [
  { key: "divisionId", col: "division_id", label: "Division", kind: "ref", ref: "division", required: true },
  { key: "clientId", col: "client_id", label: "Client", kind: "ref", ref: "client", required: true },
  { key: "projectId", col: "project_id", label: "Project", kind: "ref", required: true },
  { key: "contactId", col: "contact_id", label: "Attention (contact)", kind: "ref", ref: "contact" },
  { key: "docDate", col: "doc_date", label: "Date", kind: "date", required: true },
  { key: "currency", col: "currency", label: "Currency", kind: "select", options: currencyOptions, default: "QAR" },
];

/** Supplier documents: the project is picked directly (any client's project). */
const SUPPLIER_FIELDS: FieldDef[] = [
  {
    key: "divisionId",
    col: "division_id",
    label: "Division",
    kind: "ref",
    ref: "division",
    required: true,
  },
  {
    key: "supplierId",
    col: "supplier_id",
    label: "Supplier",
    kind: "ref",
    ref: "supplier",
    required: true,
  },
  {
    key: "projectId",
    col: "project_id",
    label: "Project",
    kind: "ref",
    required: true,
  },
  {
    key: "supplierContactId",
    col: "supplier_contact_id",
    label: "Attention (contact)",
    kind: "ref",
  },
  {
    key: "docDate",
    col: "doc_date",
    label: "Date",
    kind: "date",
    required: true,
  },
  {
    key: "currency",
    col: "currency",
    label: "Currency",
    kind: "select",
    options: currencyOptions,
    default: "QAR",
  },
];

const SUBJECT: FieldDef = {
  key: "subject",
  col: "subject",
  label: "Object",
  kind: "text",
  max: 300,
  wide: true,
  hint: "Shown as “Object” on the document. Empty = the project code and name.",
};
const TERMS: FieldDef = {
  key: "paymentTerms",
  col: "payment_terms",
  label: "Payment terms",
  kind: "text",
  max: 300,
  suggestions: PAYMENT_TERMS,
};
const NOTES: FieldDef = {
  key: "notes",
  col: "notes",
  label: "Notes on the document",
  kind: "textarea",
  max: 4000,
  wide: true,
};
const INTERNAL: FieldDef = {
  key: "internalNotes",
  col: "internal_notes",
  label: "Internal notes (never printed)",
  kind: "textarea",
  max: 4000,
  wide: true,
};

export const DOC_HEADER_FIELDS: Record<SalesDocType, FieldDef[]> = {
  estimate: [
    // Payment terms under Division and Delivery under Client, beside the Project hint (Dad #1047).
    ...COMMON_FIELDS.slice(0, 3),
    TERMS,
    { key: "deliveryTerms", col: "delivery_terms", label: "Delivery", kind: "text", max: 300 },
    ...COMMON_FIELDS.slice(3),
    { key: "validUntil", col: "valid_until", label: "Valid until", kind: "date" },
    SUBJECT,
    NOTES,
    INTERNAL,
  ],
  client_po: [
    ...COMMON_FIELDS,
    { key: "clientPoNumber", col: "client_po_number", label: "Client's PO number", kind: "text", required: true, max: 80 },
    { key: "clientPoDate", col: "client_po_date", label: "Client's PO date", kind: "date" },
    { key: "total", col: "total", label: "PO amount", kind: "money", required: true },
    { key: "estimateId", col: "estimate_id", label: "Linked estimate", kind: "ref" },
    // A client PO is the client's document we store, not one we print: no Object, terms or printed notes (Dad #1061).
    INTERNAL,
  ],
  invoice: [
    ...COMMON_FIELDS,
    { key: "type", col: "type", label: "Invoice type", kind: "select", options: INVOICE_TYPES, default: "final" },
    { key: "dueDate", col: "due_date", label: "Due date", kind: "date" },
    SUBJECT,
    TERMS,
    NOTES,
    INTERNAL,
  ],
  delivery_note: [
    ...COMMON_FIELDS,
    { key: "deliveryAddress", col: "delivery_address", label: "Delivery address", kind: "text", max: 300, wide: true },
    { key: "deliveredAt", col: "delivered_at", label: "Delivery date", kind: "date" },
    { key: "receivedByName", col: "received_by_name", label: "Received by", kind: "text", max: 120 },
    SUBJECT,
    NOTES,
    INTERNAL,
  ],
  rfq: [
    ...SUPPLIER_FIELDS,
    {
      key: "replyDueDate",
      col: "reply_due_date",
      label: "Reply by",
      kind: "date",
    },
    SUBJECT,
    NOTES,
    INTERNAL,
  ],
  // Header block as on the existing PO (docs/assets/po-sample-eq-technical.pdf).
  supplier_po: [
    ...SUPPLIER_FIELDS,
    SUBJECT,
    {
      key: "deliveryText",
      col: "delivery_text",
      label: "Delivery",
      kind: "text",
      max: 300,
      default: "YOUR STORES - DOHA QATAR.",
    },
    {
      key: "goodsText",
      col: "goods_text",
      label: "Goods",
      kind: "text",
      max: 300,
      default: "IMMEDIATE",
    },
    {
      key: "paymentText",
      col: "payment_text",
      label: "Payment",
      kind: "text",
      max: 300,
      default: "CASH",
    },
    NOTES,
    INTERNAL,
  ],
};

export interface LineInput {
  productId?: number | null;
  code?: string | null;
  description: string;
  unit: string;
  qtyMilli: number;
  /** Minor units per 1 unit. */
  unitPrice: number;
  /** Basis points: 10% = 1000. */
  discountBp: number;
  /** Internal cost per unit, minor units (never printed). */
  unitCost?: number;
}

export interface TotalsInput {
  lines: LineInput[];
  discountAmount?: number;
  vatBp?: number;
  retentionBp?: number;
}

export interface Totals {
  subtotal: number;
  discountAmount: number;
  /** Subtotal − discount. */
  net: number;
  retentionAmount: number;
  vatAmount: number;
  /** Net + VAT − retention: the amount the client pays now. */
  total: number;
  /** Σ qty × unit cost (internal). */
  expectedCost: number;
  lineTotals: number[];
}

/** qty × price − line discount, rounded to the minor unit. Works for negative lines (deductions). */
export function lineTotal(l: Pick<LineInput, "qtyMilli" | "unitPrice" | "discountBp">): number {
  const gross = Math.round((l.qtyMilli * l.unitPrice) / 1000);
  return Math.round((gross * (10000 - (l.discountBp || 0))) / 10000);
}

/**
 * Totals box (SPEC §6): Subtotal → Discount → Retention % → VAT % → TOTAL.
 * VAT is charged on the net amount (after discount). Retention is held back from the net amount
 * and released later, so TOTAL = net + VAT − retention.
 */
export function computeTotals(input: TotalsInput): Totals {
  const lineTotals = input.lines.map(lineTotal);
  const subtotal = lineTotals.reduce((s, v) => s + v, 0);
  const discountAmount = Math.max(0, input.discountAmount ?? 0);
  const net = subtotal - discountAmount;
  const retentionAmount = Math.round((net * (input.retentionBp ?? 0)) / 10000);
  const vatAmount = Math.round((net * (input.vatBp ?? 0)) / 10000);
  const expectedCost = input.lines.reduce((s, l) => s + Math.round((l.qtyMilli * (l.unitCost ?? 0)) / 1000), 0);
  return { subtotal, discountAmount, net, retentionAmount, vatAmount, total: net + vatAmount - retentionAmount, expectedCost, lineTotals };
}

/** Margin % (basis points) of a selling amount over a cost. Null when there is nothing to compare. */
export function marginBp(sell: number, cost: number): number | null {
  if (!sell || !cost) return null;
  return Math.round(((sell - cost) * 10000) / sell);
}

export type PaymentStatus = "unpaid" | "partially_paid" | "paid" | "overdue";

/** Invoice payment status from total, amount paid, due date and today (ISO dates). */
export function paymentStatus(total: number, paid: number, dueDate: string | null, today: string): PaymentStatus {
  const balance = total - paid;
  if (total > 0 && balance <= 0) return "paid";
  if (total <= 0) return "paid";
  if (dueDate && dueDate < today) return "overdue";
  return paid > 0 ? "partially_paid" : "unpaid";
}

/** "26-1002 REV. 1" or "Draft #12" for documents not yet numbered. */
export function docLabel(d: { number: string | null; revision: number; id: number }): string {
  if (!d.number) return `Draft #${d.id}`;
  return d.revision > 0 ? `${d.number} REV. ${d.revision}` : d.number;
}

export const PAYMENT_METHODS = [
  { value: "transfer", label: "Bank transfer" },
  { value: "cash", label: "Cash" },
  { value: "cheque", label: "Cheque" },
];

/**
 * Splits a payment over invoices, oldest first, never more than each balance.
 * Returns the allocations and what is left over (an over-payment / credit).
 */
export function autoAllocate(amount: number, invoices: { id: number; balance: number }[]): { allocations: { invoiceId: number; amount: number }[]; unallocated: number } {
  let left = amount;
  const allocations: { invoiceId: number; amount: number }[] = [];
  for (const inv of invoices) {
    if (left <= 0) break;
    if (inv.balance <= 0) continue;
    const a = Math.min(left, inv.balance);
    allocations.push({ invoiceId: inv.id, amount: a });
    left -= a;
  }
  return { allocations, unallocated: left };
}
