import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import type { AppVariables, Env } from "../env";
import type { CurrentUser } from "../../shared/types";
import { auditStatement, canEditModule, canViewModule, firstIssue, notPrivateClientOf } from "../lib/entity";
import { DocError, canApprove, createDoc, docSchema, runAction, type DocInput } from "../lib/documents";
import { formatDocDate, todayInQatar } from "../../shared/format";
import { CHARGE_TYPE_LABEL, CHARGE_TYPES, covers, DEPOSIT_TYPES, RENT_MODES, rentPeriods, type DueRow } from "../../shared/rentals";

/** Urban Capital rentals, phase 1 (Dad #484/#488/#490): units of UC projects, tenancy contracts, rent received per month. */
type Vars = { Bindings: Env; Variables: AppVariables & { ucId: number } };
export const rentals = new Hono<Vars>();

// Mounted at "/", so guard only the /rentals paths. Rights are the "rentals" module's, for the Urban Capital division.
const ucAccess = createMiddleware<Vars>(async (c, next) => {
  const uc = await c.env.DB.prepare("SELECT id FROM divisions WHERE slug = 'urban-capital'").first<{ id: number }>();
  // Rentals are for Super Admins only (Dad #938).
  if (!uc || !c.get("user").isSuperAdmin || !canViewModule(c.get("user"), "rentals", uc.id)) return c.json({ error: "You cannot open Urban Capital rentals." }, 403);
  if (c.req.method !== "GET" && !canEditModule(c.get("user"), "rentals", uc.id)) return c.json({ error: "You can only view Urban Capital rentals." }, 403);
  c.set("ucId", uc.id);
  await next();
});
rentals.use("/rentals", ucAccess);
rentals.use("/rentals/*", ucAccess);
const r = rentals;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const money = z.number().int().min(0).max(1e12);
const text = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
const bad = (issues: unknown) => ({ error: "Please check the values.", issues });

const unitBody = z.object({
  projectId: z.number().int().positive(),
  code: z.string().trim().min(1).max(40),
  description: text(300),
  unitType: text(80),
  areaSqm: z.number().min(0).max(1e6).nullish(),
  ownerRent: money.nullish(),
  monthlyCosts: money.nullish(),
  proposedRent: money.nullish(),
  notes: text(20_000),
  furnished: z.boolean().default(false),
  tenantPaysKahramaa: z.boolean().default(false),
  tenantPaysWifi: z.boolean().default(false),
});

const leaseBody = z
  .object({
    unitId: z.number().int().positive(),
    clientId: z.number().int().positive().nullable().optional(),
    tenantName: z.string().trim().min(1).max(200),
    nationality: text(80),
    qatariId: text(40),
    passport: text(40),
    mobile: text(40),
    email: text(200),
    startDate: date,
    endDate: date.nullish().or(z.literal("")).transform((v) => v || null),
    monthlyRent: money,
    deposit: money.nullish(),
    depositType: z.enum(DEPOSIT_TYPES).nullish(),
    depositReturnedDate: date.nullish().or(z.literal("")).transform((v) => v || null),
    paymentMode: z.enum(RENT_MODES).nullish(),
    notes: text(20_000),
  })
  .refine((l) => !l.endDate || l.endDate >= l.startDate, { message: "The end date is before the start date.", path: ["endDate"] });

const receiptBody = z.object({
  leaseId: z.number().int().positive(),
  month,
  amount: money,
  paidDate: date.nullish().or(z.literal("")).transform((v) => v || null),
  mode: z.enum(RENT_MODES).nullish(),
  reference: text(80),
  bounced: z.boolean(),
});

/** The UC project the user may see, or null (other division, missing, or a Super Admin only client). */
function ucProject(db: D1Database, user: CurrentUser, ucId: number, projectId: number) {
  return db.prepare(`SELECT p.id, p.code FROM projects p WHERE p.id = ?1 AND p.division_id = ?2 AND ${notPrivateClientOf(user, "p")}`)
    .bind(projectId, ucId)
    .first<{ id: number; code: string }>();
}

/** The unit (with its project) the user may see, or null. */
function ucUnit(db: D1Database, user: CurrentUser, ucId: number, unitId: number) {
  return db.prepare(`SELECT u.id, u.code FROM uc_units u JOIN projects p ON p.id = u.project_id WHERE u.id = ?1 AND p.division_id = ?2 AND ${notPrivateClientOf(user, "p")}`)
    .bind(unitId, ucId)
    .first<{ id: number; code: string }>();
}

r.get("/rentals", async (c) => {
  const year = Number(c.req.query("year")) || new Date().getUTCFullYear();
  const ucId = c.get("ucId");
  const user = c.get("user");
  const seen = `p.division_id = ?1 AND ${notPrivateClientOf(user, "p")}`;
  const db = c.env.DB;
  const [properties, units, leases, receipts, rentInvoices, costs, charges, furniture] = await db.batch([
    db.prepare(`SELECT p.id, p.code, p.description, p.uc_landlord AS landlord, p.uc_ground_rent AS groundRent FROM projects p WHERE ${seen} ORDER BY p.code`).bind(ucId),
    db
      .prepare(
        `SELECT u.id, u.project_id AS projectId, u.code, u.description, u.unit_type AS unitType, u.area_sqm AS areaSqm, u.owner_rent AS ownerRent,
                u.monthly_costs AS monthlyCosts, u.proposed_rent AS proposedRent, u.notes,
                u.furnished, u.tenant_pays_kahramaa AS tenantPaysKahramaa, u.tenant_pays_wifi AS tenantPaysWifi
         FROM uc_units u JOIN projects p ON p.id = u.project_id WHERE ${seen} ORDER BY u.code`,
      )
      .bind(ucId),
    db
      .prepare(
        `SELECT l.id, l.unit_id AS unitId, l.client_id AS clientId, l.tenant_name AS tenantName, l.nationality, l.qatari_id AS qatariId, l.passport, l.mobile, l.email,
                l.start_date AS startDate, l.end_date AS endDate, l.monthly_rent AS monthlyRent, l.deposit, l.deposit_type AS depositType,
                l.deposit_returned_date AS depositReturnedDate, l.payment_mode AS paymentMode, l.notes
         FROM uc_leases l JOIN uc_units u ON u.id = l.unit_id JOIN projects p ON p.id = u.project_id WHERE ${seen} ORDER BY l.start_date DESC`,
      )
      .bind(ucId),
    db
      .prepare(
        `SELECT x.lease_id AS leaseId, x.month, x.amount, x.paid_date AS paidDate, x.mode, x.reference, x.bounced
         FROM uc_rent_receipts x JOIN uc_leases l ON l.id = x.lease_id JOIN uc_units u ON u.id = l.unit_id JOIN projects p ON p.id = u.project_id
         WHERE ${seen} AND x.month LIKE ?2`,
      )
      .bind(ucId, `${year}-%`),
    // Rent invoices (#842) decide the grid cell for their month; live = latest revision, not cancelled.
    db
      .prepare(
        `SELECT i.uc_lease_id AS leaseId, substr(i.period_start, 1, 7) AS month, i.total, i.amount_paid AS paid
         FROM invoices i JOIN uc_leases l ON l.id = i.uc_lease_id JOIN uc_units u ON u.id = l.unit_id JOIN projects p ON p.id = u.project_id
         WHERE ${seen} AND i.type = 'rent' AND i.is_latest_revision = 1 AND i.status <> 'cancelled' AND i.period_start LIKE ?2`,
      )
      .bind(ucId, `${year}-%`),
    // Unit costs = Urban Capital expenses (#490/#492), in QAR; only approved ones count, the others show as pending.
    db
      .prepare(
        `SELECT e.id, e.number, e.project_id AS projectId, e.uc_unit_id AS unitId, e.expense_date AS expenseDate, e.category, e.description, e.status,
                CAST(ROUND(e.amount * 1.0 * e.exchange_rate_micros / 1000000) AS INTEGER) AS amount
         FROM expenses e JOIN projects p ON p.id = e.project_id
         WHERE ${seen} AND e.expense_date LIKE ?2 AND e.status NOT IN ('cancelled', 'rejected') ORDER BY e.expense_date, e.id`,
      )
      .bind(ucId, `${year}-%`),
    // Charges to tenants (#496): this year's, plus older ones still due.
    db
      .prepare(
        `SELECT ch.id, ch.lease_id AS leaseId, ch.charge_date AS chargeDate, ch.month, ch.type, ch.description, ch.amount, ch.paid_date AS paidDate,
                i.id AS invoiceId, i.number AS invoiceNumber, i.payment_status AS invoicePaymentStatus
         FROM uc_charges ch JOIN uc_leases l ON l.id = ch.lease_id JOIN uc_units u ON u.id = l.unit_id JOIN projects p ON p.id = u.project_id
         LEFT JOIN invoices i ON i.revision_group_id = (SELECT revision_group_id FROM invoices WHERE id = ch.invoice_id) AND i.is_latest_revision = 1
         WHERE ${seen} AND (ch.month LIKE ?2 OR (ch.paid_date IS NULL AND COALESCE(i.payment_status, '') <> 'paid')) ORDER BY ch.month DESC, ch.id DESC`,
      )
      .bind(ucId, `${year}-%`),
    // Furniture list (#494), all years. shortcut: no paging, fine for a few hundred items; page it if the list grows past ~2,000.
    db
      .prepare(
        `SELECT f.id, f.project_id AS projectId, f.unit_id AS unitId, f.item_date AS itemDate, f.code, f.description, f.quantity, f.unit_cost AS unitCost,
                f.supplier, f.cash_ref AS cashRef, f.replaced_date AS replacedDate, f.notes
         FROM uc_furniture f JOIN projects p ON p.id = f.project_id WHERE ${seen} ORDER BY f.item_date DESC, f.id DESC`,
      )
      .bind(ucId),
  ]);
  return c.json({
    year,
    canEdit: canEditModule(user, "rentals", ucId),
    properties: properties!.results,
    units: (units!.results as Record<string, unknown>[]).map((u) => ({ ...u, furnished: !!u.furnished, tenantPaysKahramaa: !!u.tenantPaysKahramaa, tenantPaysWifi: !!u.tenantPaysWifi })),
    leases: leases!.results,
    receipts: (receipts!.results as Record<string, unknown>[]).map((x) => ({ ...x, bounced: !!x.bounced })),
    rentInvoices: rentInvoices!.results,
    costs: costs!.results,
    charges: charges!.results,
    furniture: furniture!.results,
  });
});

/** Units of one property, for the unit picker on Urban Capital expenses. */
r.get("/rentals/units", async (c) => {
  const projectId = Number(c.req.query("projectId"));
  if (!Number.isInteger(projectId) || projectId <= 0) return c.json([]);
  const { results } = await c.env.DB.prepare(
    `SELECT u.id, u.code FROM uc_units u JOIN projects p ON p.id = u.project_id WHERE u.project_id = ?1 AND p.division_id = ?2 AND ${notPrivateClientOf(c.get("user"), "p")} ORDER BY u.code`,
  )
    .bind(projectId, c.get("ucId"))
    .all();
  return c.json(results);
});

const unitValues = (b: z.infer<typeof unitBody>) => [
  b.projectId, b.code, b.description, b.unitType, b.areaSqm ?? null, b.ownerRent ?? null, b.monthlyCosts ?? null, b.proposedRent ?? null, b.notes,
  b.furnished ? 1 : 0, b.tenantPaysKahramaa ? 1 : 0, b.tenantPaysWifi ? 1 : 0,
];

async function saveUnit(c: Context<Vars>, id: number | null) {
  const parsed = unitBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error.issues), 400);
  const b = parsed.data;
  const ucId = c.get("ucId");
  if (!(await ucProject(c.env.DB, c.get("user"), ucId, b.projectId))) return c.json({ error: "Choose an Urban Capital project (the property)." }, 400);
  if (id !== null && !(await ucUnit(c.env.DB, c.get("user"), ucId, id))) return c.json({ error: "Unit not found." }, 404);
  const dup = await c.env.DB.prepare("SELECT id FROM uc_units WHERE code = ?1 AND id <> ?2").bind(b.code, id ?? 0).first();
  if (dup) return c.json({ error: `Unit code ${b.code} already exists.` }, 409);
  const user = c.get("user");
  const db = c.env.DB;
  const row =
    id === null
      ? await db
          .prepare(
            "INSERT INTO uc_units (project_id, code, description, unit_type, area_sqm, owner_rent, monthly_costs, proposed_rent, notes, furnished, tenant_pays_kahramaa, tenant_pays_wifi, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13) RETURNING id",
          )
          .bind(...unitValues(b), user.id)
          .first<{ id: number }>()
      : await db
          .prepare(
            "UPDATE uc_units SET project_id = ?1, code = ?2, description = ?3, unit_type = ?4, area_sqm = ?5, owner_rent = ?6, monthly_costs = ?7, proposed_rent = ?8, notes = ?9, furnished = ?10, tenant_pays_kahramaa = ?11, tenant_pays_wifi = ?12, updated_by = ?13, updated_at = ?14 WHERE id = ?15 RETURNING id",
          )
          .bind(...unitValues(b), user.id, Date.now(), id)
          .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId: ucId, entityType: "uc_unit", entityId: row!.id, action: id === null ? "create" : "update", summary: `Unit ${b.code}` }).run();
  return c.json({ id: row!.id }, id === null ? 201 : 200);
}

r.post("/rentals/units", (c) => saveUnit(c, null));
r.put("/rentals/units/:id{[0-9]+}", (c) => saveUnit(c, Number(c.req.param("id"))));

const leaseValues = (b: z.infer<typeof leaseBody>) => [
  b.unitId, b.tenantName, b.nationality, b.qatariId, b.passport, b.mobile, b.email, b.startDate, b.endDate, b.monthlyRent, b.deposit ?? null, b.depositType ?? null, b.paymentMode ?? null, b.notes,
  b.depositReturnedDate,
];

async function saveLease(c: Context<Vars>, id: number | null) {
  const parsed = leaseBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error.issues), 400);
  const b = parsed.data;
  const ucId = c.get("ucId");
  const unit = await ucUnit(c.env.DB, c.get("user"), ucId, b.unitId);
  if (!unit) return c.json({ error: "Unit not found." }, 404);
  const db = c.env.DB;
  let clientId = b.clientId ?? null;
  if (b.clientId && !(await db.prepare("SELECT 1 AS ok FROM client_divisions WHERE client_id = ?1 AND division_id = ?2").bind(b.clientId, ucId).first()))
    return c.json({ error: "Choose a Tenant of Urban Capital." }, 400);
  if (id !== null) {
    const old = await db.prepare("SELECT unit_id, client_id FROM uc_leases WHERE id = ?1").bind(id).first<{ unit_id: number; client_id: number | null }>();
    if (!old || !(await ucUnit(c.env.DB, c.get("user"), ucId, old.unit_id))) return c.json({ error: "Contract not found." }, 404);
    // An omitted clientId keeps the stored Tenant; only an explicit null clears it.
    if (b.clientId === undefined) clientId = old.client_id;
  }
  // A unit has one tenant at a time; only the handover month may be shared.
  const { results: others } = await db
    .prepare("SELECT start_date AS startDate, end_date AS endDate, tenant_name AS tenantName FROM uc_leases WHERE unit_id = ?1 AND id <> ?2")
    .bind(b.unitId, id ?? 0)
    .all<{ startDate: string; endDate: string | null; tenantName: string }>();
  const clash = others.find((o) => o.startDate < (b.endDate ?? "9999-12-31") && b.startDate < (o.endDate ?? "9999-12-31") && !(o.endDate && o.endDate.slice(0, 7) === b.startDate.slice(0, 7)) && !(b.endDate && b.endDate.slice(0, 7) === o.startDate.slice(0, 7)));
  if (clash) return c.json({ error: `Unit ${unit.code} is already let to ${clash.tenantName} in those dates.` }, 409);
  const user = c.get("user");
  const row =
    id === null
      ? await db
          .prepare(
            `INSERT INTO uc_leases (unit_id, tenant_name, nationality, qatari_id, passport, mobile, email, start_date, end_date, monthly_rent, deposit, deposit_type, payment_mode, notes, deposit_returned_date, client_id, created_by, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?17) RETURNING id`,
          )
          .bind(...leaseValues(b), clientId, user.id)
          .first<{ id: number }>()
      : await db
          .prepare(
            `UPDATE uc_leases SET unit_id = ?1, tenant_name = ?2, nationality = ?3, qatari_id = ?4, passport = ?5, mobile = ?6, email = ?7, start_date = ?8, end_date = ?9,
             monthly_rent = ?10, deposit = ?11, deposit_type = ?12, payment_mode = ?13, notes = ?14, deposit_returned_date = ?15, client_id = ?16, updated_by = ?17, updated_at = ?18 WHERE id = ?19 RETURNING id`,
          )
          .bind(...leaseValues(b), clientId, user.id, Date.now(), id)
          .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId: ucId, entityType: "uc_lease", entityId: row!.id, action: id === null ? "create" : "update", summary: `Contract ${unit.code}: ${b.tenantName}` }).run();
  return c.json({ id: row!.id }, id === null ? 201 : 200);
}

r.post("/rentals/leases", (c) => saveLease(c, null));
r.put("/rentals/leases/:id{[0-9]+}", (c) => saveLease(c, Number(c.req.param("id"))));

/** Rent for one contract and month: set (create or replace), or clear with DELETE. */
r.put("/rentals/receipts", async (c) => {
  const parsed = receiptBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error.issues), 400);
  const b = parsed.data;
  const ucId = c.get("ucId");
  const db = c.env.DB;
  const lease = await db
    .prepare("SELECT unit_id AS unitId, start_date AS startDate, end_date AS endDate, tenant_name AS tenantName FROM uc_leases WHERE id = ?1")
    .bind(b.leaseId)
    .first<{ unitId: number; startDate: string; endDate: string | null; tenantName: string }>();
  if (!lease || !(await ucUnit(c.env.DB, c.get("user"), ucId, lease.unitId))) return c.json({ error: "Contract not found." }, 404);
  if (!covers(lease, b.month)) return c.json({ error: `The contract of ${lease.tenantName} does not cover ${b.month}.` }, 400);
  const user = c.get("user");
  await db
    .prepare(
      `INSERT INTO uc_rent_receipts (lease_id, month, amount, paid_date, mode, reference, bounced, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
       ON CONFLICT (lease_id, month) DO UPDATE SET amount = ?3, paid_date = ?4, mode = ?5, reference = ?6, bounced = ?7, updated_by = ?8, updated_at = ?9`,
    )
    .bind(b.leaseId, b.month, b.amount, b.paidDate, b.mode ?? null, b.reference, b.bounced ? 1 : 0, user.id, Date.now())
    .run();
  await auditStatement(db, { userId: user.id, divisionId: ucId, entityType: "uc_lease", entityId: b.leaseId, action: "update", summary: `Rent ${b.month}: ${b.amount / 100} QAR${b.bounced ? " (bounced)" : ""}` }).run();
  return c.json({ ok: true });
});

r.delete("/rentals/receipts", async (c) => {
  const leaseId = Number(c.req.query("leaseId"));
  const m = month.safeParse(c.req.query("month"));
  if (!Number.isInteger(leaseId) || !m.success) return c.json({ error: "Please check the values." }, 400);
  const ucId = c.get("ucId");
  const db = c.env.DB;
  const lease = await db.prepare("SELECT unit_id FROM uc_leases WHERE id = ?1").bind(leaseId).first<{ unit_id: number }>();
  if (!lease || !(await ucUnit(c.env.DB, c.get("user"), ucId, lease.unit_id))) return c.json({ error: "Contract not found." }, 404);
  await db.prepare("DELETE FROM uc_rent_receipts WHERE lease_id = ?1 AND month = ?2").bind(leaseId, m.data).run();
  await auditStatement(db, { userId: c.get("user").id, divisionId: ucId, entityType: "uc_lease", entityId: leaseId, action: "update", summary: `Rent ${m.data} cleared` }).run();
  return c.json({ ok: true });
});

const chargeBody = z.object({
  leaseId: z.number().int().positive(),
  chargeDate: date,
  month,
  type: z.enum(CHARGE_TYPES),
  description: text(300),
  amount: money.refine((v) => v > 0, "Enter the amount."),
  paidDate: date.nullish().or(z.literal("")).transform((v) => v || null),
});

/** Error text when the charge is on an invoice (it must be cancelled first), else null. */
async function chargeInvoiceLock(db: D1Database, id: number) {
  const row = await db
    .prepare(
      `SELECT ch.invoice_id AS invoiceId,
              (SELECT i.number FROM invoices i WHERE i.revision_group_id = (SELECT revision_group_id FROM invoices WHERE id = ch.invoice_id) AND i.is_latest_revision = 1) AS number
       FROM uc_charges ch WHERE ch.id = ?1`,
    )
    .bind(id)
    .first<{ invoiceId: number | null; number: string | null }>();
  return row?.invoiceId ? `This charge is on invoice ${row.number ?? "a draft invoice"}. Cancel the invoice to change it.` : null;
}

/** Charges to a tenant (#496): add, edit, mark paid (paidDate), or delete a wrong one. */
async function saveCharge(c: Context<Vars>, id: number | null) {
  const parsed = chargeBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error.issues), 400);
  const b = parsed.data;
  const ucId = c.get("ucId");
  const db = c.env.DB;
  const lease = await db.prepare("SELECT unit_id, tenant_name FROM uc_leases WHERE id = ?1").bind(b.leaseId).first<{ unit_id: number; tenant_name: string }>();
  if (!lease || !(await ucUnit(db, c.get("user"), ucId, lease.unit_id))) return c.json({ error: "Contract not found." }, 404);
  if (id !== null) {
    const old = await db.prepare("SELECT l.unit_id FROM uc_charges ch JOIN uc_leases l ON l.id = ch.lease_id WHERE ch.id = ?1").bind(id).first<{ unit_id: number }>();
    if (!old || !(await ucUnit(db, c.get("user"), ucId, old.unit_id))) return c.json({ error: "Charge not found." }, 404);
    const locked = await chargeInvoiceLock(db, id);
    if (locked) return c.json({ error: locked }, 409);
  }
  const user = c.get("user");
  const vals = [b.leaseId, b.chargeDate, b.month, b.type, b.description, b.amount, b.paidDate];
  const row =
    id === null
      ? await db
          .prepare("INSERT INTO uc_charges (lease_id, charge_date, month, type, description, amount, paid_date, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8) RETURNING id")
          .bind(...vals, user.id)
          .first<{ id: number }>()
      : await db
          .prepare("UPDATE uc_charges SET lease_id = ?1, charge_date = ?2, month = ?3, type = ?4, description = ?5, amount = ?6, paid_date = ?7, updated_by = ?8, updated_at = ?9 WHERE id = ?10 RETURNING id")
          .bind(...vals, user.id, Date.now(), id)
          .first<{ id: number }>();
  await auditStatement(db, {
    userId: user.id, divisionId: ucId, entityType: "uc_lease", entityId: b.leaseId, action: id === null ? "create" : "update",
    summary: `Charge ${b.type} ${b.month} to ${lease.tenant_name}: ${b.amount / 100} QAR${b.paidDate ? " (paid)" : ""}`,
  }).run();
  return c.json({ id: row!.id }, id === null ? 201 : 200);
}

r.post("/rentals/charges", (c) => saveCharge(c, null));
r.put("/rentals/charges/:id{[0-9]+}", (c) => saveCharge(c, Number(c.req.param("id"))));
r.delete("/rentals/charges/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT ch.lease_id, l.unit_id FROM uc_charges ch JOIN uc_leases l ON l.id = ch.lease_id WHERE ch.id = ?1").bind(id).first<{ lease_id: number; unit_id: number }>();
  if (!old || !(await ucUnit(db, c.get("user"), c.get("ucId"), old.unit_id))) return c.json({ error: "Charge not found." }, 404);
  const locked = await chargeInvoiceLock(db, id);
  if (locked) return c.json({ error: locked }, 409);
  await db.batch([
    db.prepare("DELETE FROM uc_charges WHERE id = ?1").bind(id),
    auditStatement(db, { userId: c.get("user").id, divisionId: c.get("ucId"), entityType: "uc_lease", entityId: old.lease_id, action: "update", summary: `Charge #${id} deleted` }),
  ]);
  return c.json({ ok: true });
});

const furnitureBody = z.object({
  projectId: z.number().int().positive(),
  unitId: z.number().int().positive().nullish(),
  itemDate: date,
  code: text(40),
  description: z.string().trim().min(1).max(300),
  quantity: z.number().int().min(1).max(100_000),
  unitCost: money.nullish(),
  supplier: text(200),
  cashRef: text(40),
  replacedDate: date.nullish().or(z.literal("")).transform((v) => v || null),
  notes: text(5_000),
});

/** Furniture list (#494): items bought for a property or one of its units; replacedDate marks the ones replaced. */
async function saveFurniture(c: Context<Vars>, id: number | null) {
  const parsed = furnitureBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error.issues), 400);
  const b = parsed.data;
  const ucId = c.get("ucId");
  const db = c.env.DB;
  const user = c.get("user");
  if (!(await ucProject(db, user, ucId, b.projectId))) return c.json({ error: "Choose an Urban Capital project (the property)." }, 400);
  if (b.unitId) {
    const u = await db.prepare("SELECT project_id FROM uc_units WHERE id = ?1").bind(b.unitId).first<{ project_id: number }>();
    if (u?.project_id !== b.projectId) return c.json({ error: "The unit belongs to another property." }, 400);
  }
  if (id !== null) {
    const old = await db.prepare("SELECT project_id FROM uc_furniture WHERE id = ?1").bind(id).first<{ project_id: number }>();
    if (!old || !(await ucProject(db, user, ucId, old.project_id))) return c.json({ error: "Item not found." }, 404);
  }
  const vals = [b.projectId, b.unitId ?? null, b.itemDate, b.code, b.description, b.quantity, b.unitCost ?? null, b.supplier, b.cashRef, b.replacedDate, b.notes];
  const row =
    id === null
      ? await db
          .prepare(
            `INSERT INTO uc_furniture (project_id, unit_id, item_date, code, description, quantity, unit_cost, supplier, cash_ref, replaced_date, notes, created_by, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12) RETURNING id`,
          )
          .bind(...vals, user.id)
          .first<{ id: number }>()
      : await db
          .prepare(
            `UPDATE uc_furniture SET project_id = ?1, unit_id = ?2, item_date = ?3, code = ?4, description = ?5, quantity = ?6, unit_cost = ?7, supplier = ?8, cash_ref = ?9,
             replaced_date = ?10, notes = ?11, updated_by = ?12, updated_at = ?13 WHERE id = ?14 RETURNING id`,
          )
          .bind(...vals, user.id, Date.now(), id)
          .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId: ucId, entityType: "uc_furniture", entityId: row!.id, action: id === null ? "create" : "update", summary: `Furniture: ${b.description}${b.replacedDate ? " (replaced)" : ""}` }).run();
  return c.json({ id: row!.id }, id === null ? 201 : 200);
}

r.post("/rentals/furniture", (c) => saveFurniture(c, null));
r.put("/rentals/furniture/:id{[0-9]+}", (c) => saveFurniture(c, Number(c.req.param("id"))));

type DueLease = { id: number; unitCode: string; projectId: number; tenantName: string; clientId: number | null; startDate: string; endDate: string | null; monthlyRent: number };
const dueLeaseSql = (user: CurrentUser) =>
  `SELECT l.id, u.code AS unitCode, u.project_id AS projectId, l.tenant_name AS tenantName, l.client_id AS clientId, l.start_date AS startDate, l.end_date AS endDate, l.monthly_rent AS monthlyRent
   FROM uc_leases l JOIN uc_units u ON u.id = l.unit_id JOIN projects p ON p.id = u.project_id WHERE p.division_id = ?1 AND ${notPrivateClientOf(user, "p")}`;

/** Rent due (Dad #842/#844): every period started by `date` (default today + 7) with no live rent invoice and no receipt for its month. */
r.get("/rentals/due", async (c) => {
  const ucId = c.get("ucId");
  const user = c.get("user");
  if (!canEditModule(user, "rentals", ucId)) return c.json({ error: "You cannot issue rent invoices." }, 403);
  const today = todayInQatar();
  const q = date.safeParse(c.req.query("date"));
  const upTo = q.success ? q.data : new Date(Date.parse(today) + 7 * 86_400_000).toISOString().slice(0, 10);
  const db = c.env.DB;
  const [leases, invoiced, receipts, charges] = await db.batch([
    db.prepare(`${dueLeaseSql(user)} AND l.start_date <= ?2 ORDER BY u.code`).bind(ucId, upTo),
    db.prepare("SELECT uc_lease_id AS leaseId, substr(period_start, 1, 7) AS start FROM invoices WHERE uc_lease_id IS NOT NULL AND is_latest_revision = 1 AND status <> 'cancelled'"),
    db.prepare("SELECT lease_id AS leaseId, month FROM uc_rent_receipts"),
    db.prepare("SELECT id, lease_id AS leaseId, type, description, amount FROM uc_charges WHERE invoice_id IS NULL AND paid_date IS NULL ORDER BY charge_date, id"),
  ]);
  const done = new Set([
    ...(invoiced!.results as { leaseId: number; start: string }[]).map((x) => `${x.leaseId}|${x.start}`), // by month: a corrected start date must not re-offer billed months
    ...(receipts!.results as { leaseId: number; month: string }[]).map((x) => `${x.leaseId}|${x.month}`),
  ]);
  const open = charges!.results as (DueRow["charges"][number] & { leaseId: number })[];
  const rows: DueRow[] = [];
  for (const l of leases!.results as DueLease[]) {
    const due = rentPeriods(l, upTo).filter((p) => !done.has(`${l.id}|${p.start}`) && !done.has(`${l.id}|${p.start.slice(0, 7)}`));
    due.forEach((period, i) =>
      rows.push({
        leaseId: l.id, unitCode: l.unitCode, projectId: l.projectId, tenantName: l.tenantName, clientId: l.clientId, period, late: period.start < today,
        charges: i ? [] : open.filter((x) => x.leaseId === l.id).map(({ id, type, description, amount }) => ({ id, type, description, amount })),
      }),
    );
  }
  rows.sort((a, b) => a.period.start.localeCompare(b.period.start) || a.unitCode.localeCompare(b.unitCode));
  return c.json({ date: upTo, rows });
});

const issueBody = z.object({
  items: z.array(z.object({ leaseId: z.number().int().positive(), periodStart: date, chargeIds: z.array(z.number().int().positive()).max(200).default([]) })).min(1).max(200),
});

/**
 * Issue invoices (Dad #842/#844): one rent invoice per item, rent for the period (recomputed here, never the browser's amount)
 * plus the chosen open charges of that contract. A refused item is skipped with its reason; the rest of the batch goes on.
 */
r.post("/rentals/invoices", async (c) => {
  const parsed = issueBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json(bad(parsed.error.issues), 400);
  const ucId = c.get("ucId");
  const user = c.get("user");
  const db = c.env.DB;
  const today = todayInQatar();
  const issued: { leaseId: number; invoiceId: number; number: string | null }[] = [];
  const skipped: { leaseId: number; reason: string }[] = [];
  for (const it of parsed.data.items) {
    const skip = (reason: string) => skipped.push({ leaseId: it.leaseId, reason });
    const l = await db.prepare(`${dueLeaseSql(user)} AND l.id = ?2`).bind(ucId, it.leaseId).first<DueLease>();
    if (!l) { skip("Contract not found."); continue; }
    if (!l.clientId) { skip("Link a Tenant first"); continue; }
    const period = rentPeriods(l, it.periodStart).find((p) => p.start === it.periodStart);
    if (!period) { skip(`No rent period of this contract starts on ${formatDocDate(it.periodStart)}.`); continue; }
    const [inv, rec, ch] = await db.batch([
      db.prepare("SELECT 1 AS x FROM invoices WHERE uc_lease_id = ?1 AND substr(period_start, 1, 7) = ?2 AND is_latest_revision = 1 AND status <> 'cancelled'").bind(l.id, period.start.slice(0, 7)),
      db.prepare("SELECT 1 AS x FROM uc_rent_receipts WHERE lease_id = ?1 AND month = ?2").bind(l.id, period.start.slice(0, 7)),
      // Only open charges of this contract; any other id sent by the browser is ignored.
      db.prepare("SELECT id, type, description, amount FROM uc_charges WHERE lease_id = ?1 AND invoice_id IS NULL AND paid_date IS NULL AND id IN (SELECT value FROM json_each(?2)) ORDER BY charge_date, id").bind(l.id, JSON.stringify(it.chargeIds)),
    ]);
    const already = `Rent for ${period.start.slice(0, 7)} is already invoiced.`;
    if (inv?.results?.length) { skip(already); continue; }
    if (rec?.results?.length) { skip(`Rent for ${period.start.slice(0, 7)} is already recorded as received.`); continue; }
    const charges = ch!.results as { id: number; type: string; description: string | null; amount: number }[];
    const line = (description: string, unit: string, unitPrice: number) => ({ productId: null, code: null, description, unit, qtyMilli: 1000, unitPrice, discountBp: 0, unitCost: 0 });
    const doc = docSchema("invoice").safeParse({
      divisionId: ucId, clientId: l.clientId, projectId: l.projectId, docDate: today, currency: "QAR", type: "rent", dueDate: period.start, vatBp: 0,
      lines: [
        line(`Rent ${l.unitCode}\n${formatDocDate(period.start)} to ${formatDocDate(period.end)}`, period.full ? "MONTH" : "DAYS", period.amount),
        ...charges.map((x) => {
          const label = CHARGE_TYPE_LABEL[x.type as keyof typeof CHARGE_TYPE_LABEL] ?? x.type;
          return line(x.description ? `${label} - ${x.description}` : label, "LS", x.amount);
        }),
      ],
    });
    if (!doc.success) { skip(firstIssue(doc.error)); continue; }
    let id: number;
    try {
      id = await createDoc(db, "invoice", doc.data as DocInput, user, { uc_lease_id: l.id, period_start: period.start, period_end: period.end });
    } catch (e) {
      // Pressed twice, or two users at once: the unique index on (contract, period) lets only one through.
      if (e instanceof DocError) skip(e.message);
      else if (/UNIQUE/i.test(String(e))) skip(already);
      else throw e;
      continue;
    }
    // shortcut: two invoices issued at the same second with the same charge both bill it; only the first is linked. Fine for one office.
    await db.batch([
      db.prepare("UPDATE uc_charges SET invoice_id = ?1, updated_at = ?2 WHERE invoice_id IS NULL AND id IN (SELECT value FROM json_each(?3))").bind(id, Date.now(), JSON.stringify(charges.map((x) => x.id))),
      auditStatement(db, { userId: user.id, divisionId: ucId, entityType: "uc_lease", entityId: l.id, action: "update", summary: `Rent invoice ${formatDocDate(period.start)} to ${formatDocDate(period.end)}${charges.length ? ` + ${charges.length} charge(s)` : ""}` }),
    ]);
    try {
      await runAction(db, "invoice", id, canApprove(user, ucId) ? "approve_now" : "submit", user);
    } catch (e) {
      if (!(e instanceof DocError)) throw e;
      skip(`Invoice saved as a draft: ${e.message}`); // the draft holds the period, so it is not issued twice
      continue;
    }
    const n = await db.prepare("SELECT number FROM invoices WHERE id = ?1").bind(id).first<{ number: string | null }>();
    issued.push({ leaseId: l.id, invoiceId: id, number: n?.number ?? null });
  }
  return c.json({ issued, skipped });
});
