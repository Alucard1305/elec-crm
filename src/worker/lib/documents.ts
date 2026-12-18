/**
 * Sales document engine (SPEC §5, §6): create / edit drafts, totals, approval workflow,
 * numbering at first approval, revisions, cancellations and their side effects
 * (stock for delivery notes, accepted estimates for client POs, balances for invoices).
 *
 * Every function takes the D1 database and keeps within the free plan's per-request query limit:
 * lines are written with one INSERT … SELECT FROM json_each(?) statement, whatever their number.
 */
import { z } from "zod";
import type { CurrentUser } from "../../shared/types";
import {
  APPROVED_STATUSES,
  DOC_HEADER_FIELDS,
  EDITABLE_STATUSES,
  PARTY,
  SALES_DOCS,
  computeTotals,
  docLabel,
  paymentStatus,
  type LineInput,
  type SalesDocType,
} from "../../shared/documents";
import { todayInQatar } from "../../shared/format";
import { numberingYear } from "../../shared/numbering";
import { allocateNumber } from "./numbering";
import { auditStatement, canEditModule, columnsFor, schemaFor } from "./entity";

type Value = string | number | boolean | null;
export type DocRow = Record<string, unknown> & {
  id: number;
  division_id: number;
  /** Client documents only; supplier documents have supplier_id. */
  client_id: number;
  project_id: number | null;
  number: string | null;
  revision: number;
  revision_group_id: number | null;
  is_latest_revision: number;
  status: string;
  doc_date: string;
  total: number;
  submitted_by: number | null;
};

/** A refusal the API returns as { error } with this HTTP status. */
export class DocError extends Error {
  constructor(public status: 400 | 403 | 404 | 409, message: string) {
    super(message);
  }
}

export const lineSchema = z.object({
  productId: z.number().int().positive().nullable().optional(),
  code: z.string().trim().max(60).nullable().optional(),
  description: z.string().trim().min(1, "Every line needs a description").max(4000),
  unit: z.string().trim().min(1).max(20).default("PCS"),
  qtyMilli: z.number({ invalid_type_error: "Quantity must be a number" }).int().min(-1e12).max(1e12),
  unitPrice: z.number({ invalid_type_error: "Unit price must be an amount" }).int().min(-1e13).max(1e13).default(0),
  discountBp: z.number().int().min(0, "Discount cannot be negative").max(10000, "Discount cannot be more than 100%").default(0),
  unitCost: z.number().int().min(0).max(1e13).default(0),
});

const schemas = new Map<SalesDocType, z.ZodTypeAny>();
export function docSchema(type: SalesDocType) {
  let s = schemas.get(type);
  if (!s) {
    const cfg = SALES_DOCS[type];
    s = schemaFor(DOC_HEADER_FIELDS[type]).extend({
      discountAmount: z.number().int().min(0).max(1e13).default(0),
      vatBp: z.number().int().min(0).max(10000).default(0),
      retentionBp: z.number().int().min(0).max(10000).default(0),
      lines: cfg.linesTable ? z.array(lineSchema).max(500, "A document can have up to 500 lines") : z.array(lineSchema).max(0).default([]),
    });
    schemas.set(type, s);
  }
  return s;
}
export type DocInput = Record<string, Value> & { discountAmount: number; vatBp: number; retentionBp: number; lines: z.infer<typeof lineSchema>[] };

export function canApprove(user: CurrentUser, divisionId: number): boolean {
  return user.isSuperAdmin || user.approverDivisionIds.includes(divisionId);
}

export function canEditDoc(user: CurrentUser, type: SalesDocType, divisionId: number): boolean {
  return canEditModule(user, SALES_DOCS[type].module, divisionId);
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function getDoc(db: D1Database, type: SalesDocType, id: number): Promise<DocRow | null> {
  return db.prepare(`SELECT * FROM ${SALES_DOCS[type].table} WHERE id = ?1`).bind(id).first<DocRow>();
}

const LINE_COLS = "position, product_id, code, description, unit, qty_milli, unit_price, discount_bp, line_total";

export function linesSelect(type: SalesDocType): string {
  const cfg = SALES_DOCS[type];
  if (!cfg.linesTable) return "";
  const cost = cfg.lineCost ? "l.unit_cost" : "0";
  const extra =
    type === "rfq"
      ? ", l.quoted_unit_price AS quotedUnitPrice, l.quoted_lead_time AS quotedLeadTime"
      : type === "supplier_po"
        ? ", l.received_qty_milli AS receivedQtyMilli"
        : "";
  return `SELECT l.id, l.position, l.product_id AS productId, l.code, l.description, l.unit, l.qty_milli AS qtyMilli,
                 l.unit_price AS unitPrice, l.discount_bp AS discountBp, l.line_total AS lineTotal, ${cost} AS unitCost,
                 p.stock_qty_milli AS stockQty${extra}
          FROM ${cfg.linesTable} l LEFT JOIN products p ON p.id = l.product_id
          WHERE l.${cfg.lineFk} = ?1 ORDER BY l.position, l.id`;
}

// ---------------------------------------------------------------------------
// Writing drafts
// ---------------------------------------------------------------------------

interface Checked {
  data: DocInput;
  totals: ReturnType<typeof computeTotals>;
  rateMicros: number;
}

/** Validates references (client/supplier ↔ project ↔ contact ↔ division) and computes totals. */
async function checkInput(
  db: D1Database,
  type: SalesDocType,
  data: DocInput,
  leaseId: number | null = null,
): Promise<Checked> {
  const cfg = SALES_DOCS[type];
  const P = PARTY[cfg.party];
  const partyId = data[P.key];
  const contactId = data[P.contactKey];
  const [project, contact, fx, party] = await db.batch([
    db
      .prepare("SELECT client_id, division_id FROM projects WHERE id = ?1")
      .bind(data.projectId),
    db
      .prepare(
        `SELECT ${P.col} AS party_id FROM ${P.contactsTable} WHERE id = ?1`,
      )
      .bind(contactId ?? 0),
    db
      .prepare(
        "SELECT rate_micros FROM exchange_rates WHERE currency = ?1 ORDER BY effective_date DESC, id DESC LIMIT 1",
      )
      .bind(data.currency ?? "QAR"),
    db
      .prepare(
        `SELECT id FROM ${cfg.party === "client" ? "clients" : "suppliers"} WHERE id = ?1 AND status <> 'deleted'`,
      )
      .bind(partyId ?? 0),
  ]);
  const p = project?.results?.[0] as { client_id: number; division_id: number | null } | undefined;
  if (!p) throw new DocError(400, "Choose a project.");
  if (!party?.results?.length)
    throw new DocError(400, `Choose the ${P.label.toLowerCase()}.`);
  // Rent invoices (#842) bill the Tenant, who is not the property owner; the property must be in this division.
  const rent = type === "invoice" && data.type === "rent";
  if (rent && !leaseId) throw new DocError(400, "Rent invoices are issued from Rentals.");
  // Every document is in its project's division, so it prints on the right letterhead (Dad #908/#913).
  if ((rent || p.division_id != null) && p.division_id !== Number(data.divisionId)) throw new DocError(400, "The project belongs to another division.");
  if (cfg.party === "client" && !rent && p.client_id !== data.clientId)
    throw new DocError(400, "The project belongs to another client.");
  if (contactId) {
    const ct = contact?.results?.[0] as { party_id: number } | undefined;
    if (!ct || ct.party_id !== partyId)
      throw new DocError(
        400,
        `The contact belongs to another ${P.label.toLowerCase()}.`,
      );
  }
  const lines: LineInput[] = data.lines.map((l) =>
    cfg.prices ? l : { ...l, unitPrice: 0, discountBp: 0, unitCost: 0 },
  );
  data.lines = lines as DocInput["lines"];
  let totals = computeTotals({
    lines,
    discountAmount: cfg.discount ? data.discountAmount : 0,
    vatBp: cfg.discount ? data.vatBp : 0,
    retentionBp: cfg.retention ? data.retentionBp : 0,
  });
  if (type === "client_po") {
    const amount = Number(data.total ?? 0);
    totals = { ...totals, subtotal: amount, net: amount, total: amount };
  }
  if (totals.discountAmount > totals.subtotal && totals.subtotal > 0) throw new DocError(400, "The discount is larger than the subtotal.");
  const rate = data.currency === "QAR" || !data.currency ? 1_000_000 : ((fx?.results?.[0] as { rate_micros: number } | undefined)?.rate_micros ?? 1_000_000);
  return { data, totals, rateMicros: rate };
}

function totalsColumns(type: SalesDocType, c: Checked): { cols: string[]; values: Value[] } {
  const t = c.totals;
  const cols = ["subtotal", "discount_amount", "vat_bp", "vat_amount", "total", "exchange_rate_micros"];
  const values: Value[] = [t.subtotal, t.discountAmount, SALES_DOCS[type].discount ? c.data.vatBp : 0, t.vatAmount, t.total, c.rateMicros];
  if (type === "estimate") {
    cols.push("expected_cost");
    values.push(t.expectedCost);
  }
  if (type === "invoice") {
    cols.push("retention_bp", "retention_amount", "balance");
    values.push(c.data.retentionBp, t.retentionAmount, t.total);
  }
  return { cols, values };
}

/** One statement that writes all lines of a document from a JSON array. */
function insertLinesStatement(db: D1Database, type: SalesDocType, docId: number, lines: LineInput[], totals: number[], userId: number) {
  const cfg = SALES_DOCS[type];
  const withCost = cfg.lineCost;
  const json = JSON.stringify(
    lines.map((l, i) => ({
      p: l.productId ?? null,
      c: l.code || null,
      d: l.description,
      u: l.unit || "PCS",
      q: l.qtyMilli,
      up: l.unitPrice,
      db: l.discountBp ?? 0,
      lt: totals[i] ?? 0,
      uc: l.unitCost ?? 0,
      pos: i + 1,
    })),
  );
  const v = (k: string) => `json_extract(j.value, '$.${k}')`;
  return db
    .prepare(
      `INSERT INTO ${cfg.linesTable} (${cfg.lineFk}, ${LINE_COLS}${withCost ? ", unit_cost" : ""}, created_by, updated_by)
       SELECT ?1, ${v("pos")}, ${v("p")}, ${v("c")}, ${v("d")}, ${v("u")}, ${v("q")}, ${v("up")}, ${v("db")}, ${v("lt")}${withCost ? `, ${v("uc")}` : ""}, ?3, ?3
       FROM json_each(?2) j`,
    )
    .bind(docId, json, userId);
}

function headerColumns(type: SalesDocType, c: Checked) {
  const fields = DOC_HEADER_FIELDS[type].filter((f) => f.key !== "total");
  const base = columnsFor(fields, c.data);
  const tot = totalsColumns(type, c);
  return { cols: [...base.cols, ...tot.cols], values: [...base.values, ...tot.values] };
}

export async function createDoc(
  db: D1Database,
  type: SalesDocType,
  input: DocInput,
  user: CurrentUser,
  links: Record<string, number | string | null> = {},
): Promise<number> {
  const cfg = SALES_DOCS[type];
  if (!canEditDoc(user, type, Number(input.divisionId))) throw new DocError(403, `You cannot create ${cfg.plural.toLowerCase()} in this division.`);
  const c = await checkInput(db, type, input, Number(links.uc_lease_id) || null);
  const h = headerColumns(type, c);
  const linkCols = Object.keys(links).filter((k) => !h.cols.includes(k));
  const cols = [...h.cols, ...linkCols, "status", "revision", "created_by", "updated_by"];
  const values = [...h.values, ...linkCols.map((k) => links[k] ?? null), "draft", 0, user.id, user.id];
  const row = await db
    .prepare(`INSERT INTO ${cfg.table} (${cols.join(", ")}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(", ")}) RETURNING id`)
    .bind(...values)
    .first<{ id: number }>();
  const id = row!.id;
  const stmts = [db.prepare(`UPDATE ${cfg.table} SET revision_group_id = id WHERE id = ?1`).bind(id)];
  if (cfg.linesTable && c.data.lines.length) stmts.push(insertLinesStatement(db, type, id, c.data.lines, c.totals.lineTotals, user.id));
  stmts.push(auditStatement(db, { userId: user.id, divisionId: Number(input.divisionId), entityType: type, entityId: id, action: "create", summary: `Created ${cfg.label.toLowerCase()} (draft)` }));
  await db.batch(stmts);
  return id;
}

export async function updateDoc(db: D1Database, type: SalesDocType, id: number, input: DocInput, user: CurrentUser): Promise<void> {
  const cfg = SALES_DOCS[type];
  const old = await getDoc(db, type, id);
  if (!old) throw new DocError(404, `${cfg.label} not found.`);
  if (!canEditDoc(user, type, old.division_id) || !canEditDoc(user, type, Number(input.divisionId))) throw new DocError(403, `You cannot change ${cfg.plural.toLowerCase()} in this division.`);
  if (!EDITABLE_STATUSES.includes(old.status)) {
    throw new DocError(409, old.status === "submitted" ? "This document is waiting for approval. Recall it first to change it." : "Approved documents cannot be changed. Create a new revision instead.");
  }
  if (old.number && Number(input.divisionId) !== old.division_id)
    throw new DocError(
      400,
      "The division cannot change once the document has a number.",
    );
  const P = PARTY[cfg.party];
  if (Number(input[P.key]) !== Number(old[P.col]) && old.revision > 0)
    throw new DocError(
      400,
      `The ${P.label.toLowerCase()} cannot change on a revision.`,
    );
  const c = await checkInput(db, type, input, Number(old.uc_lease_id) || null);
  const h = headerColumns(type, c);
  const n = h.cols.length;
  const stmts = [
    db
      .prepare(`UPDATE ${cfg.table} SET ${h.cols.map((col, i) => `${col} = ?${i + 1}`).join(", ")}, status = 'draft', updated_at = ?${n + 1}, updated_by = ?${n + 2} WHERE id = ?${n + 3}`)
      .bind(...h.values, Date.now(), user.id, id),
  ];
  if (cfg.linesTable) {
    // Lines belong to the draft: replace them all.
    stmts.push(db.prepare(`DELETE FROM ${cfg.linesTable} WHERE ${cfg.lineFk} = ?1`).bind(id));
    if (c.data.lines.length) stmts.push(insertLinesStatement(db, type, id, c.data.lines, c.totals.lineTotals, user.id));
  }
  stmts.push(auditStatement(db, { userId: user.id, divisionId: old.division_id, entityType: type, entityId: id, action: "update", summary: `Edited ${cfg.label.toLowerCase()} · total ${c.totals.total / 100}` }));
  await db.batch(stmts);
}

/**
 * Dad #1279: a draft that never had a number is deleted for good (Cancel keeps numbered documents).
 * Blocked while it has files or another document points to it (the foreign keys refuse the delete).
 */
export async function deleteDraft(db: D1Database, type: SalesDocType, id: number, user: CurrentUser): Promise<void> {
  const cfg = SALES_DOCS[type];
  const doc = await getDoc(db, type, id);
  if (!doc) throw new DocError(404, `${cfg.label} not found.`);
  if (!canEditDoc(user, type, doc.division_id)) throw new DocError(403, "You cannot delete this document.");
  if (!EDITABLE_STATUSES.includes(doc.status) || doc.number || doc.revision > 0) throw new DocError(409, "Only drafts without a number can be deleted. Cancel it instead.");
  if (await db.prepare("SELECT 1 AS x FROM attachments WHERE entity_type = ?1 AND entity_id = ?2 AND status = 'active'").bind(type, id).first())
    throw new DocError(409, "Remove its files first, then delete it.");
  const stmts = [
    ...(cfg.linesTable ? [db.prepare(`DELETE FROM ${cfg.linesTable} WHERE ${cfg.lineFk} = ?1`).bind(id)] : []),
    db.prepare("DELETE FROM doc_links WHERE doc_type = ?1 AND doc_id = ?2").bind(type, id),
    db.prepare("DELETE FROM approval_actions WHERE doc_type = ?1 AND doc_id = ?2").bind(type, id),
    db.prepare("DELETE FROM notifications WHERE doc_type = ?1 AND doc_id = ?2").bind(type, id),
    ...(type === "estimate" ? [db.prepare("DELETE FROM estimate_cost_sheets WHERE estimate_id = ?1").bind(id)] : []), // Dad #1465
    db.prepare(`DELETE FROM ${cfg.table} WHERE id = ?1`).bind(id),
    auditStatement(db, { userId: user.id, divisionId: doc.division_id, entityType: type, entityId: id, action: "delete", summary: `Deleted ${cfg.label.toLowerCase()} ${docLabel(doc)}` }),
  ];
  try {
    await db.batch(stmts);
  } catch (err) {
    if (/FOREIGN KEY/i.test(String(err))) throw new DocError(409, "Another document uses this draft. Cancel it instead.");
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Approval workflow (SPEC §5)
// ---------------------------------------------------------------------------

export type WorkflowAction = "submit" | "approve" | "approve_now" | "reject" | "recall" | "cancel" | "mark_sent" | "accept" | "lose" | "reopen";

const ACTION_WORDS: Record<string, string> = {
  submit: "Submitted for approval",
  approve: "Approved",
  reject: "Rejected",
  recall: "Recalled to draft",
  cancel: "Cancelled",
  mark_sent: "Marked as sent",
  accept: "Marked as accepted",
  lose: "Marked as lost",
  reopen: "Reopened",
};

/** Notifies the division's approvers (or the Super Admins when none are set), except `exceptUserId`. */
export function notifyApproversStatement(
  db: D1Database,
  n: { divisionId: number; title: string; body: string; docType: string; docId: number; link: string; exceptUserId: number },
) {
  return db
    .prepare(
      `INSERT INTO notifications (user_id, division_id, kind, title, body, doc_type, doc_id, link)
       SELECT u.id, ?1, 'approval_request', ?2, ?3, ?4, ?5, ?6 FROM users u
       WHERE u.status = 'active' AND u.id <> ?7 AND (
         u.id IN (SELECT user_id FROM division_approvers WHERE division_id = ?1)
         OR (u.is_super_admin = 1 AND NOT EXISTS (
               SELECT 1 FROM division_approvers da JOIN users x ON x.id = da.user_id AND x.status = 'active' WHERE da.division_id = ?1)))`,
    )
    .bind(n.divisionId, n.title, n.body, n.docType, n.docId, n.link, n.exceptUserId);
}

export function notifyUserStatement(
  db: D1Database,
  n: { userId: number | null; divisionId: number; kind: string; title: string; body: string; docType: string; docId: number; link: string; exceptUserId: number },
) {
  return db
    .prepare(
      `INSERT INTO notifications (user_id, division_id, kind, title, body, doc_type, doc_id, link)
       SELECT id, ?2, ?3, ?4, ?5, ?6, ?7, ?8 FROM users WHERE id = ?1 AND id <> ?9 AND status = 'active'`,
    )
    .bind(n.userId ?? 0, n.divisionId, n.kind, n.title, n.body, n.docType, n.docId, n.link, n.exceptUserId);
}

/** Marks the approval requests for a document as read for everyone (it has been decided). */
export function closeRequestsStatement(db: D1Database, docType: string, docId: number) {
  return db
    .prepare("UPDATE notifications SET read_at = ?3 WHERE doc_type = ?1 AND doc_id = ?2 AND kind = 'approval_request' AND read_at IS NULL")
    .bind(docType, docId, Date.now());
}

export function approvalActionStatement(db: D1Database, a: { divisionId: number; docType: string; docId: number; action: string; userId: number; comment?: string | null }) {
  return db
    .prepare("INSERT INTO approval_actions (division_id, doc_type, doc_id, action, user_id, comment, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?5, ?5)")
    .bind(a.divisionId, a.docType, a.docId, a.action, a.userId, a.comment ?? null);
}

/**
 * Stock for a delivery note revision group: brings the stock movements of the group to `want`
 * (the lines of `docId`, or nothing when cancelling). Two statements, run in order:
 * products first, then the movement rows, both computed from the movements before this change.
 */
function deliveryStockStatements(db: D1Database, dn: DocRow, mode: "apply" | "reverse", userId: number) {
  const desired =
    mode === "apply"
      ? `SELECT product_id, -qty_milli AS q FROM delivery_note_lines WHERE delivery_note_id = ?1 AND product_id IS NOT NULL UNION ALL`
      : "";
  const delta = `SELECT product_id, SUM(q) AS delta FROM (
      ${desired}
      SELECT product_id, -qty_milli AS q FROM stock_movements
      WHERE doc_type = 'delivery_note' AND doc_id IN (SELECT id FROM delivery_notes WHERE revision_group_id = ?2)
    ) GROUP BY product_id HAVING SUM(q) <> 0`;
  const group = dn.revision_group_id ?? dn.id;
  return [
    db
      .prepare(`UPDATE products SET stock_qty_milli = stock_qty_milli + COALESCE((SELECT d.delta FROM (${delta}) d WHERE d.product_id = products.id), 0), updated_at = ?3
                WHERE id IN (SELECT product_id FROM (${delta}))`)
      .bind(dn.id, group, Date.now()),
    db
      .prepare(
        `INSERT INTO stock_movements (product_id, division_id, qty_milli, reason, doc_type, doc_id, movement_date, notes, created_by, updated_by)
         SELECT d.product_id, ?3, d.delta, 'delivery_note', 'delivery_note', ?1, ?4, ?5, ?6, ?6 FROM (${delta}) d`,
      )
      .bind(dn.id, group, dn.division_id, todayInQatar(), `${mode === "apply" ? "Delivery note" : "Cancelled delivery note"} ${docLabel(dn)}`, userId),
  ];
}

/** Runs one workflow action. Returns the new status. */
export async function runAction(db: D1Database, type: SalesDocType, id: number, action: WorkflowAction, user: CurrentUser, comment?: string | null): Promise<string> {
  const cfg = SALES_DOCS[type];
  const doc = await getDoc(db, type, id);
  if (!doc) throw new DocError(404, `${cfg.label} not found.`);
  const div = doc.division_id;
  const editor = canEditDoc(user, type, div);
  const approver = canApprove(user, div);
  const link = `${cfg.path}/${id}`;
  const label = docLabel(doc);
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [];
  let status = doc.status;
  const needLatest = () => {
    if (!doc.is_latest_revision) throw new DocError(409, "This is an old revision. Open the latest revision.");
  };

  switch (action) {
    case "submit": {
      if (!editor) throw new DocError(403, "You cannot submit this document.");
      if (!EDITABLE_STATUSES.includes(doc.status)) throw new DocError(409, "Only drafts can be submitted.");
      await assertHasContent(db, type, doc);
      status = "submitted";
      stmts.push(
        db.prepare(`UPDATE ${cfg.table} SET status = 'submitted', submitted_at = ?1, submitted_by = ?2, rejection_comment = NULL, updated_at = ?1, updated_by = ?2 WHERE id = ?3`).bind(now, user.id, id),
        notifyApproversStatement(db, {
          divisionId: div,
          title: `${cfg.label} ${label} to approve`,
          body: `${user.name ?? user.email} submitted ${cfg.label.toLowerCase()} ${label}.`,
          docType: type,
          docId: id,
          link,
          exceptUserId: user.id,
        }),
      );
      break;
    }
    case "approve":
    case "approve_now": {
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can approve.");
      if (action === "approve" && doc.status !== "submitted") throw new DocError(409, "Only submitted documents can be approved.");
      if (action === "approve_now" && !EDITABLE_STATUSES.includes(doc.status) && doc.status !== "submitted") throw new DocError(409, "This document is already decided.");
      needLatest();
      await assertHasContent(db, type, doc);
      let number = doc.number;
      let year = doc.number_year as number | null;
      let seq = doc.number_seq as number | null;
      if (!number) {
        const n = await allocateNumber(db, div, cfg.numberType, numberingYear(doc.doc_date));
        number = n.number;
        year = n.year;
        seq = n.seq;
      }
      status = "approved";
      if (action === "approve_now" && doc.status !== "submitted") {
        stmts.push(approvalActionStatement(db, { divisionId: div, docType: type, docId: id, action: "submit", userId: user.id }));
      }
      stmts.push(
        db
          .prepare(
            `UPDATE ${cfg.table} SET status = 'approved', number = ?1, number_year = ?2, number_seq = ?3, approved_at = ?4, approved_by = ?5,
               submitted_at = COALESCE(submitted_at, ?4), submitted_by = COALESCE(submitted_by, ?5), rejection_comment = NULL, updated_at = ?4, updated_by = ?5
             WHERE id = ?6`,
          )
          .bind(number, year, seq, now, user.id, id),
        closeRequestsStatement(db, type, id),
        notifyUserStatement(db, {
          userId: doc.submitted_by,
          divisionId: div,
          kind: "approved",
          title: `${cfg.label} ${number} approved`,
          body: `${user.name ?? user.email} approved ${cfg.label.toLowerCase()} ${number}${doc.revision ? ` REV. ${doc.revision}` : ""}.`,
          docType: type,
          docId: id,
          link,
          exceptUserId: user.id,
        }),
      );
      stmts.push(...approvalSideEffects(db, type, { ...doc, number }, user.id));
      break;
    }
    case "reject": {
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can reject.");
      if (doc.status !== "submitted") throw new DocError(409, "Only submitted documents can be rejected.");
      if (!comment?.trim()) throw new DocError(400, "Write why the document is rejected.");
      status = "rejected";
      stmts.push(
        db.prepare(`UPDATE ${cfg.table} SET status = 'rejected', rejected_at = ?1, rejected_by = ?2, rejection_comment = ?3, updated_at = ?1, updated_by = ?2 WHERE id = ?4`).bind(now, user.id, comment.trim(), id),
        closeRequestsStatement(db, type, id),
        notifyUserStatement(db, {
          userId: doc.submitted_by,
          divisionId: div,
          kind: "rejected",
          title: `${cfg.label} ${label} rejected`,
          body: `${user.name ?? user.email}: ${comment.trim()}`,
          docType: type,
          docId: id,
          link,
          exceptUserId: user.id,
        }),
      );
      break;
    }
    case "recall": {
      if (!editor) throw new DocError(403, "You cannot change this document.");
      if (doc.status !== "submitted") throw new DocError(409, "Only submitted documents can be recalled.");
      status = "draft";
      stmts.push(db.prepare(`UPDATE ${cfg.table} SET status = 'draft', updated_at = ?1, updated_by = ?2 WHERE id = ?3`).bind(now, user.id, id), closeRequestsStatement(db, type, id));
      break;
    }
    case "cancel": {
      if (!(editor || approver)) throw new DocError(403, "You cannot cancel this document.");
      if (doc.status === "cancelled") throw new DocError(409, "Already cancelled.");
      needLatest();
      if (type === "invoice" && Number(doc.amount_paid) > 0)
        throw new DocError(
          409,
          "This invoice has payments. Cancel or move the payments first.",
        );
      if (APPROVED_STATUSES.includes(doc.status) && !approver)
        throw new DocError(
          403,
          "Only an approver can cancel an approved document.",
        );
      if (
        type === "invoice" ||
        type === "client_po" ||
        type === "rfq" ||
        type === "supplier_po"
      ) {
        const used = await downstreamCount(db, type, doc);
        if (used) throw new DocError(409, `This ${cfg.label.toLowerCase()} is used by ${used}. Cancel those first.`);
      }
      status = "cancelled";
      stmts.push(
        db.prepare(`UPDATE ${cfg.table} SET status = 'cancelled', updated_at = ?1, updated_by = ?2 WHERE id = ?3`).bind(now, user.id, id),
        closeRequestsStatement(db, type, id),
      );
      if (type === "invoice") {
        stmts.push(
          db.prepare("UPDATE invoices SET balance = 0 WHERE id = ?1").bind(id),
          // AMC visits on this invoice (any revision) can be invoiced again.
          db.prepare("UPDATE amc_visits SET invoice_id = NULL, is_invoiced = 0 WHERE invoice_id IN (SELECT id FROM invoices WHERE revision_group_id = ?1)").bind(doc.revision_group_id ?? id),
          // Rent charges on this invoice (#844) are due again.
          db.prepare("UPDATE uc_charges SET invoice_id = NULL WHERE invoice_id IN (SELECT id FROM invoices WHERE revision_group_id = ?1)").bind(doc.revision_group_id ?? id),
        );
      }
      if (type === "delivery_note" && APPROVED_STATUSES.includes(doc.status)) stmts.push(...deliveryStockStatements(db, doc, "reverse", user.id));
      break;
    }
    case "mark_sent":
    case "accept":
    case "lose":
    case "reopen": {
      if (type !== "estimate") throw new DocError(400, "Not available for this document.");
      if (!editor) throw new DocError(403, "You cannot change this estimate.");
      needLatest();
      if (!APPROVED_STATUSES.includes(doc.status)) throw new DocError(409, "The estimate must be approved first.");
      status = action === "mark_sent" ? "sent" : action === "accept" ? "accepted" : action === "lose" ? "lost" : "approved";
      if (action === "lose" && !comment?.trim()) throw new DocError(400, "Write why the estimate was lost.");
      stmts.push(
        db
          .prepare(
            `UPDATE estimates SET status = ?1, sent_at = CASE WHEN ?1 = 'sent' THEN COALESCE(sent_at, ?2) ELSE sent_at END,
               accepted_at = CASE WHEN ?1 = 'accepted' THEN ?2 ELSE accepted_at END, lost_reason = CASE WHEN ?1 = 'lost' THEN ?3 ELSE lost_reason END,
               updated_at = ?2, updated_by = ?4 WHERE id = ?5`,
          )
          .bind(status, now, comment?.trim() ?? null, user.id, id),
      );
      break;
    }
    default:
      throw new DocError(400, "Unknown action.");
  }

  const approvalAction = action === "approve_now" ? "approve" : action;
  if (["submit", "approve", "approve_now", "reject", "recall"].includes(action)) {
    stmts.push(approvalActionStatement(db, { divisionId: div, docType: type, docId: id, action: approvalAction, userId: user.id, comment }));
  }
  stmts.push(
    auditStatement(db, {
      userId: user.id,
      divisionId: div,
      entityType: type,
      entityId: id,
      action: approvalAction === "approve" ? "approve" : approvalAction,
      summary: `${ACTION_WORDS[approvalAction] ?? approvalAction}${comment?.trim() ? `: ${comment.trim()}` : ""}`,
    }),
  );
  await db.batch(stmts);
  return status;
}

async function assertHasContent(db: D1Database, type: SalesDocType, doc: DocRow) {
  const cfg = SALES_DOCS[type];
  if (!cfg.linesTable) {
    if (!doc.total) throw new DocError(400, "Enter the PO amount first.");
    return;
  }
  const r = await db.prepare(`SELECT COUNT(*) AS n FROM ${cfg.linesTable} WHERE ${cfg.lineFk} = ?1`).bind(doc.id).first<{ n: number }>();
  if (!r?.n) throw new DocError(400, "Add at least one line first.");
}

async function downstreamCount(
  db: D1Database,
  type: SalesDocType,
  doc: DocRow,
): Promise<string | null> {
  const Q: Partial<Record<SalesDocType, [string, string, string]>> = {
    client_po: [
      `SELECT (SELECT COUNT(*) FROM invoices WHERE client_po_id = ?1 AND status <> 'cancelled') AS a, (SELECT COUNT(*) FROM delivery_notes WHERE client_po_id = ?1 AND status <> 'cancelled') AS b`,
      "invoice(s)",
      "delivery note(s)",
    ],
    invoice: [
      `SELECT (SELECT COUNT(*) FROM delivery_notes WHERE invoice_id = ?1 AND status <> 'cancelled') AS a, 0 AS b`,
      "delivery note(s)",
      "",
    ],
    rfq: [
      `SELECT (SELECT COUNT(*) FROM supplier_purchase_orders WHERE rfq_id = ?1 AND status <> 'cancelled') AS a, 0 AS b`,
      "supplier PO(s)",
      "",
    ],
    supplier_po: [
      `SELECT (SELECT COUNT(*) FROM goods_receipts WHERE supplier_po_id IN (SELECT id FROM supplier_purchase_orders WHERE revision_group_id = ?2)) AS a,
              (SELECT COUNT(*) FROM expenses WHERE supplier_po_id IN (SELECT id FROM supplier_purchase_orders WHERE revision_group_id = ?2) AND status <> 'cancelled') AS b`,
      "goods receipt(s)",
      "expense(s)",
    ],
  };
  const q = Q[type];
  if (!q) return null;
  const stmt = db.prepare(q[0]);
  const r = await (
    q[0].includes("?2")
      ? stmt.bind(doc.id, doc.revision_group_id ?? doc.id)
      : stmt.bind(doc.id)
  ).first<{ a: number; b: number }>();
  const parts = [];
  if (r?.a) parts.push(`${r.a} ${q[1]}`);
  if (r?.b) parts.push(`${r.b} ${q[2]}`);
  return parts.length ? parts.join(" and ") : null;
}

function approvalSideEffects(db: D1Database, type: SalesDocType, doc: DocRow, userId: number): D1PreparedStatement[] {
  switch (type) {
    case "invoice": {
      const paid = Number(doc.amount_paid ?? 0);
      const st = paymentStatus(doc.total, paid, (doc.due_date as string | null) ?? null, todayInQatar());
      return [db.prepare("UPDATE invoices SET balance = total - amount_paid, payment_status = ?2 WHERE id = ?1").bind(doc.id, st === "overdue" ? (paid ? "partially_paid" : "unpaid") : st)];
    }
    case "client_po":
      if (!doc.estimate_id) return [];
      // Receiving the client's order means the estimate was accepted.
      return [
        db
          .prepare(
            `UPDATE estimates SET status = 'accepted', accepted_at = ?2, updated_at = ?2
             WHERE revision_group_id = (SELECT revision_group_id FROM estimates WHERE id = ?1) AND is_latest_revision = 1 AND status IN ('approved', 'sent')`,
          )
          .bind(doc.estimate_id, Date.now()),
      ];
    case "delivery_note":
      return deliveryStockStatements(db, doc, "apply", userId);
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------
// Revisions
// ---------------------------------------------------------------------------

const COPY_COLS: Record<SalesDocType, string[]> = {
  estimate: [
    "client_id",
    "contact_id",
    "valid_until",
    "delivery_terms",
    "expected_cost",
  ],
  client_po: [
    "client_id",
    "contact_id",
    "estimate_id",
    "client_po_number",
    "client_po_date",
    "scan_key",
  ],
  invoice: [
    "client_id",
    "contact_id",
    "type",
    "estimate_id",
    "client_po_id",
    "amc_contract_id",
    "uc_lease_id",
    "period_start",
    "period_end",
    "due_date",
    "retention_bp",
    "retention_amount",
    "balance",
  ],
  delivery_note: [
    "client_id",
    "contact_id",
    "client_po_id",
    "invoice_id",
    "delivery_address",
    "delivered_at",
    "received_by_name",
  ],
  rfq: ["supplier_id", "supplier_contact_id", "reply_due_date"],
  supplier_po: [
    "supplier_id",
    "supplier_contact_id",
    "rfq_id",
    "delivery_text",
    "goods_text",
    "payment_text",
  ],
};
const DOC_COPY = [
  "division_id",
  "project_id",
  "number",
  "number_year",
  "number_seq",
  "revision_group_id",
  "doc_date",
  "currency",
  "exchange_rate_micros",
  "payment_terms",
  "subject",
  "notes",
  "internal_notes",
  "subtotal",
  "discount_amount",
  "vat_bp",
  "vat_amount",
  "total",
];

/** Editing an approved document: copies it into REV. n+1 (draft). The old revision is kept as it was. */
export async function reviseDoc(db: D1Database, type: SalesDocType, id: number, user: CurrentUser): Promise<number> {
  const cfg = SALES_DOCS[type];
  const doc = await getDoc(db, type, id);
  if (!doc) throw new DocError(404, `${cfg.label} not found.`);
  if (!canEditDoc(user, type, doc.division_id))
    throw new DocError(403, "You cannot change this document.");
  if (!doc.is_latest_revision)
    throw new DocError(409, "A newer revision already exists.");
  if (!APPROVED_STATUSES.includes(doc.status))
    throw new DocError(
      409,
      "Only approved documents get a new revision. Edit the draft instead.",
    );
  if (type === "invoice" && Number(doc.amount_paid) > 0)
    throw new DocError(
      409,
      "This invoice has payments, so it cannot be revised.",
    );
  if (type === "supplier_po" && doc.receipt_status !== "not_received")
    throw new DocError(
      409,
      "Goods were already received on this PO, so it cannot be revised. Make a new PO for the changes.",
    );
  const cols = [...DOC_COPY, ...COPY_COLS[type]];
  // Old row is flagged first, in the same batch, so the rent-period unique index never sees two latest rows.
  const [, ins] = await db.batch([
    db.prepare(`UPDATE ${cfg.table} SET is_latest_revision = 0, updated_at = ?2 WHERE id = ?1`).bind(id, Date.now()),
    db
      .prepare(
        `INSERT INTO ${cfg.table} (${cols.join(", ")}, revision, status, is_latest_revision, created_by, updated_by)
         SELECT ${cols.join(", ")}, revision + 1, 'draft', 1, ?2, ?2 FROM ${cfg.table} WHERE id = ?1 RETURNING id, revision`,
      )
      .bind(id, user.id),
  ]);
  const row = ins!.results![0] as { id: number; revision: number };
  const newId = row.id;
  const stmts: D1PreparedStatement[] = [];
  if (cfg.linesTable) {
    const extra = cfg.lineCost ? ", unit_cost" : "";
    stmts.push(
      db
        .prepare(
          `INSERT INTO ${cfg.linesTable} (${cfg.lineFk}, ${LINE_COLS}${extra}, created_by, updated_by)
           SELECT ?1, ${LINE_COLS}${extra}, ?3, ?3 FROM ${cfg.linesTable} WHERE ${cfg.lineFk} = ?2`,
        )
        .bind(newId, id, user.id),
    );
  }
  stmts.push(
    auditStatement(db, { userId: user.id, divisionId: doc.division_id, entityType: type, entityId: newId, action: "create", summary: `Created REV. ${row.revision} from ${docLabel(doc)}` }),
    auditStatement(db, { userId: user.id, divisionId: doc.division_id, entityType: type, entityId: id, action: "update", summary: `Superseded by REV. ${row.revision}` }),
  );
  await db.batch(stmts);
  return newId;
}
