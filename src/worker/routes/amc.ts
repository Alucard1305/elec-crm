import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { pagedList, pageQuery, Where } from "../lib/http";
import { auditStatement, canEditModule, canViewModule, columnsFor, firstIssue, notPrivate, schemaFor } from "../lib/entity";
import { DocError, createDoc, docSchema, type DocInput } from "../lib/documents";
import { AMC_FIELDS, addMonths, amcSchedule, periodLabel, type AmcFrequency } from "../../shared/purchasing";
import { formatDocDate, todayInQatar } from "../../shared/format";

/** AMC contracts: visit schedule, visits done, invoicing per visit or per period, renewals (SPEC §6, §7). */
export const amc = new Hono<AppEnv>();

const contractSchema = schemaFor(AMC_FIELDS);
type ContractInput = Record<string, string | number | boolean | null> & { projectId: number; startDate: string; endDate: string; visitFrequency: AmcFrequency; visitsPerPeriod: string | number };

interface ContractRow {
  id: number;
  division_id: number;
  project_id: number;
  start_date: string;
  end_date: string;
  visit_frequency: AmcFrequency;
  visits_per_period: number;
  billing_basis: string;
  value_per_unit: number;
  currency: string;
  scope: string | null;
  renewal_reminder_days: number;
  status: string;
}

/** "expired" is worked out from the end date, so lists are right every day. */
const AMC_SORT: Record<string, string> = { project: "pr.code", clientName: "cl.name", term: "a.start_date", visitFrequency: "a.visit_frequency", nextVisit: "nextVisit", done: "visitsDone", valuePerUnit: "a.value_per_unit", status: "status" };
const STATUS_SQL = (today: string) => `CASE WHEN a.status = 'active' AND a.end_date < '${today}' THEN 'expired' ELSE a.status END`;

/**
 * Visits for the schedule that are not already there: done, skipped and invoiced visits are kept, and in each
 * period only the missing number of visits is added.
 */
function scheduleStatements(db: D1Database, contractId: number, c: { start: string; end: string; frequency: AmcFrequency; perPeriod: number }, kept: { period_no: number }[], userId: number) {
  const keptPerPeriod = new Map<number, number>();
  for (const k of kept) keptPerPeriod.set(k.period_no, (keptPerPeriod.get(k.period_no) ?? 0) + 1);
  const seen = new Map<number, number>();
  const add = amcSchedule(c.start, c.end, c.frequency, c.perPeriod).filter((v) => {
    const i = (seen.get(v.periodNo) ?? 0) + 1;
    seen.set(v.periodNo, i);
    return i > (keptPerPeriod.get(v.periodNo) ?? 0);
  });
  return [
    db.prepare("DELETE FROM amc_visits WHERE contract_id = ?1 AND status = 'scheduled' AND invoice_id IS NULL").bind(contractId),
    db
      .prepare(
        `INSERT INTO amc_visits (contract_id, scheduled_date, period_no, status, created_by, updated_by)
         SELECT ?1, json_extract(j.value, '$.date'), json_extract(j.value, '$.periodNo'), 'scheduled', ?3, ?3 FROM json_each(?2) j`,
      )
      .bind(contractId, JSON.stringify(add), userId),
  ];
}

async function checkProject(db: D1Database, projectId: number) {
  const p = await db.prepare("SELECT id, division_id FROM projects WHERE id = ?1").bind(projectId).first<{ id: number; division_id: number }>();
  if (!p) throw new DocError(400, "Choose the project.");
  return p;
}

function checkDates(v: ContractInput) {
  if (v.endDate < v.startDate) throw new DocError(400, "The end date is before the start date.");
  if (amcSchedule(v.startDate, v.endDate, v.visitFrequency, Number(v.visitsPerPeriod)).length > 400) throw new DocError(400, "That makes more than 400 visits. Check the dates and frequency.");
}

amc.get("/amc", async (c) => {
  const q = pageQuery
    .extend({ view: z.string().optional(), divisionId: z.coerce.number().int().optional(), projectId: z.coerce.number().int().optional(), q: z.string().trim().max(100).optional(), sort: z.string().optional(), dir: z.enum(["asc", "desc"]).optional() })
    .safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const today = todayInQatar();
  const user = c.get("user");
  const w = new Where();
  if (p.divisionId) w.add((n) => `a.division_id = ${n(p.divisionId)}`);
  if (p.projectId) w.add((n) => `a.project_id = ${n(p.projectId)}`);
  if (!user.isSuperAdmin) {
    const hidden = Object.entries(user.permissions.amc ?? {}).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`a.division_id NOT IN (${hidden.join(",")})`);
  }
  if (p.q) w.add((n) => `(pr.code LIKE ${n(`${p.q}%`)} OR pr.description LIKE ${n(`%${p.q}%`)} OR cl.name LIKE ${n(`%${p.q}%`)})`);
  w.raw(notPrivate(c.get("user"), "cl"));
  if (p.view === "renewal") w.raw(`a.status = 'active' AND date(a.end_date, '-' || a.renewal_reminder_days || ' days') <= '${today}'`);
  else if (p.view === "active") w.raw(`a.status = 'active' AND a.end_date >= '${today}'`);
  else if (p.view !== "all") w.raw("a.status <> 'cancelled'");
  return c.json(
    await pagedList(c.env.DB, {
      select: `a.id, a.start_date AS startDate, a.end_date AS endDate, a.visit_frequency AS visitFrequency, a.visits_per_period AS visitsPerPeriod, a.billing_basis AS billingBasis,
               a.value_per_unit AS valuePerUnit, a.currency, ${STATUS_SQL(today)} AS status, a.project_id AS projectId, pr.code AS projectCode, pr.description AS projectName,
               cl.id AS clientId, cl.name AS clientName, d.name AS divisionName,
               (SELECT MIN(v.scheduled_date) FROM amc_visits v WHERE v.contract_id = a.id AND v.status = 'scheduled') AS nextVisit,
               (SELECT COUNT(*) FROM amc_visits v WHERE v.contract_id = a.id AND v.status = 'done') AS visitsDone,
               (SELECT COUNT(*) FROM amc_visits v WHERE v.contract_id = a.id AND v.status <> 'skipped') AS visitsTotal`,
      from: `FROM amc_contracts a JOIN projects pr ON pr.id = a.project_id JOIN clients cl ON cl.id = pr.client_id JOIN divisions d ON d.id = a.division_id ${w.sql}`,
      params: w.params,
      orderBy: `${(p.sort && AMC_SORT[p.sort]) || "a.end_date"} ${p.dir === "desc" ? "DESC" : "ASC"}, a.id`,
      page: p.page,
      pageSize: p.pageSize,
    }),
  );
});

/** Dad #1126: a Jan-Dec calendar of the AMC visits planned in a year, one row per contract (not cancelled ones). */
amc.get("/amc/calendar", async (c) => {
  const year = Number(c.req.query("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return c.json({ error: "Invalid year" }, 400);
  const divisionId = Number(c.req.query("divisionId")) || null;
  const user = c.get("user");
  const w = new Where();
  w.raw("a.status <> 'cancelled'");
  w.add((n) => `v.scheduled_date BETWEEN ${n(`${year}-01-01`)} AND ${n(`${year}-12-31`)}`);
  if (divisionId) w.add((n) => `a.division_id = ${n(divisionId)}`);
  if (!user.isSuperAdmin) {
    const hidden = Object.entries(user.permissions.amc ?? {}).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`a.division_id NOT IN (${hidden.join(",")})`);
  }
  w.raw(notPrivate(user, "cl"));
  const res = await c.env.DB.prepare(
    `SELECT a.id AS contractId, pr.code AS projectCode, pr.description AS projectName, cl.name AS clientName,
            v.id, v.scheduled_date AS scheduledDate, v.status
     FROM amc_visits v JOIN amc_contracts a ON a.id = v.contract_id JOIN projects pr ON pr.id = a.project_id JOIN clients cl ON cl.id = pr.client_id
     ${w.sql} ORDER BY cl.code, pr.seq, a.id, v.scheduled_date`,
  )
    .bind(...w.params)
    .all<{ contractId: number; projectCode: string; projectName: string; clientName: string; id: number; scheduledDate: string; status: string }>();
  const rows = new Map<number, { contractId: number; projectCode: string; projectName: string; clientName: string; visits: { id: number; date: string; status: string }[] }>();
  for (const r of res.results ?? []) {
    const row = rows.get(r.contractId) ?? { contractId: r.contractId, projectCode: r.projectCode, projectName: r.projectName, clientName: r.clientName, visits: [] };
    row.visits.push({ id: r.id, date: r.scheduledDate, status: r.status });
    rows.set(r.contractId, row);
  }
  return c.json({ rows: [...rows.values()] });
});

/** Home dashboard: contracts to renew and visits that are late. */
amc.get("/amc/reminders", async (c) => {
  const divisionId = Number(c.req.query("divisionId")) || null;
  const today = todayInQatar();
  const [renewals, late] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT a.id, a.end_date AS endDate, pr.code AS projectCode, pr.description AS projectName, cl.name AS clientName,
              CAST(julianday(a.end_date) - julianday(?2) AS INTEGER) AS daysLeft
       FROM amc_contracts a JOIN projects pr ON pr.id = a.project_id JOIN clients cl ON cl.id = pr.client_id
       WHERE a.status = 'active' AND date(a.end_date, '-' || a.renewal_reminder_days || ' days') <= ?2 AND (?1 IS NULL OR a.division_id = ?1) AND ${notPrivate(c.get("user"), "cl")}
       ORDER BY a.end_date LIMIT 20`,
    ).bind(divisionId, today),
    c.env.DB.prepare(
      `SELECT a.id AS contractId, MIN(v.scheduled_date) AS scheduledDate, COUNT(*) AS lateCount, pr.code AS projectCode, pr.description AS projectName, cl.name AS clientName
       FROM amc_visits v JOIN amc_contracts a ON a.id = v.contract_id JOIN projects pr ON pr.id = a.project_id JOIN clients cl ON cl.id = pr.client_id
       WHERE v.status = 'scheduled' AND v.scheduled_date < ?2 AND a.status = 'active' AND (?1 IS NULL OR a.division_id = ?1) AND ${notPrivate(c.get("user"), "cl")}
       GROUP BY a.id ORDER BY MIN(v.scheduled_date) LIMIT 20`,
    ).bind(divisionId, today),
  ]);
  return c.json({ renewals: renewals?.results ?? [], lateVisits: late?.results ?? [] });
});

amc.get("/amc/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const user = c.get("user");
  const today = todayInQatar();
  const [a, visits, invoices, activity] = await db.batch([
    db
      .prepare(
        `SELECT a.*, ${STATUS_SQL(today)} AS status, cl.super_admin_only AS is_private, pr.code AS project_code, pr.description AS project_name, cl.id AS client_id, cl.code AS client_code, cl.name AS client_name, d.name AS division_name
         FROM amc_contracts a JOIN projects pr ON pr.id = a.project_id JOIN clients cl ON cl.id = pr.client_id JOIN divisions d ON d.id = a.division_id WHERE a.id = ?1`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT v.id, v.scheduled_date AS scheduledDate, v.done_date AS doneDate, v.technician, v.report_notes AS reportNotes, v.status, v.period_no AS periodNo,
                v.invoice_id AS invoiceId, i.number AS invoiceNumber, i.status AS invoiceStatus
         FROM amc_visits v LEFT JOIN invoices i ON i.id = v.invoice_id WHERE v.contract_id = ?1 ORDER BY v.scheduled_date, v.id`,
      )
      .bind(id),
    db.prepare("SELECT id, number, revision, status, doc_date AS docDate, total, currency FROM invoices WHERE amc_contract_id = ?1 AND is_latest_revision = 1 ORDER BY doc_date, id").bind(id),
    db.prepare("SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'amc' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30").bind(id),
  ]);
  const row = a?.results?.[0] as ContractRow | undefined;
  if (!row || !canViewModule(user, "amc", row.division_id) || ((row as { is_private?: number }).is_private && !user.isSuperAdmin)) return c.json({ error: "AMC contract not found." }, 404);
  const periods = [...new Set(((visits?.results ?? []) as { periodNo: number }[]).map((v) => v.periodNo))].map((n) => ({ periodNo: n, label: periodLabel(row.start_date, row.visit_frequency, n) }));
  return c.json({ contract: row, visits: visits?.results ?? [], invoices: invoices?.results ?? [], periods, activity: activity?.results ?? [], canEdit: canEditModule(user, "amc", row.division_id) });
});

amc.post("/amc", async (c) => {
  const b = contractSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data as ContractInput;
  const user = c.get("user");
  const db = c.env.DB;
  checkDates(v);
  const p = await checkProject(db, v.projectId);
  if (!canEditModule(user, "amc", p.division_id)) return c.json({ error: "You cannot add AMC contracts in this division." }, 403);
  const { cols, values } = columnsFor(AMC_FIELDS, v);
  const row = await db
    .prepare(`INSERT INTO amc_contracts (${cols.join(", ")}, division_id, created_by, updated_by) VALUES (${cols.map((_, i) => `?${i + 1}`).join(", ")}, ?${cols.length + 1}, ?${cols.length + 2}, ?${cols.length + 2}) RETURNING id`)
    .bind(...values, p.division_id, user.id)
    .first<{ id: number }>();
  const id = row!.id;
  await db.batch([
    ...scheduleStatements(db, id, { start: v.startDate, end: v.endDate, frequency: v.visitFrequency, perPeriod: Number(v.visitsPerPeriod) }, [], user.id),
    db.prepare("UPDATE projects SET type = 'amc', updated_at = ?2 WHERE id = ?1 AND type <> 'amc'").bind(v.projectId, Date.now()),
    auditStatement(db, { userId: user.id, divisionId: p.division_id, entityType: "amc", entityId: id, action: "create", summary: `AMC contract ${v.startDate} to ${v.endDate}` }),
  ]);
  return c.json({ id }, 201);
});

amc.put("/amc/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const b = contractSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data as ContractInput;
  const user = c.get("user");
  const db = c.env.DB;
  const old = await db.prepare("SELECT division_id FROM amc_contracts WHERE id = ?1").bind(id).first<{ division_id: number }>();
  if (!old) return c.json({ error: "AMC contract not found." }, 404);
  checkDates(v);
  const p = await checkProject(db, v.projectId);
  if (!canEditModule(user, "amc", old.division_id) || !canEditModule(user, "amc", p.division_id)) return c.json({ error: "You cannot change this contract." }, 403);
  const { results: kept } = await db.prepare("SELECT period_no FROM amc_visits WHERE contract_id = ?1 AND (status <> 'scheduled' OR invoice_id IS NOT NULL)").bind(id).all<{ period_no: number }>();
  const { cols, values } = columnsFor(AMC_FIELDS, v);
  const n = cols.length;
  await db.batch([
    db.prepare(`UPDATE amc_contracts SET ${cols.map((col, i) => `${col} = ?${i + 1}`).join(", ")}, division_id = ?${n + 1}, updated_at = ?${n + 2}, updated_by = ?${n + 3} WHERE id = ?${n + 4}`).bind(...values, p.division_id, Date.now(), user.id, id),
    ...scheduleStatements(db, id, { start: v.startDate, end: v.endDate, frequency: v.visitFrequency, perPeriod: Number(v.visitsPerPeriod) }, kept, user.id),
    auditStatement(db, { userId: user.id, divisionId: p.division_id, entityType: "amc", entityId: id, action: "update", summary: "Edited the contract (open visits rescheduled)" }),
  ]);
  return c.json({ ok: true });
});

/** Dad #1215: delete a contract typed by mistake. Super Admin only, and only when nothing was done or billed on it. */
amc.delete("/amc/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can delete AMC contracts." }, 403);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const a = await db
    .prepare(
      `SELECT a.division_id, pr.code, pr.description,
              (SELECT COUNT(*) FROM amc_visits v WHERE v.contract_id = a.id AND (v.status = 'done' OR v.invoice_id IS NOT NULL)) AS done,
              (SELECT COUNT(*) FROM invoices i WHERE i.amc_contract_id = a.id) AS invoices,
              (SELECT COUNT(*) FROM attachments f WHERE f.entity_type = 'amc' AND f.entity_id = a.id) AS files
       FROM amc_contracts a JOIN projects pr ON pr.id = a.project_id WHERE a.id = ?1`,
    )
    .bind(id)
    .first<{ division_id: number; code: string; description: string; done: number; invoices: number; files: number }>();
  if (!a) return c.json({ error: "AMC contract not found." }, 404);
  const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
  const linked = [a.done && `${count(a.done, "visit")} done or invoiced`, a.invoices && count(a.invoices, "invoice"), a.files && count(a.files, "file")].filter(Boolean);
  if (linked.length) return c.json({ error: `This contract cannot be deleted: it has ${linked.join(", ")}.` }, 409);
  await db.batch([
    db.prepare("DELETE FROM amc_visits WHERE contract_id = ?1").bind(id),
    db.prepare("DELETE FROM amc_contracts WHERE id = ?1").bind(id),
    auditStatement(db, { userId: user.id, divisionId: a.division_id, entityType: "amc", entityId: id, action: "delete", summary: `Deleted AMC contract of ${a.code} · ${a.description}` }),
  ]);
  return c.json({ ok: true });
});

const visitSchema = z.object({
  action: z.enum(["done", "skip", "reopen"]),
  doneDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  technician: z.string().trim().max(120).nullable().optional(),
  reportNotes: z.string().trim().max(4000).nullable().optional(),
});

amc.post("/amc/:id{[0-9]+}/visits/:vid{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const vid = Number(c.req.param("vid"));
  const b = visitSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const user = c.get("user");
  const db = c.env.DB;
  const row = await db
    .prepare("SELECT v.id, v.status, v.scheduled_date, v.invoice_id, a.division_id FROM amc_visits v JOIN amc_contracts a ON a.id = v.contract_id WHERE v.id = ?1 AND v.contract_id = ?2")
    .bind(vid, id)
    .first<{ id: number; status: string; scheduled_date: string; invoice_id: number | null; division_id: number }>();
  if (!row) return c.json({ error: "Visit not found." }, 404);
  if (!canEditModule(user, "amc", row.division_id)) return c.json({ error: "You cannot change this contract." }, 403);
  if (v.action === "done" && !v.doneDate) return c.json({ error: "Enter the date of the visit." }, 400);
  if (v.action === "skip" && row.invoice_id) return c.json({ error: "This visit is invoiced, so it cannot be skipped." }, 409);
  const status = v.action === "done" ? "done" : v.action === "skip" ? "skipped" : "scheduled";
  await db.batch([
    db
      .prepare("UPDATE amc_visits SET status = ?1, done_date = ?2, technician = COALESCE(?3, technician), report_notes = COALESCE(?4, report_notes), updated_at = ?5, updated_by = ?6 WHERE id = ?7")
      .bind(status, v.action === "done" ? v.doneDate : null, v.technician ?? null, v.reportNotes ?? null, Date.now(), user.id, vid),
    auditStatement(db, { userId: user.id, divisionId: row.division_id, entityType: "amc", entityId: id, action: "update", summary: `Visit of ${formatDocDate(row.scheduled_date)}: ${status}${v.technician ? ` (${v.technician})` : ""}` }),
  ]);
  return c.json({ ok: true });
});

/**
 * Draft AMC invoice for chosen visits (per-visit contracts) or periods (per-period contracts). The visits are
 * marked as invoiced; cancelling the invoice frees them again.
 */
amc.post("/amc/:id{[0-9]+}/invoice", async (c) => {
  const id = Number(c.req.param("id"));
  const b = z.object({ visitIds: z.array(z.number().int().positive()).max(400).default([]), periods: z.array(z.number().int().positive()).max(400).default([]) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const user = c.get("user");
  const db = c.env.DB;
  const [ct, visits, vat] = await db.batch([
    db
      .prepare(
        `SELECT a.*, pr.client_id, pr.contact_id, pr.code AS project_code, pr.description AS project_name, cl.payment_terms
         FROM amc_contracts a JOIN projects pr ON pr.id = a.project_id JOIN clients cl ON cl.id = pr.client_id WHERE a.id = ?1`,
      )
      .bind(id),
    db.prepare("SELECT id, scheduled_date, done_date, status, period_no, invoice_id FROM amc_visits WHERE contract_id = ?1 ORDER BY scheduled_date, id").bind(id),
    db.prepare("SELECT value FROM settings WHERE key = 'vat_default_bp'"),
  ]);
  const a = ct?.results?.[0] as (ContractRow & { client_id: number; contact_id: number | null; project_code: string; project_name: string; payment_terms: string | null }) | undefined;
  if (!a) return c.json({ error: "AMC contract not found." }, 404);
  const all = (visits?.results ?? []) as { id: number; scheduled_date: string; done_date: string | null; status: string; period_no: number; invoice_id: number | null }[];
  const perVisit = a.billing_basis === "per_visit";
  const chosen = perVisit ? all.filter((v) => b.data.visitIds.includes(v.id)) : all.filter((v) => b.data.periods.includes(v.period_no) && v.status !== "skipped");
  if (!chosen.length) return c.json({ error: perVisit ? "Choose the visits to invoice." : "Choose the periods to invoice." }, 400);
  if (chosen.some((v) => v.invoice_id)) return c.json({ error: "Some of these are already invoiced." }, 409);
  if (perVisit && chosen.some((v) => v.status !== "done")) return c.json({ error: "Only visits that are done can be invoiced per visit." }, 409);
  const lines = perVisit
    ? chosen.map((v) => ({ productId: null, code: null, description: `AMC visit of ${formatDocDate(v.done_date ?? v.scheduled_date)} - ${a.project_name}`, unit: "VISIT", qtyMilli: 1000, unitPrice: a.value_per_unit, discountBp: 0, unitCost: 0 }))
    : [...new Set(chosen.map((v) => v.period_no))].map((n) => ({
        productId: null,
        code: null,
        description: `AMC ${a.project_name}\nPeriod ${periodLabel(a.start_date, a.visit_frequency, n)}`,
        unit: "LS",
        qtyMilli: 1000,
        unitPrice: a.value_per_unit,
        discountBp: 0,
        unitCost: 0,
      }));
  const today = todayInQatar();
  const parsed = docSchema("invoice").safeParse({
    divisionId: a.division_id,
    clientId: a.client_id,
    projectId: a.project_id,
    contactId: a.contact_id,
    docDate: today,
    currency: a.currency,
    type: "amc",
    dueDate: today,
    paymentTerms: a.payment_terms,
    vatBp: Number((vat?.results?.[0] as { value: string } | undefined)?.value ?? 0) || 0,
    lines,
  });
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const invoiceId = await createDoc(db, "invoice", parsed.data as DocInput, user, { amc_contract_id: id });
  // shortcut: two people invoicing the same visits at the same second both get a draft; the second one marks nothing. Fine for a few users.
  await db.batch([
    db.prepare(`UPDATE amc_visits SET invoice_id = ?1, is_invoiced = 1, updated_at = ?2 WHERE invoice_id IS NULL AND id IN (SELECT value FROM json_each(?3))`).bind(invoiceId, Date.now(), JSON.stringify(chosen.map((v) => v.id))),
    auditStatement(db, { userId: user.id, divisionId: a.division_id, entityType: "amc", entityId: id, action: "update", summary: `Invoice draft for ${lines.length} ${perVisit ? "visit(s)" : "period(s)"}` }),
  ]);
  return c.json({ id: invoiceId }, 201);
});

/** Next term: same length, starting the day after the end; the old contract is marked renewed. */
amc.post("/amc/:id{[0-9]+}/renew", async (c) => {
  const id = Number(c.req.param("id"));
  const user = c.get("user");
  const db = c.env.DB;
  const a = await db.prepare("SELECT * FROM amc_contracts WHERE id = ?1").bind(id).first<ContractRow>();
  if (!a) return c.json({ error: "AMC contract not found." }, 404);
  if (!canEditModule(user, "amc", a.division_id)) return c.json({ error: "You cannot change this contract." }, 403);
  if (a.status !== "active") return c.json({ error: "Only active contracts can be renewed." }, 409);
  const [sy, sm] = a.start_date.split("-").map(Number) as [number, number];
  const endNext = new Date(Date.parse(a.end_date) + 86_400_000).toISOString().slice(0, 10);
  const [ey, em] = endNext.split("-").map(Number) as [number, number];
  const months = Math.max(1, (ey - sy) * 12 + (em - sm));
  const start = endNext;
  const end = new Date(Date.parse(addMonths(start, months)) - 86_400_000).toISOString().slice(0, 10);
  const row = await db
    .prepare(
      `INSERT INTO amc_contracts (division_id, project_id, start_date, end_date, visit_frequency, visits_per_period, emergency_visits, billing_basis, value_per_unit, currency, scope, renewal_reminder_days, status, created_by, updated_by)
       SELECT division_id, project_id, ?2, ?3, visit_frequency, visits_per_period, emergency_visits, billing_basis, value_per_unit, currency, scope, renewal_reminder_days, 'active', ?4, ?4 FROM amc_contracts WHERE id = ?1 RETURNING id`,
    )
    .bind(id, start, end, user.id)
    .first<{ id: number }>();
  const newId = row!.id;
  await db.batch([
    db.prepare("UPDATE amc_contracts SET status = 'renewed', updated_at = ?2, updated_by = ?3 WHERE id = ?1").bind(id, Date.now(), user.id),
    ...scheduleStatements(db, newId, { start, end, frequency: a.visit_frequency, perPeriod: a.visits_per_period }, [], user.id),
    auditStatement(db, { userId: user.id, divisionId: a.division_id, entityType: "amc", entityId: id, action: "update", summary: `Renewed: new contract ${start} to ${end}` }),
    auditStatement(db, { userId: user.id, divisionId: a.division_id, entityType: "amc", entityId: newId, action: "create", summary: `Renewal of the contract ending ${a.end_date}` }),
  ]);
  return c.json({ id: newId }, 201);
});

amc.post("/amc/:id{[0-9]+}/cancel", async (c) => {
  const id = Number(c.req.param("id"));
  const user = c.get("user");
  const db = c.env.DB;
  const a = await db.prepare("SELECT division_id, status FROM amc_contracts WHERE id = ?1").bind(id).first<{ division_id: number; status: string }>();
  if (!a) return c.json({ error: "AMC contract not found." }, 404);
  if (!canEditModule(user, "amc", a.division_id)) return c.json({ error: "You cannot change this contract." }, 403);
  await db.batch([
    db.prepare("UPDATE amc_contracts SET status = 'cancelled', updated_at = ?2, updated_by = ?3 WHERE id = ?1").bind(id, Date.now(), user.id),
    db.prepare("DELETE FROM amc_visits WHERE contract_id = ?1 AND status = 'scheduled' AND invoice_id IS NULL").bind(id),
    auditStatement(db, { userId: user.id, divisionId: a.division_id, entityType: "amc", entityId: id, action: "cancel", summary: "Contract cancelled (open visits removed)" }),
  ]);
  return c.json({ ok: true });
});
