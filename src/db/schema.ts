/**
 * Full database schema for the Elec Qatar Group CRM (SPEC §6).
 *
 * Conventions
 * - Integer primary keys; every table has created_at/updated_at/created_by/updated_by.
 * - Timestamps are Unix milliseconds (integer). Calendar dates are ISO text "YYYY-MM-DD".
 * - Money is stored as integer minor units (cents / dirhams), never floating point.
 * - Percentages are stored in basis points (1% = 100) so 12.5% = 1250.
 * - Exchange rates to QAR are stored × 1,000,000 (rate_micros), e.g. 1 EUR = 3.95 QAR → 3_950_000.
 * - Quantities are stored × 1000 (qty_milli) so up to 3 decimals are exact.
 * - Records are never hard-deleted: use status "cancelled"/"archived".
 * - Every per-division table has division_id. Every foreign key and filter column has an index.
 */
import { sql } from "drizzle-orm";
import {
  sqliteTable,
  integer,
  text,
  index,
  uniqueIndex,
  real,
  primaryKey,
  type AnySQLiteColumn,
} from "drizzle-orm/sqlite-core";

// ---------------------------------------------------------------------------
// Shared column helpers
// ---------------------------------------------------------------------------

const id = () => integer("id").primaryKey({ autoIncrement: true });
const now = sql`(unixepoch() * 1000)`;

const audit = () => ({
  createdAt: integer("created_at").notNull().default(now),
  updatedAt: integer("updated_at").notNull().default(now),
  createdBy: integer("created_by"),
  updatedBy: integer("updated_by"),
});

/** Columns shared by every approvable document (estimates, invoices, POs, …). */
const documentColumns = () => ({
  divisionId: integer("division_id").notNull().references(() => divisions.id),
  projectId: integer("project_id").references(() => projects.id),
  /** Allocated when first approved (SPEC §4). Null while in draft. e.g. "26-1002". */
  number: text("number"),
  numberYear: integer("number_year"),
  numberSeq: integer("number_seq"),
  /** REV. 0, REV. 1 … All revisions of one document share revision_group_id. */
  revision: integer("revision").notNull().default(0),
  revisionGroupId: integer("revision_group_id"),
  isLatestRevision: integer("is_latest_revision", { mode: "boolean" }).notNull().default(true),
  /** draft | submitted | approved | rejected | cancelled (+ type-specific states such as sent/accepted). */
  status: text("status").notNull().default("draft"),
  docDate: text("doc_date").notNull(),
  currency: text("currency").notNull().default("QAR"),
  exchangeRateMicros: integer("exchange_rate_micros").notNull().default(1_000_000),
  paymentTerms: text("payment_terms"),
  subject: text("subject"),
  notes: text("notes"),
  internalNotes: text("internal_notes"),
  subtotal: integer("subtotal").notNull().default(0),
  discountAmount: integer("discount_amount").notNull().default(0),
  vatBp: integer("vat_bp").notNull().default(0),
  vatAmount: integer("vat_amount").notNull().default(0),
  total: integer("total").notNull().default(0),
  pdfKey: text("pdf_key"),
  submittedAt: integer("submitted_at"),
  submittedBy: integer("submitted_by"),
  approvedAt: integer("approved_at"),
  approvedBy: integer("approved_by"),
  rejectedAt: integer("rejected_at"),
  rejectedBy: integer("rejected_by"),
  rejectionComment: text("rejection_comment"),
  ...audit(),
});

/** Columns shared by every document line. */
const lineColumns = () => ({
  position: integer("position").notNull().default(0),
  productId: integer("product_id").references(() => products.id),
  code: text("code"),
  description: text("description").notNull(),
  unit: text("unit").notNull().default("PCS"),
  qtyMilli: integer("qty_milli").notNull().default(1000),
  unitPrice: integer("unit_price").notNull().default(0),
  discountBp: integer("discount_bp").notNull().default(0),
  lineTotal: integer("line_total").notNull().default(0),
  ...audit(),
});

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

export const divisions = sqliteTable(
  "divisions",
  {
    id: id(),
    /** Short stable key used in URLs and code: "elec-qatar", "eq-technical", "carlen", "urban-capital". */
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    legalName: text("legal_name").notNull(),
    tagline: text("tagline"),
    activityLine: text("activity_line"),
    address: text("address"),
    poBox: text("po_box"),
    city: text("city"),
    country: text("country").default("Qatar"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    crNumber: text("cr_number"),
    vatNumber: text("vat_number"),
    /** Logo: R2 key or a path under /brand for built-in logos. */
    logoKey: text("logo_key"),
    stampKey: text("stamp_key"),
    primaryColor: text("primary_color").notNull().default("#1A1A1A"),
    accentColor: text("accent_color").notNull().default("#F2E030"),
    footerText: text("footer_text"),
    defaultPaymentTerms: text("default_payment_terms"),
    sortOrder: integer("sort_order").notNull().default(0),
    isGroup: integer("is_group", { mode: "boolean" }).notNull().default(false),
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [uniqueIndex("divisions_slug_uq").on(t.slug)],
);

export const divisionSenderEmails = sqliteTable(
  "division_sender_emails",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    address: text("address").notNull(),
    displayName: text("display_name").notNull(),
    isVerified: integer("is_verified", { mode: "boolean" }).notNull().default(false),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    ...audit(),
  },
  (t) => [index("dse_division_idx").on(t.divisionId), uniqueIndex("dse_address_uq").on(t.divisionId, t.address)],
);

export const users = sqliteTable(
  "users",
  {
    id: id(),
    /** Lower-case email; matches the email verified by Cloudflare Access. */
    email: text("email").notNull(),
    /** Optional employee code (as in the Workforce Tracker); can be used instead of the email to log in. */
    employeeCode: text("employee_code"),
    name: text("name"),
    jobTitle: text("job_title"),
    phone: text("phone"),
    isSuperAdmin: integer("is_super_admin", { mode: "boolean" }).notNull().default(false),
    /** Admin (#776): edits everything in every division, but no user access, Admin area or approvals. */
    isAdmin: integer("is_admin", { mode: "boolean" }).notNull().default(false),
    /** active | disabled */
    status: text("status").notNull().default("active"),
    defaultDivisionId: integer("default_division_id").references(() => divisions.id),
    lastLoginAt: integer("last_login_at"),
    /** "pbkdf2$<iterations>$<salt b64>$<hash b64>"; null = cannot log in with a password. */
    passwordHash: text("password_hash"),
    passwordChangedAt: integer("password_changed_at"),
    /** Set when the office gives a temporary password: the user must choose a new one. */
    mustChangePassword: integer("must_change_password", { mode: "boolean" }).notNull().default(false),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: integer("locked_until"),
    ...audit(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email), uniqueIndex("users_employee_code_uq").on(t.employeeCode)],
);

/** Login sessions (password sign-in). Only a SHA-256 hash of the cookie token is stored. */
export const sessions = sqliteTable(
  "sessions",
  {
    id: id(),
    tokenHash: text("token_hash").notNull(),
    userId: integer("user_id").notNull().references(() => users.id),
    expiresAt: integer("expires_at").notNull(),
    lastSeenAt: integer("last_seen_at"),
    userAgent: text("user_agent"),
    ...audit(),
  },
  (t) => [uniqueIndex("sessions_token_uq").on(t.tokenHash), index("sessions_user_idx").on(t.userId)],
);

/** Permission level per user × division × module. Absence of a row = default (edit) — SPEC §5. */
export const userPermissions = sqliteTable(
  "user_permissions",
  {
    id: id(),
    userId: integer("user_id").notNull().references(() => users.id),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    /** Module key, see src/shared/modules.ts */
    module: text("module").notNull(),
    /** none | view | edit */
    level: text("level").notNull().default("edit"),
    ...audit(),
  },
  (t) => [
    uniqueIndex("user_perm_uq").on(t.userId, t.divisionId, t.module),
    index("user_perm_division_idx").on(t.divisionId),
  ],
);

export const divisionApprovers = sqliteTable(
  "division_approvers",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    userId: integer("user_id").notNull().references(() => users.id),
    ...audit(),
  },
  (t) => [uniqueIndex("div_approver_uq").on(t.divisionId, t.userId), index("div_approver_user_idx").on(t.userId)],
);

/** YY-NNN numbering per division / document type / year (SPEC §4). */
export const numberSequences = sqliteTable(
  "number_sequences",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    /** estimate | client_po | invoice | delivery_note | rfq | supplier_po | expense | payment | letter | salary_run */
    docType: text("doc_type").notNull(),
    /** Four-digit year, e.g. 2026. */
    year: integer("year").notNull(),
    /** The number that will be handed out next. */
    nextNumber: integer("next_number").notNull().default(1),
    padding: integer("padding").notNull().default(3),
    ...audit(),
  },
  (t) => [uniqueIndex("num_seq_uq").on(t.divisionId, t.docType, t.year)],
);

/** Key/value settings (VAT default, email defaults, …). Values are JSON text. */
export const settings = sqliteTable(
  "settings",
  {
    id: id(),
    key: text("key").notNull(),
    value: text("value").notNull(),
    ...audit(),
  },
  (t) => [uniqueIndex("settings_key_uq").on(t.key)],
);

export const exchangeRates = sqliteTable(
  "exchange_rates",
  {
    id: id(),
    currency: text("currency").notNull(),
    /** Value of 1 unit of currency in QAR × 1,000,000. */
    rateMicros: integer("rate_micros").notNull(),
    effectiveDate: text("effective_date").notNull(),
    ...audit(),
  },
  (t) => [index("fx_currency_date_idx").on(t.currency, t.effectiveDate)],
);

/** Deals area (#791/#797), Super Admin only: incoming requests, reminders, notes; files via attachments. */
export const deals = sqliteTable(
  "deals",
  {
    id: id(),
    receivedDate: text("received_date").notNull(),
    company: text("company").notNull(),
    contact: text("contact"),
    /** Dad #1295 (migration 0037): free text. */
    client: text("client"),
    /** Dad #1325 (migration 0038): free text. */
    project: text("project"),
    /** Dad #1470 (migration 0042): free text. */
    margin: text("margin"),
    source: text("source").notNull().default("email"),
    subject: text("subject").notNull(),
    stage: text("stage").notNull().default("new"),
    urgent: integer("urgent", { mode: "boolean" }).notNull().default(false),
    reminderDate: text("reminder_date"),
    notes: text("notes"),
    ...audit(),
  },
  (t) => [index("deals_stage_idx").on(t.stage)],
);

// ---------------------------------------------------------------------------
// Clients, suppliers and products (shared by all divisions)
// ---------------------------------------------------------------------------

export const clients = sqliteTable(
  "clients",
  {
    id: id(),
    /** Numeric code unique across the whole group, e.g. "10357". */
    code: text("code").notNull(),
    /** company | individual */
    type: text("type").notNull().default("company"),
    name: text("name").notNull(),
    country: text("country").notNull().default("Qatar"),
    currency: text("currency").notNull().default("QAR"),
    address: text("address"),
    poBox: text("po_box"),
    city: text("city"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    crNumber: text("cr_number"),
    taxNumber: text("tax_number"),
    paymentTerms: text("payment_terms"),
    creditLimit: integer("credit_limit"),
    industry: text("industry"),
    /** Dad #1364 (migration 0040): the person documents go to, beside Division on the card. */
    attentionOf: text("attention_of"),
    /** Dad #1397 (migration 0041): Urban Capital tenants, how the unit is rented (MONTH, 1 WEEK, 2 WEEKS, OTHERS). */
    rentPeriod: text("rent_period"),
    notes: text("notes"),
    /** active | inactive | archived */
    status: text("status").notNull().default("active"),
    superAdminOnly: integer("super_admin_only", { mode: "boolean" }).notNull().default(false),
    ...audit(),
  },
  (t) => [
    uniqueIndex("clients_code_uq").on(t.code),
    index("clients_name_idx").on(t.name),
    index("clients_status_idx").on(t.status),
  ],
);

/** Divisions set by hand on a client (#706), shown together with the divisions of its projects. */
export const clientDivisions = sqliteTable(
  "client_divisions",
  {
    clientId: integer("client_id").notNull().references(() => clients.id),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
  },
  (t) => [primaryKey({ columns: [t.clientId, t.divisionId] }), index("client_divisions_division_idx").on(t.divisionId)],
);

export const contacts = sqliteTable(
  "contacts",
  {
    id: id(),
    clientId: integer("client_id").notNull().references(() => clients.id),
    title: text("title"),
    name: text("name").notNull(),
    role: text("role"),
    phone: text("phone"),
    mobile: text("mobile"),
    email: text("email"),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [index("contacts_client_idx").on(t.clientId), index("contacts_name_idx").on(t.name)],
);

export const suppliers = sqliteTable(
  "suppliers",
  {
    id: id(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    country: text("country").notNull().default("Qatar"),
    currency: text("currency").notNull().default("QAR"),
    address: text("address"),
    /** Dad #1299 (migration 0036). */
    attention: text("attention"),
    poBox: text("po_box"),
    city: text("city"),
    phone: text("phone"),
    email: text("email"),
    website: text("website"),
    paymentTerms: text("payment_terms"),
    notes: text("notes"),
    status: text("status").notNull().default("active"),
    superAdminOnly: integer("super_admin_only", { mode: "boolean" }).notNull().default(false),
    /** Dad #1657 (migration 0047): the user whose supplier this is; plain users see only theirs (and its products). */
    addedBy: integer("added_by").references(() => users.id),
    ...audit(),
  },
  (t) => [uniqueIndex("suppliers_code_uq").on(t.code), index("suppliers_name_idx").on(t.name)],
);

export const supplierContacts = sqliteTable(
  "supplier_contacts",
  {
    id: id(),
    supplierId: integer("supplier_id").notNull().references(() => suppliers.id),
    title: text("title"),
    name: text("name").notNull(),
    role: text("role"),
    phone: text("phone"),
    email: text("email"),
    isPrimary: integer("is_primary", { mode: "boolean" }).notNull().default(false),
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [index("supplier_contacts_supplier_idx").on(t.supplierId)],
);

export const products = sqliteTable(
  "products",
  {
    id: id(),
    code: text("code").notNull(),
    description: text("description").notNull(),
    category: text("category"),
    brand: text("brand"),
    unit: text("unit").notNull().default("PCS"),
    costPrice: integer("cost_price").notNull().default(0),
    costCurrency: text("cost_currency").notNull().default("QAR"),
    /** Selling price in QAR minor units. */
    sellingPrice: integer("selling_price").notNull().default(0),
    stockQtyMilli: integer("stock_qty_milli").notNull().default(0),
    reorderLevelMilli: integer("reorder_level_milli").notNull().default(0),
    defaultSupplierId: integer("default_supplier_id").references(() => suppliers.id),
    isActive: integer("is_active", { mode: "boolean" }).notNull().default(true),
    /** Dad #879 (migration 0022): hidden from Admins and users. */
    superAdminOnly: integer("super_admin_only", { mode: "boolean" }).notNull().default(false),
    /** Dad #1289, #1301 (migration 0035). */
    notes: text("notes"),
    supplierProductCode: text("supplier_product_code"),
    /** Dad #1571, #1586 (migration 0044): who added it; a plain user sees only their own (#1647). */
    addedBy: integer("added_by").references(() => users.id),
    /** Dad #1593 (migration 0045): this product's rate to QAR, x1000; Cost QAR = cost price x rate. */
    rateQarMilli: integer("rate_qar_milli"),
    ...audit(),
  },
  (t) => [
    uniqueIndex("products_code_uq").on(t.code),
    index("products_description_idx").on(t.description),
    index("products_category_idx").on(t.category),
    index("products_brand_idx").on(t.brand),
    index("products_supplier_idx").on(t.defaultSupplierId),
    index("products_code_desc_idx").on(t.isActive, t.code),
  ],
);

export const stockMovements = sqliteTable(
  "stock_movements",
  {
    id: id(),
    productId: integer("product_id").notNull().references(() => products.id),
    divisionId: integer("division_id").references(() => divisions.id),
    /** Positive = in, negative = out. */
    qtyMilli: integer("qty_milli").notNull(),
    /** delivery_note | supplier_po_receipt | adjustment | opening */
    reason: text("reason").notNull(),
    docType: text("doc_type"),
    docId: integer("doc_id"),
    movementDate: text("movement_date").notNull(),
    notes: text("notes"),
    ...audit(),
  },
  (t) => [
    index("stock_mov_product_idx").on(t.productId),
    index("stock_mov_division_idx").on(t.divisionId),
    index("stock_mov_doc_idx").on(t.docType, t.docId),
  ],
);

// ---------------------------------------------------------------------------
// Projects and AMC
// ---------------------------------------------------------------------------

export const projects = sqliteTable(
  "projects",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    clientId: integer("client_id").notNull().references(() => clients.id),
    /** Sequence per client (1, 2, 3 …). */
    seq: integer("seq").notNull(),
    /** "<client code>-<seq>", e.g. "10357-4". Unique across the group. */
    code: text("code").notNull(),
    description: text("description").notNull(),
    /** supply | installation | maintenance | amc | other */
    type: text("type").notNull().default("supply"),
    /** open | in_progress | on_hold | completed | cancelled */
    status: text("status").notNull().default("open"),
    siteLocation: text("site_location"),
    /** Elec Qatar projects: the Workforce Tracker division (MEP DIVISION, COOLING DIVISION…). See lib/tracker-sync.ts. */
    trackerDivision: text("tracker_division"),
    /** Project value in minor units (#696). */
    amount: integer("amount"),
    currency: text("currency").notNull().default("QAR"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    contactId: integer("contact_id").references(() => contacts.id),
    notes: text("notes"),
    /** Urban Capital properties (Dad #840, migration 0024): the owner and the ground rent per month (minor units). */
    ucLandlord: text("uc_landlord"),
    ucGroundRent: integer("uc_ground_rent"),
    /** Free Division text in the monthly calendar, e.g. "EQ TECH" (Dad #1097, migration 0032). */
    calendarDivision: text("calendar_division"),
    /** Dad #1671 (migration 0046): month the order came in, "2020-08"; places the project in the calendar. */
    calendarMonth: text("calendar_month"),
    ...audit(),
  },
  (t) => [
    uniqueIndex("projects_code_uq").on(t.code),
    uniqueIndex("projects_client_seq_uq").on(t.clientId, t.seq),
    index("projects_division_idx").on(t.divisionId),
    index("projects_status_idx").on(t.status),
    index("projects_contact_idx").on(t.contactId),
  ],
);

/** Dad #1090, #1097: free text per project and month in the Jan-Dec project calendar (migration 0032). */
export const projectCalendar = sqliteTable(
  "project_calendar",
  {
    projectId: integer("project_id").notNull().references(() => projects.id),
    year: integer("year").notNull(),
    month: integer("month").notNull(),
    text: text("text").notNull(),
    updatedBy: integer("updated_by").references(() => users.id),
    updatedAt: integer("updated_at").notNull().default(now),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.year, t.month] })],
);

/** Dad #1372, #1465: cost sheet of an estimate, rows as a JSON list; Super Admin only, never feeds the prices (migration 0043). */
export const estimateCostSheets = sqliteTable("estimate_cost_sheets", {
  estimateId: integer("estimate_id").primaryKey().references(() => estimates.id),
  lines: text("lines").notNull().default("[]"),
  updatedBy: integer("updated_by").references(() => users.id),
  updatedAt: integer("updated_at").notNull().default(now),
});

export const amcContracts = sqliteTable(
  "amc_contracts",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    projectId: integer("project_id").notNull().references(() => projects.id),
    startDate: text("start_date").notNull(),
    endDate: text("end_date").notNull(),
    /** monthly | quarterly | twice_yearly | yearly */
    visitFrequency: text("visit_frequency").notNull(),
    visitsPerPeriod: integer("visits_per_period").notNull().default(1),
    /** Dad #1329 (migration 0039): emergency visits included, a quantity (x 1000). */
    emergencyVisits: integer("emergency_visits"),
    /** per_visit | per_period */
    billingBasis: text("billing_basis").notNull().default("per_period"),
    valuePerUnit: integer("value_per_unit").notNull().default(0),
    currency: text("currency").notNull().default("QAR"),
    scope: text("scope"),
    renewalReminderDays: integer("renewal_reminder_days").notNull().default(30),
    /** active | expired | renewed | cancelled */
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [
    index("amc_division_idx").on(t.divisionId),
    index("amc_project_idx").on(t.projectId),
    index("amc_end_date_idx").on(t.endDate),
  ],
);

export const amcVisits = sqliteTable(
  "amc_visits",
  {
    id: id(),
    contractId: integer("contract_id").notNull().references(() => amcContracts.id),
    scheduledDate: text("scheduled_date").notNull(),
    doneDate: text("done_date"),
    technician: text("technician"),
    reportNotes: text("report_notes"),
    invoiceId: integer("invoice_id").references((): AnySQLiteColumn => invoices.id),
    isInvoiced: integer("is_invoiced", { mode: "boolean" }).notNull().default(false),
    /** scheduled | done | skipped */
    status: text("status").notNull().default("scheduled"),
    /** Billing period of the contract the visit falls in (1, 2, …), for per-period invoicing. */
    periodNo: integer("period_no").notNull().default(1),
    ...audit(),
  },
  (t) => [
    index("amc_visits_contract_idx").on(t.contractId),
    index("amc_visits_date_idx").on(t.scheduledDate),
    index("amc_visits_invoice_idx").on(t.invoiceId),
  ],
);

// ---------------------------------------------------------------------------
// Sales documents
// ---------------------------------------------------------------------------

export const estimates = sqliteTable(
  "estimates",
  {
    id: id(),
    ...documentColumns(),
    clientId: integer("client_id").notNull().references(() => clients.id),
    contactId: integer("contact_id").references(() => contacts.id),
    validUntil: text("valid_until"),
    deliveryTerms: text("delivery_terms"),
    /** Internal only: expected cost of all lines, for margin. */
    expectedCost: integer("expected_cost").notNull().default(0),
    sentAt: integer("sent_at"),
    acceptedAt: integer("accepted_at"),
    lostReason: text("lost_reason"),
  },
  (t) => [
    index("estimates_division_idx").on(t.divisionId),
    index("estimates_project_idx").on(t.projectId),
    index("estimates_client_idx").on(t.clientId),
    index("estimates_contact_idx").on(t.contactId),
    index("estimates_status_idx").on(t.status),
    index("estimates_number_idx").on(t.divisionId, t.number),
    index("estimates_rev_group_idx").on(t.revisionGroupId),
    index("estimates_date_idx").on(t.docDate),
  ],
);

export const estimateLines = sqliteTable(
  "estimate_lines",
  {
    id: id(),
    estimateId: integer("estimate_id").notNull().references(() => estimates.id),
    ...lineColumns(),
    /** Internal only (never on the client PDF). */
    unitCost: integer("unit_cost").notNull().default(0),
  },
  (t) => [index("estimate_lines_estimate_idx").on(t.estimateId), index("estimate_lines_product_idx").on(t.productId)],
);

export const clientPurchaseOrders = sqliteTable(
  "client_purchase_orders",
  {
    id: id(),
    ...documentColumns(),
    clientId: integer("client_id").notNull().references(() => clients.id),
    contactId: integer("contact_id").references(() => contacts.id),
    estimateId: integer("estimate_id").references(() => estimates.id),
    /** The client's own PO number and date. */
    clientPoNumber: text("client_po_number").notNull(),
    clientPoDate: text("client_po_date"),
    scanKey: text("scan_key"),
  },
  (t) => [
    index("cpo_division_idx").on(t.divisionId),
    index("cpo_project_idx").on(t.projectId),
    index("cpo_client_idx").on(t.clientId),
    index("cpo_contact_idx").on(t.contactId),
    index("cpo_estimate_idx").on(t.estimateId),
    index("cpo_status_idx").on(t.status),
    index("cpo_client_po_number_idx").on(t.clientPoNumber),
  ],
);

export const invoices = sqliteTable(
  "invoices",
  {
    id: id(),
    ...documentColumns(),
    clientId: integer("client_id").notNull().references(() => clients.id),
    contactId: integer("contact_id").references(() => contacts.id),
    /** advance | progress | final | amc */
    type: text("type").notNull().default("final"),
    estimateId: integer("estimate_id").references(() => estimates.id),
    clientPoId: integer("client_po_id").references(() => clientPurchaseOrders.id),
    amcContractId: integer("amc_contract_id").references(() => amcContracts.id),
    /** Rent invoices (Dad #842/#844, migration 0025): the contract and the period they bill. */
    ucLeaseId: integer("uc_lease_id").references(() => ucLeases.id),
    periodStart: text("period_start"),
    periodEnd: text("period_end"),
    dueDate: text("due_date"),
    retentionBp: integer("retention_bp").notNull().default(0),
    retentionAmount: integer("retention_amount").notNull().default(0),
    retentionReleased: integer("retention_released").notNull().default(0),
    amountPaid: integer("amount_paid").notNull().default(0),
    balance: integer("balance").notNull().default(0),
    /** unpaid | partially_paid | paid | overdue (derived, stored for fast lists). */
    paymentStatus: text("payment_status").notNull().default("unpaid"),
  },
  (t) => [
    index("invoices_division_idx").on(t.divisionId),
    index("invoices_project_idx").on(t.projectId),
    index("invoices_client_idx").on(t.clientId),
    index("invoices_contact_idx").on(t.contactId),
    index("invoices_estimate_idx").on(t.estimateId),
    index("invoices_cpo_idx").on(t.clientPoId),
    index("invoices_amc_idx").on(t.amcContractId),
    index("invoices_status_idx").on(t.status),
    index("invoices_payment_status_idx").on(t.paymentStatus, t.dueDate),
    index("invoices_number_idx").on(t.divisionId, t.number),
    index("invoices_rev_group_idx").on(t.revisionGroupId),
    index("invoices_date_idx").on(t.docDate),
    // shortcut: partial unique index (uc_lease_id, period_start) WHERE uc_lease_id IS NOT NULL AND is_latest_revision = 1 AND status <> 'cancelled'
    // lives only in migrations/0025_uc_rent_invoices.sql; not mirrored here.
  ],
);

export const invoiceLines = sqliteTable(
  "invoice_lines",
  {
    id: id(),
    invoiceId: integer("invoice_id").notNull().references(() => invoices.id),
    ...lineColumns(),
    unitCost: integer("unit_cost").notNull().default(0),
  },
  (t) => [index("invoice_lines_invoice_idx").on(t.invoiceId), index("invoice_lines_product_idx").on(t.productId)],
);

export const deliveryNotes = sqliteTable(
  "delivery_notes",
  {
    id: id(),
    ...documentColumns(),
    clientId: integer("client_id").notNull().references(() => clients.id),
    contactId: integer("contact_id").references(() => contacts.id),
    clientPoId: integer("client_po_id").references(() => clientPurchaseOrders.id),
    invoiceId: integer("invoice_id").references(() => invoices.id),
    deliveryAddress: text("delivery_address"),
    deliveredAt: text("delivered_at"),
    receivedByName: text("received_by_name"),
    signedCopyKey: text("signed_copy_key"),
  },
  (t) => [
    index("dn_division_idx").on(t.divisionId),
    index("dn_project_idx").on(t.projectId),
    index("dn_client_idx").on(t.clientId),
    index("dn_contact_idx").on(t.contactId),
    index("dn_cpo_idx").on(t.clientPoId),
    index("dn_invoice_idx").on(t.invoiceId),
    index("dn_status_idx").on(t.status),
    index("dn_number_idx").on(t.divisionId, t.number),
    index("dn_rev_group_idx").on(t.revisionGroupId),
  ],
);

export const deliveryNoteLines = sqliteTable(
  "delivery_note_lines",
  {
    id: id(),
    deliveryNoteId: integer("delivery_note_id").notNull().references(() => deliveryNotes.id),
    ...lineColumns(),
  },
  (t) => [index("dn_lines_dn_idx").on(t.deliveryNoteId), index("dn_lines_product_idx").on(t.productId)],
);

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

export const bankAccounts = sqliteTable(
  "bank_accounts",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    /** bank | cash */
    kind: text("kind").notNull().default("bank"),
    bankName: text("bank_name").notNull(),
    /** e.g. CBQ, QNB (Dad #996). */
    shortName: text("short_name"),
    accountName: text("account_name").notNull(),
    accountNumber: text("account_number"),
    iban: text("iban"),
    swift: text("swift"),
    currency: text("currency").notNull().default("QAR"),
    openingBalance: integer("opening_balance").notNull().default(0),
    openingDate: text("opening_date"),
    /** Shown on invoices as payment instructions. */
    showOnDocuments: integer("show_on_documents", { mode: "boolean" }).notNull().default(false),
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [index("bank_accounts_division_idx").on(t.divisionId)],
);

export const paymentsReceived = sqliteTable(
  "payments_received",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    clientId: integer("client_id").notNull().references(() => clients.id),
    projectId: integer("project_id").references(() => projects.id),
    number: text("number"),
    numberYear: integer("number_year"),
    numberSeq: integer("number_seq"),
    paymentDate: text("payment_date").notNull(),
    /** transfer | cash | cheque */
    method: text("method").notNull(),
    chequeNumber: text("cheque_number"),
    chequeDate: text("cheque_date"),
    chequeBank: text("cheque_bank"),
    /** pending | cleared | bounced (cheques); cleared for other methods. */
    chequeStatus: text("cheque_status"),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull().default("QAR"),
    exchangeRateMicros: integer("exchange_rate_micros").notNull().default(1_000_000),
    bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
    reference: text("reference"),
    notes: text("notes"),
    attachmentKey: text("attachment_key"),
    status: text("status").notNull().default("draft"),
    submittedAt: integer("submitted_at"),
    submittedBy: integer("submitted_by"),
    approvedAt: integer("approved_at"),
    approvedBy: integer("approved_by"),
    rejectionComment: text("rejection_comment"),
    ...audit(),
  },
  (t) => [
    index("payments_division_idx").on(t.divisionId),
    index("payments_client_idx").on(t.clientId),
    index("payments_project_idx").on(t.projectId),
    index("payments_bank_idx").on(t.bankAccountId),
    index("payments_date_idx").on(t.paymentDate),
    index("payments_status_idx").on(t.status),
    index("payments_cheque_idx").on(t.chequeStatus, t.chequeDate),
  ],
);

export const paymentAllocations = sqliteTable(
  "payment_allocations",
  {
    id: id(),
    paymentId: integer("payment_id").notNull().references(() => paymentsReceived.id),
    invoiceId: integer("invoice_id").notNull().references(() => invoices.id),
    amount: integer("amount").notNull(),
    ...audit(),
  },
  (t) => [index("pay_alloc_payment_idx").on(t.paymentId), index("pay_alloc_invoice_idx").on(t.invoiceId)],
);

export const bankTransactions = sqliteTable(
  "bank_transactions",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    bankAccountId: integer("bank_account_id").notNull().references(() => bankAccounts.id),
    txnDate: text("txn_date").notNull(),
    /** Positive = money in, negative = money out (in the account's currency). */
    amount: integer("amount").notNull(),
    /** payment | expense | supplier_payment | salary | manual | transfer */
    sourceType: text("source_type").notNull(),
    sourceId: integer("source_id"),
    projectId: integer("project_id").references(() => projects.id),
    description: text("description"),
    reference: text("reference"),
    /** Links the two legs of a transfer between accounts. */
    transferGroupId: integer("transfer_group_id"),
    status: text("status").notNull().default("posted"),
    ...audit(),
  },
  (t) => [
    index("bank_txn_division_idx").on(t.divisionId),
    index("bank_txn_account_date_idx").on(t.bankAccountId, t.txnDate),
    index("bank_txn_source_idx").on(t.sourceType, t.sourceId),
    index("bank_txn_project_idx").on(t.projectId),
  ],
);

// ---------------------------------------------------------------------------
// Purchasing
// ---------------------------------------------------------------------------

export const rfqs = sqliteTable(
  "rfqs",
  {
    id: id(),
    ...documentColumns(),
    supplierId: integer("supplier_id").notNull().references(() => suppliers.id),
    supplierContactId: integer("supplier_contact_id").references(() => supplierContacts.id),
    replyDueDate: text("reply_due_date"),
    replyReceivedDate: text("reply_received_date"),
    replyReference: text("reply_reference"),
    replyFileKey: text("reply_file_key"),
  },
  (t) => [
    index("rfqs_division_idx").on(t.divisionId),
    index("rfqs_project_idx").on(t.projectId),
    index("rfqs_supplier_idx").on(t.supplierId),
    index("rfqs_supplier_contact_idx").on(t.supplierContactId),
    index("rfqs_status_idx").on(t.status),
    index("rfqs_number_idx").on(t.divisionId, t.number),
    index("rfqs_rev_group_idx").on(t.revisionGroupId),
  ],
);

export const rfqLines = sqliteTable(
  "rfq_lines",
  {
    id: id(),
    rfqId: integer("rfq_id").notNull().references(() => rfqs.id),
    ...lineColumns(),
    /** Supplier's reply for this line. */
    quotedUnitPrice: integer("quoted_unit_price"),
    quotedLeadTime: text("quoted_lead_time"),
  },
  (t) => [index("rfq_lines_rfq_idx").on(t.rfqId), index("rfq_lines_product_idx").on(t.productId)],
);

export const supplierPurchaseOrders = sqliteTable(
  "supplier_purchase_orders",
  {
    id: id(),
    ...documentColumns(),
    supplierId: integer("supplier_id").notNull().references(() => suppliers.id),
    supplierContactId: integer("supplier_contact_id").references(() => supplierContacts.id),
    rfqId: integer("rfq_id").references(() => rfqs.id),
    /** Header fields as on the existing PO. */
    objectText: text("object_text"),
    deliveryText: text("delivery_text"),
    goodsText: text("goods_text"),
    paymentText: text("payment_text"),
    /** not_received | partially_received | received */
    receiptStatus: text("receipt_status").notNull().default("not_received"),
    amountPaid: integer("amount_paid").notNull().default(0),
  },
  (t) => [
    index("spo_division_idx").on(t.divisionId),
    index("spo_project_idx").on(t.projectId),
    index("spo_supplier_idx").on(t.supplierId),
    index("spo_supplier_contact_idx").on(t.supplierContactId),
    index("spo_rfq_idx").on(t.rfqId),
    index("spo_status_idx").on(t.status),
    index("spo_number_idx").on(t.divisionId, t.number),
    index("spo_rev_group_idx").on(t.revisionGroupId),
  ],
);

export const supplierPoLines = sqliteTable(
  "supplier_po_lines",
  {
    id: id(),
    supplierPoId: integer("supplier_po_id").notNull().references(() => supplierPurchaseOrders.id),
    ...lineColumns(),
    receivedQtyMilli: integer("received_qty_milli").notNull().default(0),
  },
  (t) => [index("spo_lines_spo_idx").on(t.supplierPoId), index("spo_lines_product_idx").on(t.productId)],
);

export const goodsReceipts = sqliteTable(
  "goods_receipts",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    supplierPoId: integer("supplier_po_id").notNull().references(() => supplierPurchaseOrders.id),
    receiptDate: text("receipt_date").notNull(),
    receivedBy: text("received_by"),
    notes: text("notes"),
    ...audit(),
  },
  (t) => [index("gr_division_idx").on(t.divisionId), index("gr_spo_idx").on(t.supplierPoId)],
);

export const goodsReceiptLines = sqliteTable(
  "goods_receipt_lines",
  {
    id: id(),
    goodsReceiptId: integer("goods_receipt_id").notNull().references(() => goodsReceipts.id),
    supplierPoLineId: integer("supplier_po_line_id").notNull().references(() => supplierPoLines.id),
    productId: integer("product_id").references(() => products.id),
    qtyMilli: integer("qty_milli").notNull(),
    ...audit(),
  },
  (t) => [
    index("gr_lines_gr_idx").on(t.goodsReceiptId),
    index("gr_lines_spo_line_idx").on(t.supplierPoLineId),
    index("gr_lines_product_idx").on(t.productId),
  ],
);

export const expenses = sqliteTable(
  "expenses",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    /** Required: every expense belongs to a project code (SPEC §6). */
    projectId: integer("project_id").notNull().references(() => projects.id),
    supplierId: integer("supplier_id").references(() => suppliers.id),
    supplierPoId: integer("supplier_po_id").references(() => supplierPurchaseOrders.id),
    number: text("number"),
    numberYear: integer("number_year"),
    numberSeq: integer("number_seq"),
    expenseDate: text("expense_date").notNull(),
    category: text("category").notNull(),
    description: text("description").notNull(),
    /** Who asked for the expense, free text (Dad #901, migration 0027). */
    /** Dad #1036: CE group number ("2629-26"), shared by the cash expenses paid together. */
    ceNumber: text("ce_number"),
    ceSeq: integer("ce_seq"),
    requestedBy: text("requested_by"),
    /** FileMaker cash-office fields (Dad #889, migration 0028). */
    expenseType: text("expense_type"),
    description2: text("description_2"),
    location: text("location"),
    vehiclePlate: text("vehicle_plate"),
    receiptToAuditors: integer("receipt_to_auditors", { mode: "boolean" }).notNull().default(false),
    /** Dad #1140, #1673: month the expense belongs to ("2026-12", migration 0046), activity (EL, AC, MEP, PL…), pending / paid, locked once paid. */
    expenseMonth: text("expense_month"),
    activity: text("activity"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    isLocked: integer("is_locked", { mode: "boolean" }).notNull().default(false),
    amount: integer("amount").notNull(),
    currency: text("currency").notNull().default("QAR"),
    exchangeRateMicros: integer("exchange_rate_micros").notNull().default(1_000_000),
    /** cash | transfer | cheque */
    method: text("method").notNull(),
    chequeNumber: text("cheque_number"),
    chequeDate: text("cheque_date"),
    /** Cheques only: pending until cleared (then the bank transaction is posted). */
    chequeStatus: text("cheque_status"),
    bankAccountId: integer("bank_account_id").references(() => bankAccounts.id),
    /** Urban Capital: the unit of the property (project) the cost is for (Dad #490, migration 0020). */
    ucUnitId: integer("uc_unit_id").references((): AnySQLiteColumn => ucUnits.id),
    receiptKey: text("receipt_key"),
    status: text("status").notNull().default("draft"),
    submittedAt: integer("submitted_at"),
    submittedBy: integer("submitted_by"),
    approvedAt: integer("approved_at"),
    approvedBy: integer("approved_by"),
    rejectionComment: text("rejection_comment"),
    ...audit(),
  },
  (t) => [
    index("expenses_division_idx").on(t.divisionId),
    index("expenses_project_idx").on(t.projectId),
    index("expenses_supplier_idx").on(t.supplierId),
    index("expenses_ce_seq_idx").on(t.ceSeq),
    index("expenses_spo_idx").on(t.supplierPoId),
    index("expenses_bank_idx").on(t.bankAccountId),
    index("expenses_date_idx").on(t.expenseDate),
    index("expenses_uc_unit_idx").on(t.ucUnitId),
    index("expenses_status_idx").on(t.status),
    index("expenses_category_idx").on(t.category),
    index("expenses_cheque_idx").on(t.chequeStatus),
  ],
);

// ---------------------------------------------------------------------------
// People
// ---------------------------------------------------------------------------

export const employees = sqliteTable(
  "employees",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    employeeNumber: text("employee_number").notNull(),
    name: text("name").notNull(),
    jobTitle: text("job_title"),
    nationality: text("nationality"),
    qid: text("qid"),
    qidExpiry: text("qid_expiry"),
    passportNumber: text("passport_number"),
    passportExpiry: text("passport_expiry"),
    joiningDate: text("joining_date"),
    basicSalary: integer("basic_salary").notNull().default(0),
    housingAllowance: integer("housing_allowance").notNull().default(0),
    transportAllowance: integer("transport_allowance").notNull().default(0),
    otherAllowance: integer("other_allowance").notNull().default(0),
    /** Overtime rate per hour in minor units. */
    overtimeRate: integer("overtime_rate").notNull().default(0),
    bankName: text("bank_name"),
    iban: text("iban"),
    phone: text("phone"),
    /** active | on_leave | terminated */
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [
    uniqueIndex("employees_number_uq").on(t.employeeNumber),
    index("employees_division_idx").on(t.divisionId),
    index("employees_name_idx").on(t.name),
    index("employees_status_idx").on(t.status),
  ],
);

export const attendance = sqliteTable(
  "attendance",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    employeeId: integer("employee_id").notNull().references(() => employees.id),
    /** "YYYY-MM" */
    month: text("month").notNull(),
    daysWorked: integer("days_worked").notNull().default(0),
    /** Hours × 100 (two decimals). */
    overtimeHoursCenti: integer("overtime_hours_centi").notNull().default(0),
    /** Overtime on Fridays / public holidays, hours × 100. */
    overtimeHolidayHoursCenti: integer("overtime_holiday_hours_centi").notNull().default(0),
    absenceDays: integer("absence_days").notNull().default(0),
    leaveDays: integer("leave_days").notNull().default(0),
    importBatch: text("import_batch"),
    ...audit(),
  },
  (t) => [
    uniqueIndex("attendance_emp_month_uq").on(t.employeeId, t.month),
    index("attendance_division_month_idx").on(t.divisionId, t.month),
  ],
);

export const salaryRuns = sqliteTable(
  "salary_runs",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    number: text("number"),
    numberYear: integer("number_year"),
    numberSeq: integer("number_seq"),
    month: text("month").notNull(),
    bankAccountId: integer("bank_account_id").references(() => bankAccounts.id),
    paymentDate: text("payment_date"),
    totalGross: integer("total_gross").notNull().default(0),
    totalDeductions: integer("total_deductions").notNull().default(0),
    totalNet: integer("total_net").notNull().default(0),
    /** draft | submitted | approved | rejected | paid | cancelled */
    status: text("status").notNull().default("draft"),
    submittedAt: integer("submitted_at"),
    submittedBy: integer("submitted_by"),
    approvedAt: integer("approved_at"),
    approvedBy: integer("approved_by"),
    rejectionComment: text("rejection_comment"),
    ...audit(),
  },
  (t) => [
    index("salary_runs_division_month_idx").on(t.divisionId, t.month),
    index("salary_runs_bank_idx").on(t.bankAccountId),
    index("salary_runs_status_idx").on(t.status),
  ],
);

export const salaryRunLines = sqliteTable(
  "salary_run_lines",
  {
    id: id(),
    salaryRunId: integer("salary_run_id").notNull().references(() => salaryRuns.id),
    employeeId: integer("employee_id").notNull().references(() => employees.id),
    basic: integer("basic").notNull().default(0),
    allowances: integer("allowances").notNull().default(0),
    overtime: integer("overtime").notNull().default(0),
    deductions: integer("deductions").notNull().default(0),
    net: integer("net").notNull().default(0),
    daysWorked: integer("days_worked").notNull().default(0),
    absenceDays: integer("absence_days").notNull().default(0),
    overtimeHoursCenti: integer("overtime_hours_centi").notNull().default(0),
    overtimeHolidayHoursCenti: integer("overtime_holiday_hours_centi").notNull().default(0),
    /** false = no attendance imported for the month: full pay, no overtime. */
    hasAttendance: integer("has_attendance", { mode: "boolean" }).notNull().default(false),
    notes: text("notes"),
    ...audit(),
  },
  (t) => [
    index("salary_lines_run_idx").on(t.salaryRunId),
    index("salary_lines_employee_idx").on(t.employeeId),
    uniqueIndex("salary_lines_run_employee_uq").on(t.salaryRunId, t.employeeId),
  ],
);

// ---------------------------------------------------------------------------
// Communication, approvals, audit
// ---------------------------------------------------------------------------

export const letters = sqliteTable(
  "letters",
  {
    id: id(),
    ...documentColumns(),
    clientId: integer("client_id").references(() => clients.id),
    contactId: integer("contact_id").references(() => contacts.id),
    supplierId: integer("supplier_id").references(() => suppliers.id),
    templateId: integer("template_id"),
    /** Rich text stored as sanitized HTML. */
    body: text("body").notNull().default(""),
  },
  (t) => [
    index("letters_division_idx").on(t.divisionId),
    index("letters_project_idx").on(t.projectId),
    index("letters_client_idx").on(t.clientId),
    index("letters_contact_idx").on(t.contactId),
    index("letters_supplier_idx").on(t.supplierId),
    index("letters_status_idx").on(t.status),
    index("letters_number_idx").on(t.divisionId, t.number),
  ],
);

export const letterTemplates = sqliteTable(
  "letter_templates",
  {
    id: id(),
    divisionId: integer("division_id").references(() => divisions.id),
    name: text("name").notNull(),
    subject: text("subject"),
    body: text("body").notNull(),
    ...audit(),
  },
  (t) => [index("letter_templates_division_idx").on(t.divisionId)],
);

export const emailTemplates = sqliteTable(
  "email_templates",
  {
    id: id(),
    /** Null = applies to all divisions. */
    divisionId: integer("division_id").references(() => divisions.id),
    docType: text("doc_type").notNull(),
    name: text("name").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    ...audit(),
  },
  (t) => [index("email_templates_division_doc_idx").on(t.divisionId, t.docType)],
);

export const emailLog = sqliteTable(
  "email_log",
  {
    id: id(),
    divisionId: integer("division_id").references(() => divisions.id),
    docType: text("doc_type").notNull(),
    docId: integer("doc_id").notNull(),
    senderEmailId: integer("sender_email_id").references(() => divisionSenderEmails.id),
    fromAddress: text("from_address").notNull(),
    toAddresses: text("to_addresses").notNull(),
    ccAddresses: text("cc_addresses"),
    subject: text("subject").notNull(),
    body: text("body"),
    linkToken: text("link_token"),
    linkExpiresAt: integer("link_expires_at"),
    providerId: text("provider_id"),
    /** queued | sent | failed */
    status: text("status").notNull().default("queued"),
    error: text("error"),
    sentAt: integer("sent_at"),
    ...audit(),
  },
  (t) => [
    index("email_log_doc_idx").on(t.docType, t.docId),
    index("email_log_division_idx").on(t.divisionId),
    index("email_log_sender_idx").on(t.senderEmailId),
    index("email_log_token_idx").on(t.linkToken),
  ],
);

export const attachments = sqliteTable(
  "attachments",
  {
    id: id(),
    /** Record the file belongs to, e.g. ("client", 12). */
    entityType: text("entity_type").notNull(),
    entityId: integer("entity_id").notNull(),
    divisionId: integer("division_id").references(() => divisions.id),
    r2Key: text("r2_key").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type"),
    sizeBytes: integer("size_bytes"),
    description: text("description"),
    status: text("status").notNull().default("active"),
    ...audit(),
  },
  (t) => [index("attachments_entity_idx").on(t.entityType, t.entityId), index("attachments_division_idx").on(t.divisionId)],
);

/** Secure "view the document" links (SPEC §9): a random token opens one approved document without logging in. */
export const docLinks = sqliteTable(
  "doc_links",
  {
    id: id(),
    token: text("token").notNull(),
    docType: text("doc_type").notNull(),
    docId: integer("doc_id").notNull(),
    expiresAt: integer("expires_at").notNull(),
    revokedAt: integer("revoked_at"),
    viewCount: integer("view_count").notNull().default(0),
    lastViewedAt: integer("last_viewed_at"),
    ...audit(),
  },
  (t) => [uniqueIndex("doc_links_token_uq").on(t.token), index("doc_links_doc_idx").on(t.docType, t.docId)],
);

/** Every approval action (submit / approve / reject) for any document. */
export const approvalActions = sqliteTable(
  "approval_actions",
  {
    id: id(),
    divisionId: integer("division_id").notNull().references(() => divisions.id),
    docType: text("doc_type").notNull(),
    docId: integer("doc_id").notNull(),
    /** submit | approve | reject | recall */
    action: text("action").notNull(),
    userId: integer("user_id").notNull().references(() => users.id),
    comment: text("comment"),
    ...audit(),
  },
  (t) => [
    index("approval_doc_idx").on(t.docType, t.docId),
    index("approval_division_idx").on(t.divisionId),
    index("approval_user_idx").on(t.userId),
  ],
);

export const notifications = sqliteTable(
  "notifications",
  {
    id: id(),
    userId: integer("user_id").notNull().references(() => users.id),
    divisionId: integer("division_id").references(() => divisions.id),
    /** approval_request | approved | rejected | reminder | info */
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    docType: text("doc_type"),
    docId: integer("doc_id"),
    link: text("link"),
    readAt: integer("read_at"),
    ...audit(),
  },
  (t) => [index("notifications_user_read_idx").on(t.userId, t.readAt), index("notifications_doc_idx").on(t.docType, t.docId)],
);

export const auditLog = sqliteTable(
  "audit_log",
  {
    id: id(),
    userId: integer("user_id").references(() => users.id),
    divisionId: integer("division_id").references(() => divisions.id),
    entityType: text("entity_type").notNull(),
    entityId: integer("entity_id").notNull(),
    /** create | update | delete | submit | approve | reject | email | login | import */
    action: text("action").notNull(),
    /** JSON: { field: [old, new] } */
    changes: text("changes"),
    summary: text("summary"),
    at: integer("at").notNull().default(now),
  },
  (t) => [
    index("audit_entity_idx").on(t.entityType, t.entityId, t.at),
    index("audit_user_idx").on(t.userId),
    index("audit_division_idx").on(t.divisionId),
    index("audit_at_idx").on(t.at),
    index("audit_action_idx").on(t.action),
  ],
);

/** Saved list-view filters ("My open estimates", "Unpaid > 60 days"). */
export const savedViews = sqliteTable(
  "saved_views",
  {
    id: id(),
    /** Null = shared with everyone. */
    userId: integer("user_id").references(() => users.id),
    module: text("module").notNull(),
    name: text("name").notNull(),
    /** JSON: filters, sort, visible columns. */
    definition: text("definition").notNull(),
    isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
    ...audit(),
  },
  (t) => [index("saved_views_user_module_idx").on(t.userId, t.module)],
);

/** Saved column mappings for the Excel import wizard (SPEC §10). */
export const importMappings = sqliteTable(
  "import_mappings",
  {
    id: id(),
    target: text("target").notNull(),
    name: text("name").notNull(),
    /** JSON: { sourceColumn: targetField } */
    mapping: text("mapping").notNull(),
    ...audit(),
  },
  (t) => [index("import_mappings_target_idx").on(t.target)],
);

export const importBatches = sqliteTable(
  "import_batches",
  {
    id: id(),
    target: text("target").notNull(),
    fileName: text("file_name").notNull(),
    rowsTotal: integer("rows_total").notNull().default(0),
    rowsImported: integer("rows_imported").notNull().default(0),
    rowsSkipped: integer("rows_skipped").notNull().default(0),
    rowsFailed: integer("rows_failed").notNull().default(0),
    /** JSON summary report */
    report: text("report"),
    status: text("status").notNull().default("running"),
    ...audit(),
  },
  (t) => [index("import_batches_target_idx").on(t.target)],
);

// ---------------------------------------------------------------------------
// Urban Capital rentals (Dad #484/#488/#490, migration 0019). A property is a UC project.

export const ucUnits = sqliteTable(
  "uc_units",
  {
    id: id(),
    projectId: integer("project_id").notNull().references(() => projects.id),
    code: text("code").notNull(),
    description: text("description"),
    unitType: text("unit_type"),
    areaSqm: real("area_sqm"),
    /** Minor units, QAR, per month: what UC pays the owner, and its own fixed costs. */
    ownerRent: integer("owner_rent"),
    monthlyCosts: integer("monthly_costs"),
    proposedRent: integer("proposed_rent"),
    notes: text("notes"),
    /** Dad #836 (migration 0024): F/UF, and whether the tenant pays Kahramaa (K) and wifi (WF) on top of the rent. */
    furnished: integer("furnished", { mode: "boolean" }).notNull().default(false),
    tenantPaysKahramaa: integer("tenant_pays_kahramaa", { mode: "boolean" }).notNull().default(false),
    tenantPaysWifi: integer("tenant_pays_wifi", { mode: "boolean" }).notNull().default(false),
    ...audit(),
  },
  (t) => [uniqueIndex("uc_units_code_idx").on(t.code)],
);

/** One tenancy contract; the tenant's details live on it (phase 1). */
export const ucLeases = sqliteTable(
  "uc_leases",
  {
    id: id(),
    unitId: integer("unit_id").notNull().references(() => ucUnits.id),
    /** The Tenant (client) this contract bills (Dad #846, migration 0025). */
    clientId: integer("client_id").references(() => clients.id),
    tenantName: text("tenant_name").notNull(),
    nationality: text("nationality"),
    qatariId: text("qatari_id"),
    passport: text("passport"),
    mobile: text("mobile"),
    email: text("email"),
    startDate: text("start_date").notNull(),
    endDate: text("end_date"),
    monthlyRent: integer("monthly_rent").notNull(),
    deposit: integer("deposit"),
    depositType: text("deposit_type"),
    /** Deposit given back to the tenant (Dad #492 deposit list, migration 0021). */
    depositReturnedDate: text("deposit_returned_date"),
    paymentMode: text("payment_mode"),
    notes: text("notes"),
    ...audit(),
  },
  (t) => [index("uc_leases_unit_idx").on(t.unitId)],
);

/** Rent received for one contract and month ("YYYY-MM"). */
export const ucRentReceipts = sqliteTable(
  "uc_rent_receipts",
  {
    id: id(),
    leaseId: integer("lease_id").notNull().references(() => ucLeases.id),
    month: text("month").notNull(),
    amount: integer("amount").notNull(),
    paidDate: text("paid_date"),
    mode: text("mode"),
    reference: text("reference"),
    bounced: integer("bounced", { mode: "boolean" }).notNull().default(false),
    ...audit(),
  },
  (t) => [uniqueIndex("uc_rent_receipts_lease_month_idx").on(t.leaseId, t.month)],
);

/** Charges to a tenant (Dad #496): Kahramaa, contract fee, damage... Due until paid_date is set. */
export const ucCharges = sqliteTable(
  "uc_charges",
  {
    id: id(),
    leaseId: integer("lease_id").notNull().references(() => ucLeases.id),
    chargeDate: text("charge_date").notNull(),
    month: text("month").notNull(),
    type: text("type").notNull(),
    description: text("description"),
    amount: integer("amount").notNull(),
    paidDate: text("paid_date"),
    /** The rent invoice this charge was billed on (migration 0025). */
    invoiceId: integer("invoice_id").references(() => invoices.id),
    ...audit(),
  },
  (t) => [index("uc_charges_lease_idx").on(t.leaseId)],
);

/** Furniture bought for a property or unit, and when it was replaced (Dad #494). Money is an Expense (category Furniture). */
export const ucFurniture = sqliteTable(
  "uc_furniture",
  {
    id: id(),
    projectId: integer("project_id").notNull().references(() => projects.id),
    unitId: integer("unit_id").references(() => ucUnits.id),
    itemDate: text("item_date").notNull(),
    code: text("code"),
    description: text("description").notNull(),
    quantity: integer("quantity").notNull().default(1),
    unitCost: integer("unit_cost"),
    supplier: text("supplier"),
    cashRef: text("cash_ref"),
    replacedDate: text("replaced_date"),
    notes: text("notes"),
    ...audit(),
  },
  (t) => [index("uc_furniture_project_idx").on(t.projectId)],
);
