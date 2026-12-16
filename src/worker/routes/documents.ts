import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { auditStatement, firstIssue, canViewModule, notPrivate, notPrivateClientOf, privateExpr } from "../lib/entity";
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
  deleteDraft,
  updateDoc,
  type DocInput,
  type DocRow,
  type WorkflowAction,
} from "../lib/documents";
import {
  APPROVED_STATUSES,
  ESTIMATE_DONE_STATUSES,
  PARTY,
  SALES_DOCS,
  docLabel,
  isSalesDocType,
  type SalesDocType,
} from "../../shared/documents";
import { todayInQatar } from "../../shared/format";

/** Estimates, Client POs, Invoices, Delivery Notes, RFQs and Supplier POs: /api/docs/:type/… */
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
  supplierId: z.coerce.number().int().optional(),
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
  project: "p.code",
  division: "dv.name",
  // Type-specific columns sort by their select alias (each list page only sends its own).
  clientPoNumber: "clientPoNumber",
  type: "d.type", // invoices only
  deliveredAt: "deliveredAt",
  replyDueDate: "replyDueDate",
  replyReceivedDate: "replyReceivedDate",
  ageDays: "ageDays",
};

/** Overdue is computed from the due date, so lists are right every day without a nightly job. */
const PAY_STATUS_SQL = (today: string) =>
  `CASE WHEN d.status NOT IN ('approved') THEN NULL WHEN d.balance <= 0 THEN 'paid' WHEN d.due_date IS NOT NULL AND d.due_date < '${today}' THEN 'overdue' WHEN d.amount_paid > 0 THEN 'partially_paid' ELSE 'unpaid' END`;

/** List rows call the party (client or supplier) "client…" so one list component shows both. */
function listSelect(type: SalesDocType, today: string): string {
  const base = `d.id, d.number, d.revision, d.status, d.doc_date AS docDate, d.currency, d.total, d.subject, d.updated_at AS updatedAt,
    d.${PARTY[SALES_DOCS[type].party].col} AS clientId, c.code AS clientCode, c.name AS clientName, d.project_id AS projectId, p.code AS projectCode, p.description AS projectName,
    d.division_id AS divisionId, dv.name AS divisionName`;
  switch (type) {
    case "estimate":
      return `${base}, d.valid_until AS validUntil, d.expected_cost AS expectedCost, CAST((julianday('${today}') - julianday(d.doc_date)) AS INTEGER) AS ageDays`;
    case "invoice":
      return `${base}, d.type, d.due_date AS dueDate, d.balance, d.amount_paid AS amountPaid, d.retention_amount AS retentionAmount, ${PAY_STATUS_SQL(today)} AS paymentStatus,
        CASE WHEN d.due_date IS NOT NULL AND d.due_date < '${today}' AND d.balance > 0 THEN CAST((julianday('${today}') - julianday(d.due_date)) AS INTEGER) ELSE 0 END AS daysOverdue`;
    case "client_po":
      return `${base}, d.client_po_number AS clientPoNumber, d.client_po_date AS clientPoDate`;
    case "rfq":
      return `${base}, d.reply_due_date AS replyDueDate, d.reply_received_date AS replyReceivedDate`;
    case "supplier_po":
      return `${base}, d.receipt_status AS receiptStatus, d.exchange_rate_micros AS rateMicros`;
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
  if (p.clientId && cfg.party === "client")
    w.add((n) => `d.client_id = ${n(p.clientId)}`);
  if (p.supplierId && cfg.party === "supplier")
    w.add((n) => `d.supplier_id = ${n(p.supplierId)}`);
  if (p.projectId) w.add((n) => `d.project_id = ${n(p.projectId)}`);
  if (p.status) w.add((n) => `d.status = ${n(p.status)}`);
  w.raw(notPrivate(user, "c")).raw(notPrivateClientOf(user, "p"));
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
    case "awaiting_reply":
      w.raw("d.status = 'approved' AND d.reply_received_date IS NULL");
      break;
    case "replied":
      w.raw("d.status = 'approved' AND d.reply_received_date IS NOT NULL");
      break;
    case "to_receive":
      w.raw("d.status = 'approved' AND d.receipt_status <> 'received'");
      break;
  }
  const defaultOrder = type === "invoice" && (p.view === "unpaid" || p.view === "overdue") ? "d.due_date ASC" : "d.doc_date DESC, d.id DESC";
  const sort = p.sort && SORTABLE[p.sort];
  const order = sort
    ? `${sort} ${p.dir === "desc" ? "DESC" : "ASC"}, d.id DESC`
    : defaultOrder;
  const from = `FROM ${cfg.table} d ${PARTY[cfg.party].join} LEFT JOIN projects p ON p.id = d.project_id JOIN divisions dv ON dv.id = d.division_id ${w.sql}`;
  const result = await pagedList<Record<string, unknown>>(c.env.DB, {
    select: listSelect(type, today),
    from,
    params: w.params,
    orderBy: order,
    page: p.page,
    pageSize: p.pageSize,
  });
  // Sum of the filtered list (shown under the table).
  const sum = await c.env.DB.prepare(`SELECT COALESCE(SUM(d.total), 0) AS total${type === "invoice" ? ", COALESCE(SUM(CASE WHEN d.status = 'approved' THEN d.balance ELSE 0 END), 0) AS balance" : ""} ${from}`)
    .bind(...w.params)
    .first<{ total: number; balance?: number }>();
  return c.json({ ...result, sums: sum });
});

/** Values for a new document: from a project / client / supplier (defaults) or converted from another document. */
documents.get("/:type/prefill", async (c) => {
  const type = typeOf(c.req.param("type"));
  const cfg = SALES_DOCS[type];
  const P = PARTY[cfg.party];
  const q = c.req.query();
  const db = c.env.DB;
  const today = todayInQatar();
  const source = q.source && isSalesDocType(q.source) ? q.source : null;
  const sourceId = Number(q.sourceId) || 0;
  let projectId = Number(q.projectId) || null;
  let partyId = Number(q[P.key]) || null;
  const out: Record<string, unknown> = { docDate: today, lines: [], links: {} };
  let src: DocRow | null = null;
  const copy = q.copyOf ? await getDoc(db, type, Number(q.copyOf)) : null;
  if (copy) {
    projectId = copy.project_id;
    partyId = Number(copy[P.col]);
  }
  if (source) {
    src = await getDoc(db, source, sourceId);
    if (!src) return c.json({ error: "Source document not found" }, 404);
    if (!APPROVED_STATUSES.includes(src.status)) return c.json({ error: `The ${SALES_DOCS[source].label.toLowerCase()} must be approved first.` }, 409);
    projectId = src.project_id;
    const sameParty = SALES_DOCS[source].party === cfg.party;
    if (sameParty) partyId = Number(src[P.col]);
    Object.assign(out, {
      divisionId: src.division_id,
      [P.contactKey]: sameParty ? src[P.contactCol] : null,
      currency: src.currency,
      subject: src.subject,
      ...(sameParty ? { paymentTerms: src.payment_terms } : {}),
    });
  }
  const partySql =
    cfg.party === "client"
      ? "SELECT c.id, c.code, c.name, c.currency, c.payment_terms, c.address, c.city FROM clients c WHERE c.id = COALESCE(?1, (SELECT client_id FROM projects WHERE id = ?2))"
      : "SELECT c.id, c.code, c.name, c.currency, c.payment_terms, c.address, c.city FROM suppliers c WHERE c.id = ?1 AND ?2 IS NOT NULL";
  const contactSql =
    cfg.party === "client"
      ? "SELECT id FROM contacts WHERE client_id = COALESCE(?1, (SELECT client_id FROM projects WHERE id = ?2)) AND status = 'active' ORDER BY is_primary DESC, id LIMIT 1"
      : "SELECT id FROM supplier_contacts WHERE supplier_id = ?1 AND ?2 IS NOT NULL AND status = 'active' ORDER BY is_primary DESC, id LIMIT 1";
  const [proj, party, vat, primary] = await db.batch([
    db
      .prepare(
        "SELECT id, client_id, division_id, contact_id, code, description FROM projects WHERE id = ?1",
      )
      .bind(projectId ?? 0),
    db.prepare(partySql).bind(partyId, projectId ?? 0),
    db.prepare("SELECT value FROM settings WHERE key = 'vat_default_bp'"),
    db.prepare(contactSql).bind(partyId, projectId ?? 0),
  ]);
  const pr = proj?.results?.[0] as
    | {
        id: number;
        client_id: number;
        division_id: number;
        contact_id: number | null;
        code: string;
        description: string;
      }
    | undefined;
  const pa = party?.results?.[0] as
    | {
        id: number;
        code: string;
        name: string;
        currency: string;
        payment_terms: string | null;
        address: string | null;
        city: string | null;
      }
    | undefined;
  if (pa) {
    out[P.key] = pa.id;
    out.clientLabel = `${pa.code} · ${pa.name}`;
    out.currency ??= pa.currency;
    if (cfg.party === "client") out.paymentTerms ??= pa.payment_terms;
    else out.paymentText ??= pa.payment_terms ?? undefined;
    if (type === "delivery_note")
      out.deliveryAddress =
        [pa.address, pa.city].filter(Boolean).join(", ") || null;
  }
  if (pr) {
    out.projectId = pr.id;
    out.projectLabel = `${pr.code} - ${pr.description}`;
    out.divisionId ??= pr.division_id;
    if (cfg.party === "client") out.contactId ??= pr.contact_id;
  }
  out[P.contactKey] ??=
    (primary?.results?.[0] as { id: number } | undefined)?.id ?? null;
  if (cfg.party === "client" && !out.paymentTerms && out.divisionId) {
    const d = await db
      .prepare("SELECT default_payment_terms AS t FROM divisions WHERE id = ?1")
      .bind(out.divisionId)
      .first<{ t: string | null }>();
    out.paymentTerms = d?.t ?? null;
  }
  out.vatBp =
    cfg.party === "client"
      ? Number(
          (vat?.results?.[0] as { value: string } | undefined)?.value ?? 0,
        ) || 0
      : 0;
  if (type === "estimate") {
    const v = new Date(`${today}T00:00:00Z`);
    v.setUTCDate(v.getUTCDate() + 30);
    out.validUntil = v.toISOString().slice(0, 10);
  }
  if (type === "rfq") {
    const v = new Date(`${today}T00:00:00Z`);
    v.setUTCDate(v.getUTCDate() + 7);
    out.replyDueDate = v.toISOString().slice(0, 10);
  }
  if (type === "invoice")
    out.dueDate = dueFromTerms(today, out.paymentTerms as string | null);
  if (src && source)
    Object.assign(
      out,
      await convertLines(
        db,
        source,
        src,
        type,
        q.invoiceType ?? "final",
        Number(q.percentBp) || 0,
      ),
    );
  if (copy) {
    Object.assign(out, {
      divisionId: copy.division_id,
      [P.contactKey]: copy[P.contactCol],
      currency: copy.currency,
      subject: copy.subject,
      paymentTerms: copy.payment_terms,
      notes: copy.notes,
      deliveryTerms: copy.delivery_terms,
      deliveryText: copy.delivery_text,
      goodsText: copy.goods_text,
      paymentText: copy.payment_text,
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

async function convertLines(
  db: D1Database,
  from: SalesDocType,
  src: DocRow,
  to: SalesDocType,
  invoiceType: string,
  percentBp: number,
) {
  const label =
    from === "client_po"
      ? `your PO no. ${src.client_po_number}`
      : `our ${SALES_DOCS[from].label.toLowerCase()} ${docLabel(src)}`;
  if (to === "rfq") {
    // Ask suppliers for prices of an estimate's items.
    if (from !== "estimate")
      throw new DocError(400, "An RFQ is made from an estimate.");
    const lines = (await sourceLines(db, "estimate", src.id))
      .filter((l) => l.qtyMilli > 0)
      .map((l) => ({ ...l, unitPrice: 0, discountBp: 0, unitCost: 0 }));
    return {
      lines,
      links: {},
      sourceLabel: `the items of estimate ${docLabel(src)}`,
    };
  }
  if (to === "supplier_po") {
    if (from !== "rfq")
      throw new DocError(400, "A supplier PO is made from an RFQ reply.");
    if (!src.reply_received_date)
      throw new DocError(409, "Record the supplier's reply first.");
    const { results } = await db
      .prepare(
        "SELECT product_id AS productId, code, description, unit, qty_milli AS qtyMilli, quoted_unit_price AS q FROM rfq_lines WHERE rfq_id = ?1 ORDER BY position, id",
      )
      .bind(src.id)
      .all<Line & { q: number | null }>();
    const lines = results
      .filter((l) => l.q !== null)
      .map(({ q, ...l }) => ({
        ...l,
        unitPrice: q!,
        discountBp: 0,
        unitCost: 0,
      }));
    if (!lines.length)
      throw new DocError(409, "The supplier did not quote any line.");
    return {
      lines,
      links: { rfqId: src.id },
      sourceLabel: `the reply to RFQ ${docLabel(src)}${src.reply_reference ? ` (ref. ${src.reply_reference})` : ""}`,
    };
  }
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
  rfq: [],
  supplier_po: ["rfqId"],
};
const LINK_COLS: Record<string, { col: string; type: SalesDocType }> = {
  rfqId: { col: "rfq_id", type: "rfq" },
  estimateId: { col: "estimate_id", type: "estimate" },
  clientPoId: { col: "client_po_id", type: "client_po" },
  invoiceId: { col: "invoice_id", type: "invoice" },
};

async function checkLinks(
  db: D1Database,
  type: SalesDocType,
  raw: unknown,
  partyId: number,
) {
  const P = PARTY[SALES_DOCS[type].party];
  const links: Record<string, number | null> = {};
  const obj = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const key of LINKS_ALLOWED[type]) {
    const v = Number(obj[key]) || null;
    if (!v) continue;
    const meta = LINK_COLS[key]!;
    const src = await getDoc(db, meta.type, v);
    if (!src || Number(src[P.col]) !== partyId)
      throw new DocError(
        400,
        `The linked ${SALES_DOCS[meta.type].label.toLowerCase()} belongs to another ${P.label.toLowerCase()}.`,
      );
    if (!APPROVED_STATUSES.includes(src.status))
      throw new DocError(
        409,
        `The linked ${SALES_DOCS[meta.type].label.toLowerCase()} must be approved first.`,
      );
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
  const links = await checkLinks(
    c.env.DB,
    type,
    body?.links,
    Number(data[PARTY[SALES_DOCS[type].party].key]),
  );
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

documents.post("/:type/:id{[0-9]+}/delete", async (c) => {
  await deleteDraft(c.env.DB, typeOf(c.req.param("type")), Number(c.req.param("id")), c.get("user"));
  return c.json({ ok: true });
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
              p.code AS project_code, p.description AS project_name, dv.name AS division_name, d.${PARTY[cfg.party].col} AS party_id, ${privateExpr("c", "p")} AS is_private,
              us.name AS submitted_by_name, ua.name AS approved_by_name, ur.name AS rejected_by_name, uc.name AS created_by_name
       FROM ${cfg.table} d ${PARTY[cfg.party].join}
       LEFT JOIN projects p ON p.id = d.project_id JOIN divisions dv ON dv.id = d.division_id
       LEFT JOIN users us ON us.id = d.submitted_by LEFT JOIN users ua ON ua.id = d.approved_by
       LEFT JOIN users ur ON ur.id = d.rejected_by LEFT JOIN users uc ON uc.id = d.created_by
       WHERE d.id = ?1`,
    )
    .bind(id)
    .first<DocRow & Record<string, unknown>>();
  if (!doc || (doc.is_private && !user.isSuperAdmin)) return c.json({ error: `${cfg.label} not found` }, 404);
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
        { key: "banks", stmt: bankDetailsStatement(db, doc.division_id) },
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
    case "rfq":
      return [
        {
          key: "supplierPos",
          stmt: db
            .prepare(
              `SELECT id, number, revision, status, doc_date AS docDate, total, currency FROM supplier_purchase_orders WHERE is_latest_revision = 1 AND status <> 'cancelled' AND rfq_id IN (SELECT id FROM rfqs WHERE revision_group_id = ?1)`,
            )
            .bind(group),
        },
      ];
    case "supplier_po":
      return [
        {
          key: "rfq",
          stmt: db
            .prepare(
              "SELECT id, number, revision, status, reply_reference AS replyReference FROM rfqs WHERE id = ?1",
            )
            .bind(Number(doc.rfq_id) || 0),
        },
        {
          key: "receipts",
          stmt: db
            .prepare(
              `SELECT g.id, g.receipt_date AS receiptDate, g.received_by AS receivedBy, g.notes, (SELECT COUNT(*) FROM goods_receipt_lines l WHERE l.goods_receipt_id = g.id) AS lineCount
               FROM goods_receipts g WHERE g.supplier_po_id IN (SELECT id FROM supplier_purchase_orders WHERE revision_group_id = ?1) ORDER BY g.receipt_date, g.id`,
            )
            .bind(group),
        },
        {
          key: "expenses",
          stmt: db
            .prepare(
              `SELECT id, number, status, expense_date AS expenseDate, amount, currency, method FROM expenses WHERE supplier_po_id IN (SELECT id FROM supplier_purchase_orders WHERE revision_group_id = ?1) AND status <> 'cancelled' ORDER BY expense_date, id`,
            )
            .bind(group),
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
    case "delivery_note":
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
    `SELECT id, code, description, division_id AS divisionId, contact_id AS contactId, status FROM projects p WHERE client_id = ?1 AND status <> 'deleted' AND ${notPrivateClientOf(c.get("user"), "p")} ORDER BY seq DESC`,
  )
    .bind(Number(c.req.param("clientId")))
    .all();
  return c.json(results);
});

// ---------------------------------------------------------------------------
// RFQ replies and goods receipts
// ---------------------------------------------------------------------------

const replySchema = z.object({
  replyReceivedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date of the reply"),
  replyReference: z.string().trim().max(120).nullable().optional(),
  lines: z
    .array(
      z.object({
        id: z.number().int().positive(),
        quotedUnitPrice: z.number().int().min(0).max(1e13).nullable(),
        quotedLeadTime: z.string().trim().max(120).nullable().optional(),
      }),
    )
    .max(500),
});

/** Records the supplier's reply on an approved RFQ: price (and lead time) per line. Can be corrected later. */
documents.post("/rfq/:id{[0-9]+}/reply", async (c) => {
  const id = Number(c.req.param("id"));
  const parsed = replySchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const v = parsed.data;
  const db = c.env.DB;
  const user = c.get("user");
  const rfq = await getDoc(db, "rfq", id);
  if (!rfq) return c.json({ error: "RFQ not found." }, 404);
  if (!canEditDoc(user, "rfq", rfq.division_id))
    return c.json({ error: "You cannot change RFQs in this division." }, 403);
  if (!APPROVED_STATUSES.includes(rfq.status) || !rfq.is_latest_revision)
    return c.json(
      { error: "Replies are recorded on the latest approved RFQ." },
      409,
    );
  if (!v.lines.some((l) => l.quotedUnitPrice !== null))
    return c.json({ error: "Enter at least one quoted price." }, 400);
  await db.batch([
    db
      .prepare(
        "UPDATE rfqs SET reply_received_date = ?1, reply_reference = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?5",
      )
      .bind(
        v.replyReceivedDate,
        v.replyReference ?? null,
        Date.now(),
        user.id,
        id,
      ),
    db
      .prepare(
        `UPDATE rfq_lines SET quoted_unit_price = (SELECT json_extract(j.value, '$.p') FROM json_each(?1) j WHERE json_extract(j.value, '$.id') = rfq_lines.id),
           quoted_lead_time = (SELECT json_extract(j.value, '$.t') FROM json_each(?1) j WHERE json_extract(j.value, '$.id') = rfq_lines.id), updated_at = ?2, updated_by = ?3
         WHERE rfq_id = ?4`,
      )
      .bind(
        JSON.stringify(
          v.lines.map((l) => ({
            id: l.id,
            p: l.quotedUnitPrice,
            t: l.quotedLeadTime || null,
          })),
        ),
        Date.now(),
        user.id,
        id,
      ),
    auditStatement(db, {
      userId: user.id,
      divisionId: rfq.division_id,
      entityType: "rfq",
      entityId: id,
      action: "update",
      summary: `Recorded the supplier's reply${v.replyReference ? ` (ref. ${v.replyReference})` : ""}`,
    }),
  ]);
  return c.json({ ok: true });
});

const receiptSchema = z.object({
  receiptDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the date the goods arrived"),
  receivedBy: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(1000).nullable().optional(),
  lines: z
    .array(
      z.object({
        id: z.number().int().positive(),
        qtyMilli: z.number().int().min(0).max(1e12),
      }),
    )
    .max(500),
});

/**
 * Goods received on an approved supplier PO (partial deliveries allowed). Products on the lines go into
 * stock; the PO shows not received / partially received / received.
 */
documents.post("/supplier_po/:id{[0-9]+}/receive", async (c) => {
  const id = Number(c.req.param("id"));
  const parsed = receiptSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const v = parsed.data;
  const db = c.env.DB;
  const user = c.get("user");
  const po = await getDoc(db, "supplier_po", id);
  if (!po) return c.json({ error: "Supplier PO not found." }, 404);
  if (!canEditDoc(user, "supplier_po", po.division_id))
    return c.json({ error: "You cannot receive goods in this division." }, 403);
  if (po.status !== "approved" || !po.is_latest_revision)
    return c.json(
      { error: "Goods are received on the latest approved PO." },
      409,
    );
  const { results: poLines } = await db
    .prepare(
      "SELECT id, product_id, qty_milli, received_qty_milli, description FROM supplier_po_lines WHERE supplier_po_id = ?1",
    )
    .bind(id)
    .all<{
      id: number;
      product_id: number | null;
      qty_milli: number;
      received_qty_milli: number;
      description: string;
    }>();
  const take = v.lines.filter((l) => l.qtyMilli > 0);
  if (!take.length)
    return c.json(
      { error: "Enter the quantity received on at least one line." },
      400,
    );
  const rows = [];
  for (const l of take) {
    const pl = poLines.find((x) => x.id === l.id);
    if (!pl)
      return c.json({ error: "A line does not belong to this PO." }, 400);
    if (pl.received_qty_milli + l.qtyMilli > pl.qty_milli)
      return c.json(
        { error: `“${pl.description.split("\n")[0]}”: more than ordered.` },
        400,
      );
    rows.push({ l: pl.id, p: pl.product_id, q: l.qtyMilli });
  }
  const gr = await db
    .prepare(
      "INSERT INTO goods_receipts (division_id, supplier_po_id, receipt_date, received_by, notes, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) RETURNING id",
    )
    .bind(
      po.division_id,
      id,
      v.receiptDate,
      v.receivedBy ?? null,
      v.notes ?? null,
      user.id,
    )
    .first<{ id: number }>();
  const json = JSON.stringify(rows);
  const now = Date.now();
  const x = (k: string) => `json_extract(j.value, '$.${k}')`;
  await db.batch([
    db
      .prepare(
        `INSERT INTO goods_receipt_lines (goods_receipt_id, supplier_po_line_id, product_id, qty_milli, created_by, updated_by) SELECT ?1, ${x("l")}, ${x("p")}, ${x("q")}, ?3, ?3 FROM json_each(?2) j`,
      )
      .bind(gr!.id, json, user.id),
    db
      .prepare(
        `UPDATE supplier_po_lines SET received_qty_milli = received_qty_milli + (SELECT ${x("q")} FROM json_each(?1) j WHERE ${x("l")} = supplier_po_lines.id), updated_at = ?2
                WHERE id IN (SELECT ${x("l")} FROM json_each(?1) j)`,
      )
      .bind(json, now),
    db
      .prepare(
        `UPDATE products SET stock_qty_milli = stock_qty_milli + (SELECT SUM(${x("q")}) FROM json_each(?1) j WHERE ${x("p")} = products.id), updated_at = ?2
                WHERE id IN (SELECT ${x("p")} FROM json_each(?1) j)`,
      )
      .bind(json, now),
    db
      .prepare(
        `INSERT INTO stock_movements (product_id, division_id, qty_milli, reason, doc_type, doc_id, movement_date, notes, created_by, updated_by)
         SELECT ${x("p")}, ?2, ${x("q")}, 'supplier_po_receipt', 'supplier_po', ?3, ?4, ?5, ?6, ?6 FROM json_each(?1) j WHERE ${x("p")} IS NOT NULL`,
      )
      .bind(
        json,
        po.division_id,
        id,
        v.receiptDate,
        `Received on supplier PO ${docLabel(po)}`,
        user.id,
      ),
    db
      .prepare(
        `UPDATE supplier_purchase_orders SET receipt_status = CASE
           WHEN NOT EXISTS (SELECT 1 FROM supplier_po_lines WHERE supplier_po_id = ?1 AND received_qty_milli < qty_milli) THEN 'received'
           WHEN EXISTS (SELECT 1 FROM supplier_po_lines WHERE supplier_po_id = ?1 AND received_qty_milli > 0) THEN 'partially_received' ELSE 'not_received' END,
           updated_at = ?2, updated_by = ?3 WHERE id = ?1`,
      )
      .bind(id, now, user.id),
    auditStatement(db, {
      userId: user.id,
      divisionId: po.division_id,
      entityType: "supplier_po",
      entityId: id,
      action: "update",
      summary: `Goods received on ${v.receiptDate} (${rows.length} line(s))`,
    }),
  ]);
  return c.json({ id: gr!.id }, 201);
});
