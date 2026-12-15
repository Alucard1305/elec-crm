import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { auditStatement, canEditModule, canViewModule, columnsFor, firstIssue, notPrivate, notPrivateClientOf, privateExpr, schemaFor } from "../lib/entity";
import { allocateNumber } from "../lib/numbering";
import { DocError, approvalActionStatement, canApprove, closeRequestsStatement, notifyApproversStatement, notifyUserStatement } from "../lib/documents";
import { numberingYear } from "../../shared/numbering";
import { todayInQatar } from "../../shared/format";
import { EXPENSE_FIELDS } from "../../shared/purchasing";

/** Expenses on a project code, paid in cash, by transfer or cheque from a bank / cash account (SPEC §6 Purchasing). */
export const expenses = new Hono<AppEnv>();

const expenseSchema = schemaFor(EXPENSE_FIELDS).extend({
  supplierPoId: z.number().int().positive().nullable().optional(),
  method: z.enum(["cash", "transfer", "cheque"]),
  paymentStatus: z.enum(["pending", "paid"]).nullish().transform((v) => v ?? "pending"), // Dad #1140
  amount: z.number().int().positive("The amount must be more than zero").max(1e13),
});
type ExpenseInput = Record<string, string | number | boolean | null> & { amount: number; projectId: number; bankAccountId: number; supplierId?: number | null; supplierPoId?: number | null; ucUnitId?: number | null; method: string; currency?: string | null; chequeNumber?: string | null; chequeDate?: string | null };

interface ExpenseRow {
  id: number;
  division_id: number;
  project_id: number;
  supplier_po_id: number | null;
  number: string | null;
  expense_date: string;
  description: string;
  amount: number;
  currency: string;
  method: string;
  cheque_number: string | null;
  cheque_date: string | null;
  cheque_status: string | null;
  bank_account_id: number;
  status: string;
  submitted_by: number | null;
  payment_status: string;
  is_locked: number;
}

const FX = `COALESCE((SELECT rate_micros FROM exchange_rates r WHERE r.currency = ?1 ORDER BY effective_date DESC, id DESC LIMIT 1), 1000000)`;

/** Checks project, account and supplier PO; returns the division (the project's) and the QAR exchange rate. */
async function checkExpense(db: D1Database, v: ExpenseInput) {
  if (v.method === "cheque" && (!v.chequeNumber || !v.chequeDate)) throw new DocError(400, "Enter the cheque number and the cheque date.");
  const [proj, acc, po, fx, unit] = await db.batch([
    db.prepare("SELECT division_id FROM projects WHERE id = ?1").bind(v.projectId),
    db.prepare("SELECT division_id, currency, kind, status FROM bank_accounts WHERE id = ?1").bind(v.bankAccountId),
    db.prepare("SELECT division_id, supplier_id, project_id, status, currency, number FROM supplier_purchase_orders WHERE id = ?1").bind(v.supplierPoId ?? 0),
    db.prepare(`SELECT ${FX} AS rate`).bind(v.currency ?? "QAR"),
    db.prepare("SELECT project_id FROM uc_units WHERE id = ?1").bind(v.ucUnitId ?? 0),
  ]);
  const p = proj?.results?.[0] as { division_id: number } | undefined;
  if (!p) throw new DocError(400, "Choose the project code.");
  if (v.ucUnitId && (unit?.results?.[0] as { project_id: number } | undefined)?.project_id !== v.projectId) throw new DocError(400, "The unit belongs to another property (project).");
  const a = acc?.results?.[0] as { division_id: number; currency: string; kind: string; status: string } | undefined;
  if (!a || a.status !== "active") throw new DocError(400, "Choose an active bank or cash account.");
  if (a.division_id !== p.division_id) throw new DocError(400, "The account belongs to another division than the project.");
  if (v.method === "cash" && a.kind !== "cash") throw new DocError(400, "Cash is paid from a cash account.");
  if (v.method !== "cash" && a.kind === "cash") throw new DocError(400, "Transfers and cheques are paid from a bank account.");
  if (a.currency !== (v.currency ?? "QAR")) throw new DocError(400, `The account is in ${a.currency}; enter the expense in ${a.currency}.`);
  if (v.supplierPoId) {
    const o = po?.results?.[0] as { supplier_id: number; project_id: number; status: string; number: string } | undefined;
    if (!o || o.status !== "approved") throw new DocError(400, "The linked supplier PO must be approved.");
    if (v.supplierId && v.supplierId !== o.supplier_id) throw new DocError(400, "The supplier PO belongs to another supplier.");
  }
  const rate = (v.currency ?? "QAR") === "QAR" ? 1_000_000 : ((fx?.results?.[0] as { rate: number } | undefined)?.rate ?? 1_000_000);
  return { divisionId: p.division_id, rate };
}

/** Supplier PO paid amount (in the PO's currency) = its approved expenses, converted with their stored rates. */
function refreshPoStatement(db: D1Database, poId: number | null) {
  return db
    .prepare(
      `UPDATE supplier_purchase_orders SET amount_paid = COALESCE((SELECT ROUND(SUM(CASE WHEN e.currency = supplier_purchase_orders.currency THEN e.amount
           ELSE e.amount * 1.0 * e.exchange_rate_micros / supplier_purchase_orders.exchange_rate_micros END)) FROM expenses e WHERE e.supplier_po_id = ?1 AND e.status = 'approved'), 0),
         updated_at = ?2
       WHERE id = ?1`,
    )
    .bind(poId ?? 0, Date.now());
}

function bankTxnStatement(db: D1Database, e: ExpenseRow, userId: number) {
  return db
    .prepare(
      `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, source_id, project_id, description, reference, created_by, updated_by)
       VALUES (?1, ?2, ?3, ?4, 'expense', ?5, ?6, ?7, ?8, ?9, ?9)`,
    )
    .bind(e.division_id, e.bank_account_id, e.method === "cheque" ? (e.cheque_date ?? e.expense_date) : e.expense_date, -e.amount, e.id, e.project_id, `Expense ${e.number ?? ""} · ${e.description}`.trim(), e.cheque_number, userId);
}

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  view: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
  projectId: z.coerce.number().int().optional(),
  supplierId: z.coerce.number().int().optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("desc"),
});

expenses.get("/expenses", async (c) => {
  const q = listQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const user = c.get("user");
  const w = new Where();
  if (p.divisionId) w.add((n) => `e.division_id = ${n(p.divisionId)}`);
  if (p.projectId) w.add((n) => `e.project_id = ${n(p.projectId)}`);
  if (p.supplierId) w.add((n) => `e.supplier_id = ${n(p.supplierId)}`);
  if (!user.isSuperAdmin) {
    const hidden = Object.entries(user.permissions.expenses ?? {}).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`e.division_id NOT IN (${hidden.join(",")})`);
  }
  if (p.q) {
    w.add((n) => {
      const pre = n(likePattern(p.q!, "prefix"));
      const any = n(likePattern(p.q!, "contains"));
      return `(e.number LIKE ${pre} ESCAPE '\\' OR e.ce_number LIKE ${pre} ESCAPE '\\' OR pr.code LIKE ${pre} ESCAPE '\\' OR e.description LIKE ${any} ESCAPE '\\' OR s.name LIKE ${any} ESCAPE '\\' OR e.cheque_number LIKE ${pre} ESCAPE '\\')`;
    });
  }
  w.raw(notPrivate(user, "s")).raw(notPrivateClientOf(user, "pr"));
  if (p.view === "drafts") w.raw("e.status IN ('draft','rejected')");
  else if (p.view === "pending") w.raw("e.status = 'submitted'");
  else if (p.view === "cheques") w.raw("e.status = 'approved' AND e.cheque_status = 'pending'");
  else if (p.view === "approved") w.raw("e.status = 'approved'");
  else w.raw("e.status <> 'cancelled'");
  const SORT: Record<string, string> = { expenseDate: "e.expense_date", amount: "e.amount", number: "e.number_year DESC, e.number_seq", ceNumber: "e.ce_seq", category: "e.category", project: "pr.code", description: "e.description", supplierName: "s.name", method: "e.method", status: "e.status", paymentStatus: "e.payment_status" };
  const order = p.sort && SORT[p.sort] ? `${SORT[p.sort]} ${p.dir === "asc" ? "ASC" : "DESC"}, e.id DESC` : "e.expense_date DESC, e.id DESC";
  const from = `FROM expenses e JOIN projects pr ON pr.id = e.project_id JOIN divisions d ON d.id = e.division_id LEFT JOIN suppliers s ON s.id = e.supplier_id
    LEFT JOIN bank_accounts b ON b.id = e.bank_account_id ${w.sql}`;
  const res = await pagedList(c.env.DB, {
    select: `e.id, e.number, e.ce_number AS ceNumber, e.status, e.expense_date AS expenseDate, e.category, e.description, e.requested_by AS requestedBy, e.expense_type AS expenseType, e.location, e.amount, e.currency, e.method, e.cheque_status AS chequeStatus, e.payment_status AS paymentStatus, e.is_locked AS isLocked, e.activity, e.expense_month AS expenseMonth,
             e.project_id AS projectId, pr.code AS projectCode, pr.description AS projectName, s.name AS supplierName, d.name AS divisionName, COALESCE(b.short_name, b.bank_name) AS bankName`,
    from,
    params: w.params,
    orderBy: order,
    page: p.page,
    pageSize: p.pageSize,
  });
  const sum = await c.env.DB.prepare(`SELECT COALESCE(SUM(e.amount * e.exchange_rate_micros / 1000000), 0) AS total ${from}`).bind(...w.params).first<{ total: number }>();
  return c.json({ ...res, sums: { total: Math.round(sum?.total ?? 0) } });
});

/** Values for a new expense: from a supplier PO (supplier, project, amount still to pay) or a project. */
expenses.get("/expenses/prefill", async (c) => {
  const db = c.env.DB;
  const out: Record<string, unknown> = { expenseDate: todayInQatar(), method: "transfer", category: "Materials" };
  const poId = Number(c.req.query("supplierPoId")) || 0;
  const projectId = Number(c.req.query("projectId")) || 0;
  if (poId) {
    const po = await db
      .prepare(
        `SELECT o.id, o.number, o.revision, o.status, o.project_id, o.supplier_id, o.currency, o.total - o.amount_paid AS open, s.name AS supplier_name, p.code, p.description, p.division_id
         FROM supplier_purchase_orders o JOIN suppliers s ON s.id = o.supplier_id LEFT JOIN projects p ON p.id = o.project_id WHERE o.id = ?1`,
      )
      .bind(poId)
      .first<{ id: number; number: string | null; status: string; project_id: number; supplier_id: number; currency: string; open: number; supplier_name: string; code: string; description: string; division_id: number }>();
    if (!po || po.status !== "approved") return c.json({ error: "The supplier PO must be approved first." }, 409);
    Object.assign(out, {
      supplierPoId: po.id,
      supplierPoLabel: po.number,
      supplierId: po.supplier_id,
      projectId: po.project_id,
      divisionId: po.division_id,
      projectLabel: `${po.code} - ${po.description}`,
      currency: po.currency,
      amount: Math.max(0, po.open),
      description: `Payment of supplier PO ${po.number} · ${po.supplier_name}`,
    });
  } else if (projectId) {
    const p = await db.prepare("SELECT id, code, description, division_id FROM projects WHERE id = ?1").bind(projectId).first<{ id: number; code: string; description: string; division_id: number }>();
    if (p) Object.assign(out, { projectId: p.id, divisionId: p.division_id, projectLabel: `${p.code} - ${p.description}` });
  }
  return c.json(out);
});

expenses.get("/expenses/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const user = c.get("user");
  const [e, approvals, activity] = await db.batch([
    db
      .prepare(
        `SELECT e.*, ${privateExpr("s", "pr")} AS is_private, pr.code AS project_code, pr.description AS project_name, d.name AS division_name, s.name AS supplier_name, s.code AS supplier_code,
                b.bank_name, b.short_name, b.account_name, b.kind AS account_kind, o.number AS supplier_po_number, uu.code AS uc_unit_code, us.name AS submitted_by_name, ua.name AS approved_by_name
         FROM expenses e JOIN projects pr ON pr.id = e.project_id JOIN divisions d ON d.id = e.division_id LEFT JOIN suppliers s ON s.id = e.supplier_id
         LEFT JOIN bank_accounts b ON b.id = e.bank_account_id LEFT JOIN supplier_purchase_orders o ON o.id = e.supplier_po_id
         LEFT JOIN uc_units uu ON uu.id = e.uc_unit_id LEFT JOIN users us ON us.id = e.submitted_by LEFT JOIN users ua ON ua.id = e.approved_by WHERE e.id = ?1`,
      )
      .bind(id),
    db.prepare("SELECT a.id, a.action, a.comment, a.created_at AS at, u.name AS userName FROM approval_actions a LEFT JOIN users u ON u.id = a.user_id WHERE a.doc_type = 'expense' AND a.doc_id = ?1 ORDER BY a.id DESC").bind(id),
    db.prepare("SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'expense' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30").bind(id),
  ]);
  const row = e?.results?.[0] as ExpenseRow | undefined;
  if (!row || !canViewModule(user, "expenses", row.division_id) || ((row as { is_private?: number }).is_private && !user.isSuperAdmin)) return c.json({ error: "Expense not found." }, 404);
  return c.json({ expense: row, approvals: approvals?.results ?? [], activity: activity?.results ?? [], canEdit: canEditModule(user, "expenses", row.division_id), canApprove: canApprove(user, row.division_id) });
});

const COLS = EXPENSE_FIELDS;

expenses.post("/expenses", async (c) => {
  const user = c.get("user");
  const b = expenseSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data as ExpenseInput;
  const db = c.env.DB;
  const { divisionId, rate } = await checkExpense(db, v);
  if (!canEditModule(user, "expenses", divisionId)) return c.json({ error: "You cannot record expenses in this division." }, 403);
  const { cols, values } = columnsFor(COLS, v);
  const row = await db
    .prepare(
      `INSERT INTO expenses (${cols.join(", ")}, division_id, supplier_po_id, exchange_rate_micros, status, created_by, updated_by)
       VALUES (${cols.map((_, i) => `?${i + 1}`).join(", ")}, ?${cols.length + 1}, ?${cols.length + 2}, ?${cols.length + 3}, 'draft', ?${cols.length + 4}, ?${cols.length + 4}) RETURNING id`,
    )
    .bind(...values, divisionId, v.supplierPoId ?? null, rate, user.id)
    .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId, entityType: "expense", entityId: row!.id, action: "create", summary: `Recorded expense of ${v.currency ?? "QAR"} ${(v.amount / 100).toFixed(2)} (draft)` }).run();
  return c.json({ id: row!.id }, 201);
});

expenses.put("/expenses/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = expenseSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data as ExpenseInput;
  const db = c.env.DB;
  const old = await db.prepare("SELECT division_id, status, is_locked FROM expenses WHERE id = ?1").bind(id).first<{ division_id: number; status: string; is_locked: number }>();
  if (!old) return c.json({ error: "Expense not found." }, 404);
  if (old.is_locked) return c.json({ error: "This expense is locked." }, 409);
  if (!["draft", "rejected"].includes(old.status)) return c.json({ error: "Only draft expenses can be changed. Cancel an approved expense and record it again." }, 409);
  const { divisionId, rate } = await checkExpense(db, v);
  if (!canEditModule(user, "expenses", old.division_id) || !canEditModule(user, "expenses", divisionId)) return c.json({ error: "You cannot change this expense." }, 403);
  const { cols, values } = columnsFor(COLS, v);
  const n = cols.length;
  await db.batch([
    db
      .prepare(
        `UPDATE expenses SET ${cols.map((col, i) => `${col} = ?${i + 1}`).join(", ")}, division_id = ?${n + 1}, supplier_po_id = ?${n + 2}, exchange_rate_micros = ?${n + 3},
           status = 'draft', updated_at = ?${n + 4}, updated_by = ?${n + 5} WHERE id = ?${n + 6}`,
      )
      .bind(...values, divisionId, v.supplierPoId ?? null, rate, Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, divisionId, entityType: "expense", entityId: id, action: "update", summary: "Edited expense" }),
  ]);
  return c.json({ ok: true });
});

/** Dad #1140: Pending / Paid can change after approval too (an approved expense is otherwise fixed), until it is locked. */
expenses.put("/expenses/:id{[0-9]+}/payment", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = z.object({ paymentStatus: z.enum(["pending", "paid"]) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Choose Pending or Paid." }, 400);
  const db = c.env.DB;
  const e = await db.prepare("SELECT division_id, status, is_locked FROM expenses WHERE id = ?1").bind(id).first<{ division_id: number; status: string; is_locked: number }>();
  if (!e) return c.json({ error: "Expense not found." }, 404);
  if (!canEditModule(user, "expenses", e.division_id)) return c.json({ error: "You cannot change this expense." }, 403);
  if (e.is_locked) return c.json({ error: "This expense is locked." }, 409);
  if (e.status === "cancelled") return c.json({ error: "This expense is cancelled." }, 409);
  await db.batch([
    db.prepare("UPDATE expenses SET payment_status = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(b.data.paymentStatus, Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, divisionId: e.division_id, entityType: "expense", entityId: id, action: "update", summary: `Payment: ${b.data.paymentStatus === "paid" ? "Paid" : "Pending"}` }),
  ]);
  return c.json({ ok: true });
});

/** Dad #1140: Lock closes an approved expense once it is paid: no more changes, actions or CE number. Only a Super Admin unlocks. */
expenses.put("/expenses/:id{[0-9]+}/lock", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = z.object({ locked: z.boolean() }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Invalid request" }, 400);
  const db = c.env.DB;
  const e = await db.prepare("SELECT division_id, status, payment_status, is_locked FROM expenses WHERE id = ?1").bind(id).first<{ division_id: number; status: string; payment_status: string; is_locked: number }>();
  if (!e) return c.json({ error: "Expense not found." }, 404);
  if (b.data.locked) {
    if (!canEditModule(user, "expenses", e.division_id)) return c.json({ error: "You cannot change this expense." }, 403);
    if (e.status !== "approved" || e.payment_status !== "paid") return c.json({ error: "Only an approved expense marked Paid can be locked." }, 409);
  } else if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can unlock an expense." }, 403);
  await db.batch([
    db.prepare("UPDATE expenses SET is_locked = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(b.data.locked ? 1 : 0, Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, divisionId: e.division_id, entityType: "expense", entityId: id, action: "update", summary: b.data.locked ? "Locked" : "Unlocked" }),
  ]);
  return c.json({ ok: true });
});

/** Lowest next CE number (Dad #1178: "parti dal 2641-26"); a higher number already used keeps counting. */
export const FIRST_CE_SEQ = 2641;
const ceSchema = z.object({ ids: z.array(z.number().int().positive()).min(1).max(200), ceNumber: z.string().trim().min(1, "Type the CE number.").max(20) });

/** The next unused CE number, shown as a hint in the CE box (Dad #1255: the number itself is typed). */
expenses.get("/expenses/ce/next", async (c) => {
  const r = await c.env.DB.prepare(`SELECT MAX(COALESCE(MAX(ce_seq) + 1, 0), ${FIRST_CE_SEQ}) AS n FROM expenses`).first<{ n: number }>();
  return c.json({ ceNumber: `${r!.n}-${todayInQatar().slice(2, 4)}` });
});

/**
 * Dad #1036, #1255, #1266: puts the ticked expenses of one division under the typed CE number, one number for the group.
 * A number already used in the division adds them to that group; ticking a whole group and typing a new number renames it.
 * An expense keeps its CE number once submitted: only drafts move between groups.
 */
expenses.post("/expenses/ce", async (c) => {
  const user = c.get("user");
  const b = ceSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues.some((i) => i.path[0] === "ceNumber") ? "Type the CE number." : "Tick the expenses to group." }, 400);
  const ids = [...new Set(b.data.ids)];
  const ce = b.data.ceNumber;
  const db = c.env.DB;
  const marks = ids.map((_, i) => `?${i + 1}`).join(", ");
  const rows = (await db.prepare(`SELECT id, division_id, status, ce_number, is_locked FROM expenses WHERE id IN (${marks})`).bind(...ids).all<{ id: number; division_id: number; status: string; ce_number: string | null; is_locked: number }>()).results;
  if (rows.length !== ids.length) return c.json({ error: "Expense not found." }, 404);
  const divs = new Set(rows.map((r) => r.division_id));
  if (divs.size > 1) return c.json({ error: "A CE number groups expenses of one division only." }, 400);
  const div = rows[0]!.division_id;
  if (!canEditModule(user, "expenses", div)) return c.json({ error: "You cannot change these expenses." }, 403);
  if (rows.some((r) => r.status === "cancelled")) return c.json({ error: "Cancelled expenses cannot get a CE number." }, 409);
  if (rows.some((r) => r.is_locked)) return c.json({ error: "A locked expense cannot get a CE number." }, 409);
  const sent = rows.find((r) => r.ce_number && r.ce_number !== ce && !["draft", "rejected"].includes(r.status));
  if (sent) return c.json({ error: `CE ${sent.ce_number} is already submitted; only drafts change group.` }, 409);
  if (await db.prepare("SELECT 1 AS x FROM expenses WHERE ce_number = ?1 AND division_id <> ?2 AND status <> 'cancelled'").bind(ce, div).first()) {
    return c.json({ error: `CE ${ce} is used by another division.` }, 409);
  }
  const seq = /^\d+/.exec(ce)?.[0]; // keeps sorting and the next-number hint counting
  const n = ids.length;
  const done = (
    await db
      .prepare(
        `UPDATE expenses SET ce_seq = ?${n + 1}, ce_number = ?${n + 2}, updated_at = ?${n + 3}, updated_by = ?${n + 4}
         WHERE id IN (${marks}) AND status <> 'cancelled' AND is_locked = 0 RETURNING id`,
      )
      .bind(...ids, seq ? Number(seq) : null, ce, Date.now(), user.id)
      .all<{ id: number }>()
  ).results;
  if (!done.length) return c.json({ error: "These expenses changed meanwhile; reload and try again." }, 409);
  const old = new Map(rows.map((r) => [r.id, r.ce_number]));
  await db.batch(
    done.map((r) => {
      const was = old.get(r.id);
      return auditStatement(db, { userId: user.id, divisionId: div, entityType: "expense", entityId: r.id, action: "update", summary: was && was !== ce ? `CE ${was} changed to ${ce}` : `Grouped in CE ${ce}` });
    }),
  );
  return c.json({ ceNumber: ce, count: done.length });
});

const actionSchema = z.object({
  action: z.enum(["submit", "approve", "approve_now", "reject", "recall", "cancel", "clear"]),
  comment: z.string().trim().max(1000).nullable().optional(),
});

expenses.post("/expenses/:id{[0-9]+}/action", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = actionSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const { action, comment } = b.data;
  const db = c.env.DB;
  const e = await db.prepare("SELECT * FROM expenses WHERE id = ?1").bind(id).first<ExpenseRow>();
  if (!e) return c.json({ error: "Expense not found." }, 404);
  if (e.is_locked) return c.json({ error: "This expense is locked. Unlock it first." }, 409);
  const div = e.division_id;
  const editor = canEditModule(user, "expenses", div);
  const approver = canApprove(user, div);
  const now = Date.now();
  const link = `/expenses/${id}`;
  const label = e.number ?? `Draft #${id}`;
  const amountText = `${e.currency} ${(e.amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  const stmts: D1PreparedStatement[] = [];
  let status = e.status;
  switch (action) {
    case "submit":
      if (!editor) throw new DocError(403, "You cannot submit this expense.");
      if (!["draft", "rejected"].includes(e.status)) throw new DocError(409, "Only drafts can be submitted.");
      status = "submitted";
      stmts.push(
        db.prepare("UPDATE expenses SET status = 'submitted', submitted_at = ?1, submitted_by = ?2, rejection_comment = NULL, updated_at = ?1 WHERE id = ?3").bind(now, user.id, id),
        notifyApproversStatement(db, { divisionId: div, title: `Expense ${amountText} to approve`, body: `${user.name ?? user.email}: ${e.description}`, docType: "expense", docId: id, link, exceptUserId: user.id }),
      );
      break;
    case "approve":
    case "approve_now": {
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can approve.");
      if (action === "approve" && e.status !== "submitted") throw new DocError(409, "Only submitted expenses can be approved.");
      if (action === "approve_now" && !["draft", "rejected", "submitted"].includes(e.status)) throw new DocError(409, "This expense is already decided.");
      const n = e.number ? null : await allocateNumber(db, div, "expense", numberingYear(e.expense_date));
      const number = e.number ?? n!.number;
      const chequeStatus = e.method === "cheque" ? "pending" : null;
      status = "approved";
      if (action === "approve_now" && e.status !== "submitted") stmts.push(approvalActionStatement(db, { divisionId: div, docType: "expense", docId: id, action: "submit", userId: user.id }));
      stmts.push(
        db
          .prepare(
            `UPDATE expenses SET status = 'approved', number = ?1, number_year = COALESCE(?2, number_year), number_seq = COALESCE(?3, number_seq), cheque_status = ?4,
               approved_at = ?5, approved_by = ?6, submitted_at = COALESCE(submitted_at, ?5), submitted_by = COALESCE(submitted_by, ?6), updated_at = ?5 WHERE id = ?7`,
          )
          .bind(number, n?.year ?? null, n?.seq ?? null, chequeStatus, now, user.id, id),
        refreshPoStatement(db, e.supplier_po_id),
        closeRequestsStatement(db, "expense", id),
        notifyUserStatement(db, { userId: e.submitted_by, divisionId: div, kind: "approved", title: `Expense ${number} approved`, body: `${amountText} · ${e.description}`, docType: "expense", docId: id, link, exceptUserId: user.id }),
      );
      // Cheques leave the bank when cleared.
      if (!chequeStatus) stmts.push(bankTxnStatement(db, { ...e, number }, user.id));
      break;
    }
    case "reject":
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can reject.");
      if (e.status !== "submitted") throw new DocError(409, "Only submitted expenses can be rejected.");
      if (!comment) throw new DocError(400, "Write why the expense is rejected.");
      status = "rejected";
      stmts.push(
        db.prepare("UPDATE expenses SET status = 'rejected', rejection_comment = ?1, updated_at = ?2 WHERE id = ?3").bind(comment, now, id),
        closeRequestsStatement(db, "expense", id),
        notifyUserStatement(db, { userId: e.submitted_by, divisionId: div, kind: "rejected", title: `Expense ${label} rejected`, body: comment, docType: "expense", docId: id, link, exceptUserId: user.id }),
      );
      break;
    case "recall":
      if (!editor || e.status !== "submitted") throw new DocError(409, "Only submitted expenses can be recalled.");
      status = "draft";
      stmts.push(db.prepare("UPDATE expenses SET status = 'draft', updated_at = ?1 WHERE id = ?2").bind(now, id), closeRequestsStatement(db, "expense", id));
      break;
    case "clear":
      if (!(editor || approver)) throw new DocError(403, "You cannot change this expense.");
      if (e.status !== "approved" || e.cheque_status !== "pending") throw new DocError(409, "Only pending cheques can be cleared.");
      stmts.push(db.prepare("UPDATE expenses SET cheque_status = 'cleared', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id), bankTxnStatement(db, e, user.id));
      break;
    case "cancel":
      if (e.status === "cancelled") throw new DocError(409, "Already cancelled.");
      if (e.status === "approved" ? !approver : !editor) throw new DocError(403, "Only an approver can cancel an approved expense.");
      status = "cancelled";
      stmts.push(
        db.prepare("UPDATE expenses SET status = 'cancelled', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id),
        db.prepare("UPDATE bank_transactions SET status = 'cancelled', updated_at = ?1 WHERE source_type = 'expense' AND source_id = ?2").bind(now, id),
        refreshPoStatement(db, e.supplier_po_id),
        closeRequestsStatement(db, "expense", id),
      );
      break;
  }
  if (["submit", "approve", "approve_now", "reject", "recall"].includes(action)) {
    stmts.push(approvalActionStatement(db, { divisionId: div, docType: "expense", docId: id, action: action === "approve_now" ? "approve" : action, userId: user.id, comment }));
  }
  const words: Record<string, string> = { submit: "Submitted for approval", approve: "Approved", approve_now: "Approved", reject: "Rejected", recall: "Recalled", cancel: "Cancelled", clear: "Cheque cleared" };
  stmts.push(auditStatement(db, { userId: user.id, divisionId: div, entityType: "expense", entityId: id, action: action === "approve_now" ? "approve" : action, summary: `${words[action]}${comment ? `: ${comment}` : ""}` }));
  await db.batch(stmts);
  return c.json({ ok: true, status });
});
