import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { firstIssue, canViewModule } from "../lib/entity";
import {
  DocError,
  canApprove,
  canEditDoc,
  createDoc,
  docSchema,
  getDoc,
  linesSelect,
  reviseDoc,
  runAction,
  updateDoc,
  type DocInput,
  type DocRow,
  type WorkflowAction,
} from "../lib/documents";
import { APPROVED_STATUSES, ESTIMATE_DONE_STATUSES, SALES_DOCS, docLabel, isSalesDocType, type SalesDocType } from "../../shared/documents";
import { todayInQatar } from "../../shared/format";

/** Estimates, Client POs, Invoices and Delivery Notes: /api/docs/:type/… */
export const documents = new Hono<AppEnv>();

const typeOf = (t: string): SalesDocType => {
  if (!isSalesDocType(t)) throw new DocError(404, "Unknown document type");
  return t;
};

documents.onError((err, c) => {
  if (err instanceof DocError) return c.json({ error: err.message }, err.status);
  throw err;
});

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("desc"),
  status: z.string().optional(),
  view: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
  clientId: z.coerce.number().int().optional(),
  projectId: z.coerce.number().int().optional(),
});

const SORTABLE: Record<string, string> = {
  number: "d.number_year DESC, d.number_seq",
  docDate: "d.doc_date",
  clientName: "c.name",
  total: "d.total",
  status: "d.status",
  dueDate: "d.due_date",
  balance: "d.balance",
  updatedAt: "d.updated_at",
};

/** Overdue is computed from the due date, so lists are right every day without a nightly job. */
const PAY_STATUS_SQL = (today: string) =>
  `CASE WHEN d.status NOT IN ('approved') THEN NULL WHEN d.balance <= 0 THEN 'paid' WHEN d.due_date IS NOT NULL AND d.due_date < '${today}' THEN 'overdue' WHEN d.amount_paid > 0 THEN 'partially_paid' ELSE 'unpaid' END`;

function listSelect(type: SalesDocType, today: string): string {
  const base = `d.id, d.number, d.revision, d.status, d.doc_date AS docDate, d.currency, d.total, d.subject, d.updated_at AS updatedAt,
    d.client_id AS clientId, c.code AS clientCode, c.name AS clientName, d.project_id AS projectId, p.code AS projectCode, p.description AS projectName,
    d.division_id AS divisionId, dv.name AS divisionName`;
  switch (type) {
    case "estimate":
      return `${base}, d.valid_until AS validUntil, d.expected_cost AS expectedCost, CAST((julianday('${today}') - julianday(d.doc_date)) AS INTEGER) AS ageDays`;
    case "invoice":
      return `${base}, d.type, d.due_date AS dueDate, d.balance, d.amount_paid AS amountPaid, d.retention_amount AS retentionAmount, ${PAY_STATUS_SQL(today)} AS paymentStatus,
        CASE WHEN d.due_date IS NOT NULL AND d.due_date < '${today}' AND d.balance > 0 THEN CAST((julianday('${today}') - julianday(d.due_date)) AS INTEGER) ELSE 0 END AS daysOverdue`;
    case "client_po":
      return `${base}, d.client_po_number AS clientPoNumber, d.client_po_date AS clientPoDate`;
    default:
      return `${base}, d.delivered_at AS deliveredAt, d.received_by_name AS receivedByName`;
  }
}

documents.get("/:type", async (c) => {
  const type = typeOf(c.req.param("type"));
  const cfg = SALES_DOCS[type];
  const parsed = listQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "Invalid query" }, 400);
  const p = parsed.data;
  const user = c.get("user");
  const today = todayInQatar();
  const w = new Where().raw("d.is_latest_revision = 1");
  if (p.divisionId) w.add((n) => `d.division_id = ${n(p.divisionId)}`);
  if (p.clientId) w.add((n) => `d.client_id = ${n(p.clientId)}`);
  if (p.projectId) w.add((n) => `d.project_id = ${n(p.projectId)}`);
  if (p.status) w.add((n) => `d.status = ${n(p.status)}`);
  // Divisions this user may not see.
  if (!user.isSuperAdmin) {
    const hidden = Object.entries(user.permissions[cfg.module] ?? {}).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`d.division_id NOT IN (${hidden.join(",")})`);
  }
  if (p.q) {
    w.add((n) => {
      const pre = n(likePattern(p.q!, "prefix"));
      const any = n(likePattern(p.q!, "contains"));
      const extra = type === "client_po" ? ` OR d.client_po_number LIKE ${any} ESCAPE '\\'` : "";
      return `(d.number LIKE ${pre} ESCAPE '\\' OR c.code LIKE ${pre} ESCAPE '\\' OR c.name LIKE ${any} ESCAPE '\\' OR p.code LIKE ${pre} ESCAPE '\\' OR p.description LIKE ${any} ESCAPE '\\' OR d.subject LIKE ${any} ESCAPE '\\'${extra})`;
    });
  }
  switch (p.view) {
    case "open": // uncompleted estimates
      w.raw(`d.status NOT IN (${ESTIMATE_DONE_STATUSES.map((s) => `'${s}'`).join(",")})`);
      break;
    case "drafts":
      w.raw("d.status IN ('draft','rejected')");
      break;
    case "pending":
      w.raw("d.status = 'submitted'");
      break;
    case "approved":
      w.raw(`d.status IN (${APPROVED_STATUSES.map((s) => `'${s}'`).join(",")})`);
      break;
    case "unpaid":
      w.raw("d.status = 'approved' AND d.balance > 0");
      break;
    case "overdue":
      w.raw(`d.status = 'approved' AND d.balance > 0 AND d.due_date < '${today}'`);
      break;
    case "paid":
      w.raw("d.status = 'approved' AND d.balance <= 0");
      break;
    case "retention":
      w.raw("d.status = 'approved' AND d.retention_amount > d.retention_released");
      break;
    case "active":
      w.raw("d.status <> 'cancelled'");
      break;
  }
  const defaultOrder = type === "invoice" && (p.view === "unpaid" || p.view === "overdue") ? "d.due_date ASC" : "d.doc_date DESC, d.id DESC";
  const sort = p.sort && SORTABLE[p.sort];
  const order = sort ? `${sort} ${p.dir === "desc" ? "DESC" : "ASC"}, d.id DESC` : defaultOrder;
  const from = `FROM ${cfg.table} d JOIN clients c ON c.id = d.client_id LEFT JOIN projects p ON p.id = d.project_id JOIN divisions dv ON dv.id = d.division_id ${w.sql}`;
  const result = await pagedList<Record<string, unknown>>(c.env.DB, { select: listSelect(type, today), from, params: w.params, orderBy: order, page: p.page, pageSize: p.pageSize });
  // Sum of the filtered list (shown under the table).
  const sum = await c.env.DB.prepare(`SELECT COALESCE(SUM(d.total), 0) AS total${type === "invoice" ? ", COALESCE(SUM(CASE WHEN d.status = 'approved' THEN d.balance ELSE 0 END), 0) AS balance" : ""} ${from}`)
    .bind(...w.params)
    .first<{ total: number; balance?: number }>();
  return c.json({ ...result, sums: sum });
});

/** Values for a new document: from a project / client (defaults) or converted from another document. */
documents.get("/:type/prefill", async (c) => {
  const type = typeOf(c.req.param("type"));
  const q = c.req.query();
  const db = c.env.DB;
  const today = todayInQatar();
  const source = q.source && isSalesDocType(q.source) ? q.source : null;
  const sourceId = Number(q.sourceId) || 0;
  let projectId = Number(q.projectId) || null;
  let clientId = Number(q.clientId) || null;
  const out: Record<string, unknown> = { docDate: today, lines: [], links: {} };
  let src: DocRow | null = null;
  const copy = q.copyOf ? await getDoc(db, type, Number(q.copyOf)) : null;
  if (copy) {
    projectId = copy.project_id;
    clientId = copy.client_id;
  }
  if (source) {
    src = await getDoc(db, source, sourceId);
    if (!src) return c.json({ error: "Source document not found" }, 404);
    if (!APPROVED_STATUSES.includes(src.status)) return c.json({ error: `The ${SALES_DOCS[source].label.toLowerCase()} must be approved first.` }, 409);
    projectId = src.project_id;
    clientId = src.client_id;
    Object.assign(out, {
      divisionId: src.division_id,
      contactId: src.contact_id,
      currency: src.currency,
      subject: src.subject,
      paymentTerms: src.payment_terms,
    });
  }
  const [proj, client, vat, primary] = await db.batch([
    db.prepare("SELECT id, client_id, division_id, contact_id, code, description FROM projects WHERE id = ?1").bind(projectId ?? 0),
    db.prepare("SELECT c.id, c.code, c.name, c.currency, c.payment_terms, c.address, c.city FROM clients c WHERE c.id = COALESCE(?1, (SELECT client_id FROM projects WHERE id = ?2))").bind(clientId, projectId ?? 0),
    db.prepare("SELECT value FROM settings WHERE key = 'vat_default_bp'"),
    db.prepare("SELECT id FROM contacts WHERE client_id = COALESCE(?1, (SELECT client_id FROM projects WHERE id = ?2)) AND status = 'active' ORDER BY is_primary DESC, id LIMIT 1").bind(clientId, projectId ?? 0),
  ]);
  const pr = proj?.results?.[0] as { id: number; client_id: number; division_id: number; contact_id: number | null; code: string; description: string } | undefined;
  const cl = client?.results?.[0] as { id: number; code: string; name: string; currency: string; payment_terms: string | null; address: string | null; city: string | null } | undefined;
  if (cl) {
    out.clientId = cl.id;
    out.clientLabel = `${cl.code} · ${cl.name}`;
    out.currency ??= cl.currency;
    out.paymentTerms ??= cl.payment_terms;
    if (type === "delivery_note") out.deliveryAddress = [cl.address, cl.city].filter(Boolean).join(", ") || null;
  }
  if (pr) {
    out.projectId = pr.id;
    out.divisionId ??= pr.division_id;
    out.contactId ??= pr.contact_id;
  }
  out.contactId ??= (primary?.results?.[0] as { id: number } | undefined)?.id ?? null;
  if (!out.paymentTerms && out.divisionId) {
    const d = await db.prepare("SELECT default_payment_terms AS t FROM divisions WHERE id = ?1").bind(out.divisionId).first<{ t: string | null }>();
    out.paymentTerms = d?.t ?? null;
  }
  out.vatBp = Number((vat?.results?.[0] as { value: string } | undefined)?.value ?? 0) || 0;
  if (type === "estimate") {
    const v = new Date(`${today}T00:00:00Z`);
    v.setUTCDate(v.getUTCDate() + 30);
    out.validUntil = v.toISOString().slice(0, 10);
  }
  if (type === "invoice") out.dueDate = dueFromTerms(today, out.paymentTerms as string | null);
  if (src && source) Object.assign(out, await convertLines(db, source, src, type, q.invoiceType ?? "final", Number(q.percentBp) || 0));
  if (copy) {
    const cfg = SALES_DOCS[type];
    Object.assign(out, {
      divisionId: copy.division_id,
      contactId: copy.contact_id,
      currency: copy.currency,
      subject: copy.subject,
      paymentTerms: copy.payment_terms,
      notes: copy.notes,
      deliveryTerms: copy.delivery_terms,
      type: copy.type,
      discountAmount: copy.discount_amount,
      vatBp: copy.vat_bp,
      retentionBp: copy.retention_bp,
      total: type === "client_po" ? copy.total : undefined,
      lines: cfg.linesTable ? await sourceLines(db, type, copy.id) : [],
      sourceLabel: `a copy of ${cfg.label.toLowerCase()} ${docLabel(copy)}`,
    });
  }
  return c.json(out);
});

/** "30 DAYS" → today + 30. Anything else (CASH, …) → today. */
function dueFromTerms(today: string, terms: string | null): string {
  const m = /(\d{1,3})\s*(days?|gg|giorni)/i.exec(terms ?? "");
  const d = new Date(`${today}T00:00:00Z`);
  if (m) d.setUTCDate(d.getUTCDate() + Number(m[1]));
  return d.toISOString().slice(0, 10);
}

type Line = { productId: number | null; code: string | null; description: string; unit: string; qtyMilli: number; unitPrice: number; discountBp: number; unitCost: number };

async function sourceLines(db: D1Database, type: SalesDocType, id: number): Promise<Line[]> {
  const sql = linesSelect(type);
  if (!sql) return [];
  const { results } = await db.prepare(sql).bind(id).all<Line>();
  return results.map((l) => ({ productId: l.productId, code: l.code, description: l.description, unit: l.unit, qtyMilli: l.qtyMilli, unitPrice: l.unitPrice, discountBp: l.discountBp, unitCost: l.unitCost }));
}

/** The latest approved revision of the estimate linked to a client PO. */
async function estimateOfPo(db: D1Database, po: DocRow): Promise<DocRow | null> {
  if (!po.estimate_id) return null;
  return db
    .prepare(
      `SELECT * FROM estimates WHERE revision_group_id = (SELECT revision_group_id FROM estimates WHERE id = ?1)
       AND status IN ('approved','sent','accepted','lost') ORDER BY revision DESC LIMIT 1`,
    )
    .bind(po.estimate_id)
    .first<DocRow>();
}

async function convertLines(db: D1Database, from: SalesDocType, src: DocRow, to: SalesDocType, invoiceType: string, percentBp: number) {
  const label = from === "client_po" ? `your PO no. ${src.client_po_number}` : `our ${SALES_DOCS[from].label.toLowerCase()} ${docLabel(src)}`;
  const links: Record<string, number> = {};
  const extra: Record<string, unknown> = {};
  let lines: Line[] = [];
  let est: DocRow | null = null;
  if (from === "estimate") {
    est = src;
    links.estimateId = src.id;
  }
  if (from === "client_po") {
    links.clientPoId = src.id;
    est = await estimateOfPo(db, src);
    if (est) links.estimateId = est.id;
  }
  if (from === "invoice") links.invoiceId = src.id;

  if (to === "client_po") {
    if (from !== "estimate") throw new DocError(400, "A client PO is recorded from an estimate.");
    return { total: src.total, estimateId: src.id, links: {} };
  }

  if (to === "invoice") {
    if (from === "invoice" || from === "delivery_note") throw new DocError(400, "Create invoices from an estimate or a client PO.");
    extra.type = invoiceType;
    const base = est ? Number(est.subtotal) - Number(est.discount_amount) : Number(src.total);
    if (invoiceType === "advance" || invoiceType === "progress") {
      if (percentBp <= 0 || percentBp > 10000) throw new DocError(400, "Enter the percentage to invoice.");
      const pct = (percentBp / 100).toLocaleString("en-US", { maximumFractionDigits: 2 });
      const word = invoiceType === "advance" ? "Advance payment" : "Progress payment";
      lines = [{ productId: null, code: null, description: `${word} ${pct}% of ${label}${src.subject ? ` - ${src.subject}` : ""}`, unit: "LS", qtyMilli: 1000, unitPrice: Math.round((base * percentBp) / 10000), discountBp: 0, unitCost: 0 }];
    } else {
      if (est) {
        lines = await sourceLines(db, "estimate", est.id);
        if (Number(est.discount_amount) > 0) extra.discountAmount = est.discount_amount;
      } else {
        lines = [{ productId: null, code: null, description: `As per your PO no. ${src.client_po_number}`, unit: "LS", qtyMilli: 1000, unitPrice: Number(src.total), discountBp: 0, unitCost: 0 }];
      }
      // Final invoice: deduct the advance / progress invoices already issued for the same order.
      const prev = await db
        .prepare(
          `SELECT id, number, revision, subtotal - discount_amount AS net FROM invoices
           WHERE is_latest_revision = 1 AND status = 'approved' AND type IN ('advance','progress')
             AND ((?1 > 0 AND estimate_id IN (SELECT id FROM estimates WHERE revision_group_id = (SELECT revision_group_id FROM estimates WHERE id = ?1)))
               OR (?2 > 0 AND client_po_id = ?2))
           ORDER BY doc_date, id`,
        )
        .bind(est?.id ?? 0, links.clientPoId ?? 0)
        .all<{ id: number; number: string; revision: number; net: number }>();
      for (const p of prev.results) {
        lines.push({ productId: null, code: null, description: `Less invoice ${docLabel(p)}`, unit: "LS", qtyMilli: 1000, unitPrice: -p.net, discountBp: 0, unitCost: 0 });
      }
    }
  }

  if (to === "delivery_note") {
    if (from === "invoice") lines = await sourceLines(db, "invoice", src.id);
    else if (from === "client_po") lines = est ? await sourceLines(db, "estimate", est.id) : [];
    else if (from === "estimate") lines = await sourceLines(db, "estimate", src.id);
    lines = lines.filter((l) => l.qtyMilli > 0 && l.unitPrice >= 0).map((l) => ({ ...l, unitPrice: 0, discountBp: 0, unitCost: 0 }));
    if (from === "estimate") throw new DocError(400, "Delivery notes are made from a client PO or an invoice.");
  }
  return { ...extra, lines, links, sourceLabel: label };
}

const LINKS_ALLOWED: Record<SalesDocType, string[]> = {
  estimate: [],
  client_po: [],
  invoice: ["estimateId", "clientPoId"],
  delivery_note: ["clientPoId", "invoiceId"],
};
const LINK_COLS: Record<string, { col: string; type: SalesDocType }> = {
  estimateId: { col: "estimate_id", type: "estimate" },
  clientPoId: { col: "client_po_id", type: "client_po" },
  invoiceId: { col: "invoice_id", type: "invoice" },
};

async function checkLinks(db: D1Database, type: SalesDocType, raw: unknown, clientId: number) {
  const links: Record<string, number | null> = {};
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const key of LINKS_ALLOWED[type]) {
    const v = Number(obj[key]) || null;
    if (!v) continue;
    const meta = LINK_COLS[key]!;
    const src = await getDoc(db, meta.type, v);
    if (!src || src.client_id !== clientId) throw new DocError(400, `The linked ${SALES_DOCS[meta.type].label.toLowerCase()} belongs to another client.`);
    if (!APPROVED_STATUSES.includes(src.status)) throw new DocError(409, `The linked ${SALES_DOCS[meta.type].label.toLowerCase()} must be approved first.`);
    links[meta.col] = v;
  }
  return links;
}

documents.post("/:type", async (c) => {
  const type = typeOf(c.req.param("type"));
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  const parsed = docSchema(type).safeParse(body);
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as DocInput;
  if (type === "client_po" && data.estimateId) {
    const est = await getDoc(c.env.DB, "estimate", Number(data.estimateId));
    if (!est || est.client_id !== data.clientId) return c.json({ error: "The linked estimate belongs to another client." }, 400);
  }
  const links = await checkLinks(c.env.DB, type, body?.links, Number(data.clientId));
  const id = await createDoc(c.env.DB, type, data, c.get("user"), links);
  return c.json({ id }, 201);
});

documents.put("/:type/:id{[0-9]+}", async (c) => {
  const type = typeOf(c.req.param("type"));
  const parsed = docSchema(type).safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  await updateDoc(c.env.DB, type, Number(c.req.param("id")), parsed.data as DocInput, c.get("user"));
  return c.json({ ok: true });
});

const actionBody = z.object({
  action: z.enum(["submit", "approve", "approve_now", "reject", "recall", "cancel", "mark_sent", "accept", "lose", "reopen"]),
  comment: z.string().trim().max(1000).nullable().optional(),
});

documents.post("/:type/:id{[0-9]+}/action", async (c) => {
  const type = typeOf(c.req.param("type"));
  const parsed = actionBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const status = await runAction(c.env.DB, type, Number(c.req.param("id")), parsed.data.action as WorkflowAction, c.get("user"), parsed.data.comment);
  return c.json({ ok: true, status });
});

documents.post("/:type/:id{[0-9]+}/revise", async (c) => {
  const type = typeOf(c.req.param("type"));
  const id = await reviseDoc(c.env.DB, type, Number(c.req.param("id")), c.get("user"));
  return c.json({ id }, 201);
});

documents.get("/:type/:id{[0-9]+}", async (c) => {
  const type = typeOf(c.req.param("type"));
  const cfg = SALES_DOCS[type];
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const user = c.get("user");
  const doc = await db
    .prepare(
      `SELECT d.*, c.code AS client_code, c.name AS client_name, c.address AS client_address, c.city AS client_city, c.po_box AS client_po_box,
              c.country AS client_country, c.phone AS client_phone, c.email AS client_email, c.tax_number AS client_tax_number,
              ct.title AS contact_title, ct.name AS contact_name, ct.email AS contact_email, ct.phone AS contact_phone, ct.mobile AS contact_mobile,
              p.code AS project_code, p.description AS project_name, dv.name AS division_name,
              us.name AS submitted_by_name, ua.name AS approved_by_name, ur.name AS rejected_by_name, uc.name AS created_by_name
       FROM ${cfg.table} d JOIN clients c ON c.id = d.client_id LEFT JOIN contacts ct ON ct.id = d.contact_id
       LEFT JOIN projects p ON p.id = d.project_id JOIN divisions dv ON dv.id = d.division_id
       LEFT JOIN users us ON us.id = d.submitted_by LEFT JOIN users ua ON ua.id = d.approved_by
       LEFT JOIN users ur ON ur.id = d.rejected_by LEFT JOIN users uc ON uc.id = d.created_by
       WHERE d.id = ?1`,
    )
    .bind(id)
    .first<DocRow & Record<string, unknown>>();
  if (!doc) return c.json({ error: `${cfg.label} not found` }, 404);
  if (!canViewModule(user, cfg.module, doc.division_id)) return c.json({ error: "You do not have access to this division." }, 403);
  const group = doc.revision_group_id ?? doc.id;
  const stmts: D1PreparedStatement[] = [
    db.prepare(`SELECT id, revision, status, total, number, doc_date AS docDate, approved_at AS approvedAt, is_latest_revision AS isLatest FROM ${cfg.table} WHERE revision_group_id = ?1 ORDER BY revision DESC`).bind(group),
    db
      .prepare(
        `SELECT a.id, a.action, a.comment, a.created_at AS at, u.name AS userName, a.doc_id AS docId FROM approval_actions a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.doc_type = ?1 AND a.doc_id IN (SELECT id FROM ${cfg.table} WHERE revision_group_id = ?2) ORDER BY a.created_at DESC, a.id DESC LIMIT 50`,
      )
      .bind(type, group),
    db
      .prepare(
        `SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
         WHERE a.entity_type = ?1 AND a.entity_id IN (SELECT id FROM ${cfg.table} WHERE revision_group_id = ?2) ORDER BY a.at DESC LIMIT 40`,
      )
      .bind(type, group),
  ];
  if (cfg.linesTable) stmts.push(db.prepare(linesSelect(type)).bind(id));
  const related = relatedQueries(db, type, doc);
  const res = await db.batch([...stmts, ...related.map((r) => r.stmt)]);
  const out: Record<string, unknown> = {
    doc,
    revisions: res[0]?.results ?? [],
    approvals: res[1]?.results ?? [],
    activity: res[2]?.results ?? [],
    lines: cfg.linesTable ? (res[3]?.results ?? []) : [],
    related: Object.fromEntries(related.map((r, i) => [r.key, res[stmts.length + i]?.results ?? []])),
    canEdit: canEditDoc(user, type, doc.division_id),
    canApprove: canApprove(user, doc.division_id),
  };
  return c.json(out);
});

function relatedQueries(db: D1Database, type: SalesDocType, doc: DocRow): { key: string; stmt: D1PreparedStatement }[] {
  const inv = (where: string, v: number) =>
    db.prepare(`SELECT id, number, revision, status, type, doc_date AS docDate, total, balance, currency FROM invoices WHERE is_latest_revision = 1 AND status <> 'cancelled' AND ${where} ORDER BY doc_date, id`).bind(v);
  const dns = (where: string, v: number) =>
    db.prepare(`SELECT id, number, revision, status, doc_date AS docDate, delivered_at AS deliveredAt FROM delivery_notes WHERE is_latest_revision = 1 AND status <> 'cancelled' AND ${where} ORDER BY doc_date, id`).bind(v);
  const group = doc.revision_group_id ?? doc.id;
  switch (type) {
    case "estimate":
      return [
        {
          key: "clientPos",
          stmt: db
            .prepare(`SELECT id, number, revision, status, client_po_number AS clientPoNumber, doc_date AS docDate, total, currency FROM client_purchase_orders WHERE is_latest_revision = 1 AND status <> 'cancelled' AND estimate_id IN (SELECT id FROM estimates WHERE revision_group_id = ?1)`)
            .bind(group),
        },
        { key: "invoices", stmt: inv("estimate_id IN (SELECT id FROM estimates WHERE revision_group_id = ?1)", group) },
      ];
    case "client_po":
      return [
        { key: "invoices", stmt: inv("client_po_id IN (SELECT id FROM client_purchase_orders WHERE revision_group_id = ?1)", group) },
        { key: "deliveryNotes", stmt: dns("client_po_id IN (SELECT id FROM client_purchase_orders WHERE revision_group_id = ?1)", group) },
        {
          key: "estimate",
          stmt: db.prepare("SELECT id, number, revision, status, total, currency FROM estimates WHERE id = ?1").bind(Number(doc.estimate_id) || 0),
        },
      ];
    case "invoice":
      return [
        {
          key: "payments",
          stmt: db
            .prepare(
              `SELECT pa.id, pa.amount, p.id AS paymentId, p.number, p.payment_date AS paymentDate, p.method, p.status, p.cheque_status AS chequeStatus, p.currency
               FROM payment_allocations pa JOIN payments_received p ON p.id = pa.payment_id WHERE pa.invoice_id = ?1 AND p.status <> 'cancelled' ORDER BY p.payment_date`,
            )
            .bind(doc.id),
        },
        { key: "deliveryNotes", stmt: dns("invoice_id IN (SELECT id FROM invoices WHERE revision_group_id = ?1)", group) },
        { key: "estimate", stmt: db.prepare("SELECT id, number, revision, status FROM estimates WHERE id = ?1").bind(Number(doc.estimate_id) || 0) },
        { key: "clientPo", stmt: db.prepare("SELECT id, number, revision, status, client_po_number AS clientPoNumber FROM client_purchase_orders WHERE id = ?1").bind(Number(doc.client_po_id) || 0) },
        { key: "banks", stmt: bankDetailsStatement(db, doc.division_id) },
      ];
    default:
      return [
        { key: "clientPo", stmt: db.prepare("SELECT id, number, revision, status, client_po_number AS clientPoNumber FROM client_purchase_orders WHERE id = ?1").bind(Number(doc.client_po_id) || 0) },
        { key: "invoice", stmt: db.prepare("SELECT id, number, revision, status FROM invoices WHERE id = ?1").bind(Number(doc.invoice_id) || 0) },
      ];
  }
}

/** Bank accounts printed on invoices as payment instructions. */
export function bankDetailsStatement(db: D1Database, divisionId: number) {
  return db
    .prepare("SELECT id, bank_name AS bankName, account_name AS accountName, account_number AS accountNumber, iban, swift, currency FROM bank_accounts WHERE division_id = ?1 AND show_on_documents = 1 AND status = 'active' AND kind = 'bank' ORDER BY id")
    .bind(divisionId);
}

/** Projects of a client, for the document form (project is required on every document). */
documents.get("/_/client-projects/:clientId{[0-9]+}", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, code, description, division_id AS divisionId, contact_id AS contactId, status FROM projects WHERE client_id = ?1 AND status <> 'deleted' ORDER BY seq DESC",
  )
    .bind(Number(c.req.param("clientId")))
    .all();
  return c.json(results);
});
