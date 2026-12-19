/**
 * Field definitions shared by the API (validation), the forms (layout) and the import wizard
 * (column mapping). One place to add a field.
 *
 * Kinds and how values travel in JSON:
 *  - text / textarea / email / phone / code / date (YYYY-MM-DD): string or null
 *  - select: one of `options` values
 *  - money: integer minor units (fils/cents) or null; forms show 1,900.00
 *  - qty: integer thousandths (milli) ; forms show 1,234.5
 *  - ref: integer id of another record (client, division, supplier, contact)
 */
/** "month": a year and month, saved "2020-08", shown and typed "08 August 2020" (Dad #1671). */
export type FieldKind = "text" | "textarea" | "email" | "phone" | "code" | "date" | "month" | "select" | "money" | "qty" | "ref" | "boolean";

export interface FieldDef {
  key: string;
  /** Database column. */
  col: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  max?: number;
  /** For select. */
  options?: { value: string; label: string }[];
  /** For ref: which list to pick from. */
  ref?: "client" | "division" | "supplier" | "contact" | "user";
  /** Regex the value must match (code fields). */
  pattern?: string;
  patternMessage?: string;
  wide?: boolean;
  hint?: string;
  /** Default for new records. */
  default?: string | number | boolean | null;
  /** Extra names the import wizard recognises for this field (lowercase). */
  aliases?: string[];
  /** Not shown in forms (set by the system), but may be imported. */
  importOnly?: boolean;
  /** For text: a dropdown of usual values, with "Other…" to type any value. */
  suggestions?: readonly string[];
  /** With suggestions: a fixed menu, no "Other…". Stays text in the database, so values typed before still show and save. */
  fixed?: boolean;
  /** For money: 0 shows as an empty box and an empty box saves 0 (Dad #1303). */
  emptyZero?: boolean;
}

/** Usual payment terms (Dad #608). */
export const PAYMENT_TERMS = ["100% cash in advance", "50% in advance", "50% prior to delivery", "30 days"] as const;

/** Dad #1150: client market segments, A-Z. */
export const MARKET_SEGMENTS = ["DEFENCE", "HOSPITAL", "HOTEL", "INDUSTRY", "MALL", "PRIVATE", "RESTAURANT", "SCHOOL", "SPORT CENTER"] as const;

export const CURRENCIES = ["QAR", "EUR", "USD", "AED", "SAR", "GBP"] as const;
const currencyOptions = CURRENCIES.map((c) => ({ value: c, label: c }));

export const CLIENT_STATUSES = [
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "archived", label: "Archived" },
];

export const CLIENT_FIELDS: FieldDef[] = [
  { key: "name", col: "name", label: "Name", kind: "text", required: true, max: 200, wide: true, aliases: ["client", "client name", "company", "company name", "customer", "customer name", "ragione sociale", "cliente"] },
  { key: "code", col: "code", label: "Client code", kind: "code", required: true, max: 10, pattern: "^([0-9]{1,10}|EST-[0-9]{1,6})$", patternMessage: "The client code must be a number, or EST-001 for a prospect", hint: "A number, or EST-001 for a prospect who has not ordered yet. Unique across all divisions.", aliases: ["client code", "code", "customer code", "client no", "client number", "codice", "codice cliente", "id"] },
  { key: "type", col: "type", label: "Type", kind: "select", options: [{ value: "company", label: "Company" }, { value: "individual", label: "Individual" }], default: "company" },
  { key: "country", col: "country", label: "Country", kind: "text", required: true, max: 80, default: "Qatar", aliases: ["nation", "paese", "nazione"] },
  // Address under Client code, two columns wide; Currency beside it under Country (Dad #1105, #1107).
  { key: "address", col: "address", label: "Address", kind: "text", max: 300, wide: true, aliases: ["street", "indirizzo", "address 1"] },
  { key: "currency", col: "currency", label: "Currency", kind: "select", options: currencyOptions, default: "QAR", aliases: ["default currency", "valuta"] },
  { key: "city", col: "city", label: "City", kind: "text", max: 80, aliases: ["town", "città", "citta"] },
  { key: "poBox", col: "po_box", label: "PO Box", kind: "text", max: 40, aliases: ["p.o. box", "po box", "p.o.box", "pobox", "box"] },
  { key: "phone", col: "phone", label: "Phone", kind: "phone", max: 60, aliases: ["tel", "telephone", "phone number", "telefono"] },
  { key: "email", col: "email", label: "Email", kind: "email", max: 200, aliases: ["e-mail", "mail"] },
  { key: "website", col: "website", label: "Website", kind: "text", max: 200, aliases: ["web", "url", "sito"] },
  // Dad #1150: Industry is now Market segment, a fixed menu (same column).
  { key: "industry", col: "industry", label: "Market segment", kind: "text", max: 80, suggestions: MARKET_SEGMENTS, fixed: true, aliases: ["industry", "market segment", "segment", "sector", "settore"] },
  { key: "crNumber", col: "cr_number", label: "CR number", kind: "text", max: 60, aliases: ["cr", "cr no", "commercial registration"] },
  { key: "taxNumber", col: "tax_number", label: "Tax number", kind: "text", max: 60, aliases: ["tax", "tax no", "vat", "vat number", "trn"] },
  { key: "paymentTerms", col: "payment_terms", label: "Payment terms", kind: "text", max: 120, suggestions: PAYMENT_TERMS, aliases: ["terms", "payment", "pagamento"] },
  { key: "creditLimit", col: "credit_limit", label: "Credit limit", kind: "money", aliases: ["credit", "fido"] },
  { key: "status", col: "status", label: "Status", kind: "select", options: CLIENT_STATUSES, default: "active" },
  // Dad #1364: on the Division line, as wide as Payment terms (the grid in client-edit.tsx).
  { key: "attentionOf", col: "attention_of", label: "Attention of", kind: "text", max: 120, aliases: ["attention", "attn", "att.", "attention of"] },
  // Dad #1397: Urban Capital tenants only (client-edit.tsx hides it for clients).
  { key: "rentPeriod", col: "rent_period", label: "Unit rent period", kind: "text", max: 20, suggestions: ["MONTH", "1 WEEK", "2 WEEKS", "OTHERS"], fixed: true, aliases: ["rent period", "unit rent period"] },
  { key: "notes", col: "notes", label: "Notes", kind: "textarea", max: 4000, wide: true, aliases: ["note", "remarks", "comments"] },
];

export const CONTACT_FIELDS: FieldDef[] = [
  { key: "title", col: "title", label: "Title", kind: "select", options: ["", "Mr.", "Ms.", "Mrs.", "Eng.", "Dr."].map((v) => ({ value: v, label: v || "—" })), aliases: ["salutation"] },
  { key: "name", col: "name", label: "Name", kind: "text", required: true, max: 120, aliases: ["contact", "contact name", "full name", "nome"] },
  { key: "role", col: "role", label: "Role / job title", kind: "text", max: 120, aliases: ["position", "job title", "designation", "ruolo"] },
  { key: "phone", col: "phone", label: "Phone", kind: "phone", max: 60, aliases: ["tel", "telephone", "office phone"] },
  { key: "mobile", col: "mobile", label: "Mobile", kind: "phone", max: 60, aliases: ["mobile phone", "cell", "gsm", "cellulare"] },
  { key: "email", col: "email", label: "Email", kind: "email", max: 200, aliases: ["e-mail", "mail"] },
  { key: "isPrimary", col: "is_primary", label: "Primary contact", kind: "boolean", default: false, aliases: ["primary", "main"] },
];

/** Dad #1309, capitals as typed so far (ITALY). */
export const SUPPLIER_COUNTRIES = ["QATAR", "ITALY", "UNITED ARAB EMIRATES", "SAUDI ARABIA", "OMAN", "KUWAIT", "BAHRAIN", "TURKEY", "GERMANY", "FRANCE", "SPAIN", "UNITED KINGDOM", "CHINA", "INDIA", "USA"] as const;

export const SUPPLIER_FIELDS: FieldDef[] = [
  { key: "name", col: "name", label: "Company name", kind: "text", required: true, max: 200, wide: true, aliases: ["supplier", "supplier name", "vendor", "company", "fornitore"] },
  // Dad #1160: Status on the first row, right of a shorter Company name.
  { key: "status", col: "status", label: "Status", kind: "select", options: [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }], default: "active" },
  { key: "code", col: "code", label: "Supplier code", kind: "code", required: true, max: 20, pattern: "^[A-Za-z0-9._-]{1,20}$", patternMessage: "Letters, numbers, dots and dashes only", aliases: ["supplier code", "code", "vendor code", "codice"] },
  // Dad #1309: a menu of usual countries, "Other…" types any.
  { key: "country", col: "country", label: "Country", kind: "text", required: true, max: 80, default: "QATAR", suggestions: SUPPLIER_COUNTRIES, aliases: ["nation", "paese"] },
  { key: "currency", col: "currency", label: "Currency", kind: "select", options: currencyOptions, default: "QAR", aliases: ["valuta"] },
  { key: "address", col: "address", label: "Address", kind: "text", max: 300, wide: true, aliases: ["street", "indirizzo"] },
  { key: "attention", col: "attention", label: "Attention", kind: "text", max: 120, aliases: ["attention", "att", "attn", "att."] },
  { key: "city", col: "city", label: "City", kind: "text", max: 80, aliases: ["town", "città"] },
  { key: "poBox", col: "po_box", label: "PO Box", kind: "text", max: 40, aliases: ["p.o. box", "po box", "pobox"] },
  { key: "phone", col: "phone", label: "Phone", kind: "phone", max: 60, aliases: ["tel", "telephone"] },
  { key: "email", col: "email", label: "Email", kind: "email", max: 200, aliases: ["e-mail", "mail"] },
  { key: "website", col: "website", label: "Website", kind: "text", max: 200, aliases: ["web", "url"] },
  { key: "paymentTerms", col: "payment_terms", label: "Payment terms", kind: "text", max: 120, suggestions: PAYMENT_TERMS, aliases: ["terms"] },
  { key: "notes", col: "notes", label: "Notes", kind: "textarea", max: 4000, wide: true, aliases: ["note", "remarks"] },
  // Dad #1657: as on products (#1586), the user whose supplier this is; plain users see only theirs. Admins change it.
  { key: "addedBy", col: "added_by", label: "User added", kind: "ref", ref: "user" },
];

export const SUPPLIER_CONTACT_FIELDS: FieldDef[] = CONTACT_FIELDS.filter((f) => f.key !== "mobile");

export const UNITS = ["PCS", "SET", "LOT", "M", "M2", "M3", "KG", "L", "BOX", "ROLL", "PAIR", "HR", "DAY", "JOB", "LS"] as const;

/** Dad #1305. */
export const PRODUCT_CATEGORIES = ["TECHNICAL", "COOLING", "CIVIL", "MEP"] as const;

export const PRODUCT_FIELDS: FieldDef[] = [
  // Dad #1301: our code is "Product code internal", the supplier's code beside it; Dad #1289: Notes on the same first row.
  { key: "code", col: "code", label: "Product code internal", kind: "code", required: true, max: 40, pattern: "^[^\\s].{0,39}$", patternMessage: "Enter the product code", aliases: ["code", "item code", "article", "article code", "part number", "part no", "sku", "codice", "codice articolo", "ref"] },
  { key: "supplierProductCode", col: "supplier_product_code", label: "Product code supplier", kind: "text", max: 60, aliases: ["supplier product code", "supplier item code", "supplier part number", "manufacturer code", "codice fornitore"] },
  { key: "notes", col: "notes", label: "Notes", kind: "text", max: 500, aliases: ["notes", "note", "remarks"] },
  { key: "description", col: "description", label: "Description", kind: "text", required: true, max: 500, wide: true, aliases: ["item", "item description", "product", "product name", "name", "descrizione"] },
  { key: "brand", col: "brand", label: "Supplier / brand", kind: "text", max: 80, aliases: ["brand", "make", "manufacturer", "marca"] },
  // Dad #1305: a menu of the usual categories, "Other…" still types any.
  { key: "category", col: "category", label: "Category", kind: "text", max: 80, suggestions: PRODUCT_CATEGORIES, aliases: ["group", "family", "type", "categoria"] },
  { key: "unit", col: "unit", label: "Unit", kind: "select", options: UNITS.map((u) => ({ value: u, label: u })), default: "PCS", aliases: ["uom", "unit of measure", "um", "unità"] },
  { key: "costPrice", col: "cost_price", label: "Cost price", kind: "money", default: 0, emptyZero: true, aliases: ["cost", "purchase price", "buy price", "costo", "prezzo acquisto"] },
  { key: "costCurrency", col: "cost_currency", label: "Cost currency", kind: "select", options: currencyOptions, default: "QAR", aliases: ["cost currency", "purchase currency"] },
  // Dad #1593: free rate per product; Cost QAR = cost price x Rate QAR.
  { key: "rateQar", col: "rate_qar_milli", label: "Rate QAR", kind: "qty", aliases: ["rate qar", "exchange rate", "rate", "cambio"] },
  // Dad #1595: "Sell QAR".
  { key: "sellingPrice", col: "selling_price", label: "Sell QAR", kind: "money", default: 0, emptyZero: true, aliases: ["price", "sale price", "selling price", "unit price", "list price", "prezzo", "prezzo vendita"] },
  { key: "stockQty", col: "stock_qty_milli", label: "Stock quantity", kind: "qty", default: 0, aliases: ["stock", "qty", "quantity", "on hand", "giacenza", "quantità"] },
  { key: "reorderLevel", col: "reorder_level_milli", label: "Reorder level", kind: "qty", default: 0, aliases: ["reorder", "min stock", "minimum"] },
  { key: "defaultSupplierId", col: "default_supplier_id", label: "Main supplier", kind: "ref", ref: "supplier", aliases: ["supplier", "supplier code", "vendor", "fornitore"] },
  { key: "isActive", col: "is_active", label: "Active", kind: "boolean", default: true },
  // Dad #1586: on the Active line; decides which plain users see the product (empty = everyone). Admins change it.
  { key: "addedBy", col: "added_by", label: "User added", kind: "ref", ref: "user" },
];

export const PROJECT_TYPES = [
  { value: "supply", label: "Supply" },
  { value: "installation", label: "Supply & installation" },
  { value: "maintenance", label: "Maintenance" },
  { value: "amc", label: "AMC" },
  { value: "other", label: "Other" },
];

export const PROJECT_STATUSES = [
  { value: "open", label: "Open" },
  { value: "in_progress", label: "In progress" },
  { value: "completed", label: "Completed" },
  { value: "on_hold", label: "On hold" },
  { value: "cancelled", label: "Cancelled" },
];

/** Divisions of the Workforce Tracker an Elec Qatar project can go to (the other companies match the tracker by name). */
export const TRACKER_DIVISIONS = ["MEP DIVISION", "COOLING DIVISION", "TECHNICAL DIVISION", "METAL DIVISION"] as const;

export const PROJECT_FIELDS: FieldDef[] = [
  { key: "clientId", col: "client_id", label: "Client", kind: "ref", ref: "client", required: true, aliases: ["client code", "client", "customer code", "codice cliente"] },
  { key: "divisionId", col: "division_id", label: "Division", kind: "ref", ref: "division", required: true, aliases: ["division", "company", "divisione"] },
  // Client, Division and Type share the first row of the three-column form (Dad #1019).
  { key: "type", col: "type", label: "Type", kind: "select", options: PROJECT_TYPES, default: "supply", aliases: ["project type", "tipo"] },
  // Second row: Amount under Client, Currency under Division (Dad #1057), Client contact under Type (Dad #1043).
  { key: "amount", col: "amount", label: "Amount", kind: "money", aliases: ["amount", "project amount", "contract value", "project value", "importo"] },
  { key: "currency", col: "currency", label: "Currency", kind: "select", options: currencyOptions, default: "QAR", aliases: ["valuta"] },
  { key: "contactId", col: "contact_id", label: "Client contact", kind: "ref", ref: "contact" },
  { key: "description", col: "description", label: "Project name", kind: "text", required: true, max: 200, wide: true, aliases: ["description", "project", "project name", "name", "title", "object", "descrizione", "oggetto"] },
  // Start date beside the one-row Project name; Status, Site / location and End date on the next row (Dad #1094, #1101).
  { key: "startDate", col: "start_date", label: "Start date", kind: "date", aliases: ["start", "date", "data inizio", "data"] },
  { key: "status", col: "status", label: "Status", kind: "select", options: PROJECT_STATUSES, default: "open", aliases: ["stato"] },
  { key: "siteLocation", col: "site_location", label: "Site / location", kind: "text", max: 200, aliases: ["site", "location", "cantiere"] },
  { key: "endDate", col: "end_date", label: "End date", kind: "date", aliases: ["end", "finish", "data fine"] },
  // Dad #1671: the month the order came in; the calendar shows the project in that year, its Amount in that month.
  { key: "calendarMonth", col: "calendar_month", label: "Calendar month", kind: "month", hint: "Month the order came in, e.g. 08 August 2020.", aliases: ["calendar month", "order month"] },
  {
    key: "trackerDivision", col: "tracker_division", label: "Tracker division", kind: "select",
    options: [{ value: "", label: "—" }, ...TRACKER_DIVISIONS.map((d) => ({ value: d, label: d }))],
    hint: "Elec Qatar only: where the project shows in the Workforce Tracker.", aliases: ["tracker division"],
  },
  { key: "ucLandlord", col: "uc_landlord", label: "Landlord", kind: "text", max: 200, hint: "Urban Capital properties: the owner.", aliases: ["landlord", "owner", "name of landlord"] },
  { key: "ucGroundRent", col: "uc_ground_rent", label: "Ground rent / month", kind: "money", hint: "Urban Capital properties: what UC pays the owner each month.", aliases: ["ground rent"] },
  { key: "notes", col: "notes", label: "Notes", kind: "textarea", max: 4000, wide: true, aliases: ["note", "remarks"] },
];

export const PROJECT_IMPORT_EXTRA: FieldDef[] = [
  { key: "code", col: "code", label: "Project code (e.g. 10357-4)", kind: "code", max: 30, importOnly: true, aliases: ["project code", "job no", "job number", "codice progetto", "commessa"] },
];

/** Dad #1259: one free "Project name" box. The first word is the project code, the rest the name ("279-49 - Water" -> 279-49, Water). */
export function splitProjectName(full: string): { code: string; description: string } {
  const m = full.trim().match(/^(\S+)\s*(?:-\s*)?([\s\S]*)$/);
  return m ? { code: m[1]!, description: m[2]!.trim() } : { code: "", description: "" };
}
