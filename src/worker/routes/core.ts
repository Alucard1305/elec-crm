import { Hono } from "hono";
import type { AppEnv } from "../env";
import type { Division } from "../../shared/types";
import { ESTIMATE_DONE_STATUSES } from "../../shared/documents";
import { todayInQatar } from "../../shared/format";
import { divisionVisible } from "../../shared/modules";
import { notPrivate, notPrivateClientOf } from "../lib/entity";

/** Divisions, current user, notifications count. */
export const core = new Hono<AppEnv>();

core.get("/me", (c) => c.json(c.get("user")));

core.get("/divisions", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, slug, name, legal_name AS legalName, tagline, activity_line AS activityLine, address, po_box AS poBox,
            city, country, phone, email, website, cr_number AS crNumber, vat_number AS vatNumber, logo_key AS logoKey, stamp_key AS stampKey, footer_text AS footerText, default_payment_terms AS defaultPaymentTerms, primary_color AS primaryColor,
            accent_color AS accentColor, is_group AS isGroup, sort_order AS sortOrder
     FROM divisions WHERE status = 'active' ORDER BY sort_order, id`,
  ).all<Omit<Division, "isGroup"> & { isGroup: number }>();
  const user = c.get("user");
  return c.json(results.filter((d) => divisionVisible(user, d.id)).map((d) => ({ ...d, isGroup: !!d.isGroup })));
});

core.get("/notifications/count", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND read_at IS NULL")
    .bind(c.get("user").id)
    .first<{ n: number }>();
  return c.json({ unread: row?.n ?? 0 });
});

/** Home page data available in Phase 0: projects per division and cash in each bank (SPEC §7 widget 3). */
core.get("/home/summary", async (c) => {
  const divisionId = Number(c.req.query("divisionId")) || null;
  const db = c.env.DB;
  const [projects, banks, clients] = await db.batch([
    db.prepare(
      `SELECT division_id AS divisionId, COUNT(*) AS total,
              SUM(CASE WHEN status IN ('open','in_progress','on_hold') THEN 1 ELSE 0 END) AS open
       FROM projects GROUP BY division_id`,
    ),
    db.prepare(
      `SELECT b.id, b.division_id AS divisionId, d.name AS divisionName, b.kind, b.bank_name AS bankName, b.short_name AS shortName, b.account_name AS accountName,
              b.currency, b.opening_balance + COALESCE((SELECT SUM(t.amount) FROM bank_transactions t WHERE t.bank_account_id = b.id AND t.status = 'posted'), 0) AS balance,
              COALESCE((SELECT rate_micros FROM exchange_rates r WHERE r.currency = b.currency ORDER BY effective_date DESC LIMIT 1), 1000000) AS rateMicros
       FROM bank_accounts b JOIN divisions d ON d.id = b.division_id
       WHERE b.status = 'active' AND (?1 IS NULL OR b.division_id = ?1)
       ORDER BY d.sort_order, b.kind, b.bank_name`,
    ).bind(divisionId),
    db.prepare(`SELECT COUNT(*) AS n FROM clients c WHERE status = 'active' AND ${notPrivate(c.get("user"), "c")}`),
  ]);
  type BankRow = { currency: string; balance: number; rateMicros: number };
  const bankRows = (banks?.results ?? []) as BankRow[];
  const totalQar = bankRows.reduce((s, b) => s + (b.currency === "QAR" ? b.balance : Math.round((b.balance * b.rateMicros) / 1_000_000)), 0);
  return c.json({
    projectsByDivision: projects?.results ?? [],
    banks: bankRows,
    totalCashQar: totalQar,
    activeClients: (clients?.results?.[0] as { n: number } | undefined)?.n ?? 0,
  });
});

const FX = (cur: string) => `COALESCE((SELECT rate_micros FROM exchange_rates r WHERE r.currency = ${cur} ORDER BY effective_date DESC, id DESC LIMIT 1), 1000000)`;
const QAR = (amount: string, cur: string) => `CASE WHEN ${cur} = 'QAR' THEN ${amount} ELSE CAST(ROUND(${amount} * ${FX(cur)} / 1000000.0) AS INTEGER) END`;

/** Owner dashboard (SPEC §7): unpaid invoices, invoiced vs collected, open estimates, pending cheques. Amounts in QAR. */
core.get("/home/dashboard", async (c) => {
  const divisionId = Number(c.req.query("divisionId")) || null;
  const today = todayInQatar();
  const year = Number(c.req.query("year")) || Number(today.slice(0, 4));
  const db = c.env.DB;
  const div = `(?1 IS NULL OR d.division_id = ?1) AND ${notPrivateClientOf(c.get("user"), "d")}`;
  const unpaidWhere = `d.is_latest_revision = 1 AND d.status = 'approved' AND d.balance > 0 AND ${div}`;
  const done = ESTIMATE_DONE_STATUSES.map((x) => `'${x}'`).join(",");
  const [unpaidKpi, unpaidList, invMonths, payMonths, invYears, payYears, estKpi, estList, cheques] = await db.batch([
    db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(${QAR("d.balance", "d.currency")}), 0) AS total,
                COALESCE(SUM(CASE WHEN d.due_date < ?2 THEN ${QAR("d.balance", "d.currency")} ELSE 0 END), 0) AS overdue,
                COALESCE(SUM(CASE WHEN d.due_date < ?2 THEN 1 ELSE 0 END), 0) AS overdueCount
         FROM invoices d WHERE ${unpaidWhere}`,
      )
      .bind(divisionId, today),
    db
      .prepare(
        `SELECT d.id, d.number, d.revision, d.doc_date AS docDate, d.due_date AS dueDate, d.currency, d.total, d.balance,
                CASE WHEN d.due_date < ?2 THEN CAST(julianday(?2) - julianday(d.due_date) AS INTEGER) ELSE 0 END AS daysOverdue,
                c.id AS clientId, c.code AS clientCode, c.name AS clientName, v.name AS divisionName
         FROM invoices d JOIN clients c ON c.id = d.client_id JOIN divisions v ON v.id = d.division_id
         WHERE ${unpaidWhere} ORDER BY d.due_date IS NULL, d.due_date ASC, d.id LIMIT 12`,
      )
      .bind(divisionId, today),
    db
      .prepare(
        `SELECT CAST(substr(d.doc_date, 6, 2) AS INTEGER) AS m, SUM(${QAR("d.total", "d.currency")}) AS v FROM invoices d
         WHERE d.is_latest_revision = 1 AND d.status = 'approved' AND substr(d.doc_date, 1, 4) = ?2 AND ${div} GROUP BY m`,
      )
      .bind(divisionId, String(year)),
    db
      .prepare(
        `SELECT CAST(substr(d.payment_date, 6, 2) AS INTEGER) AS m, SUM(${QAR("d.amount", "d.currency")}) AS v FROM payments_received d
         WHERE d.status = 'approved' AND COALESCE(d.cheque_status, '') <> 'bounced' AND substr(d.payment_date, 1, 4) = ?2 AND ${div} GROUP BY m`,
      )
      .bind(divisionId, String(year)),
    db
      .prepare(
        `SELECT CAST(substr(d.doc_date, 1, 4) AS INTEGER) AS y, SUM(${QAR("d.total", "d.currency")}) AS v FROM invoices d
         WHERE d.is_latest_revision = 1 AND d.status = 'approved' AND ${div} GROUP BY y ORDER BY y DESC LIMIT 6`,
      )
      .bind(divisionId),
    db
      .prepare(
        `SELECT CAST(substr(d.payment_date, 1, 4) AS INTEGER) AS y, SUM(${QAR("d.amount", "d.currency")}) AS v FROM payments_received d
         WHERE d.status = 'approved' AND COALESCE(d.cheque_status, '') <> 'bounced' AND ${div} GROUP BY y ORDER BY y DESC LIMIT 6`,
      )
      .bind(divisionId),
    db
      .prepare(`SELECT COUNT(*) AS count, COALESCE(SUM(${QAR("d.total", "d.currency")}), 0) AS total FROM estimates d WHERE d.is_latest_revision = 1 AND d.status NOT IN (${done}) AND ${div}`)
      .bind(divisionId),
    db
      .prepare(
        `SELECT d.id, d.number, d.revision, d.status, d.doc_date AS docDate, d.currency, d.total, d.subject,
                CAST(julianday(?2) - julianday(d.doc_date) AS INTEGER) AS ageDays, c.id AS clientId, c.code AS clientCode, c.name AS clientName
         FROM estimates d JOIN clients c ON c.id = d.client_id
         WHERE d.is_latest_revision = 1 AND d.status NOT IN (${done}) AND ${div} ORDER BY d.doc_date ASC, d.id LIMIT 10`,
      )
      .bind(divisionId, today),
    db
      .prepare(
        `SELECT d.id, d.number, d.cheque_number AS chequeNumber, d.cheque_date AS chequeDate, d.amount, d.currency, c.name AS clientName, b.bank_name AS bankName
         FROM payments_received d JOIN clients c ON c.id = d.client_id JOIN bank_accounts b ON b.id = d.bank_account_id
         WHERE d.status = 'approved' AND d.cheque_status = 'pending' AND ${div} ORDER BY d.cheque_date LIMIT 20`,
      )
      .bind(divisionId),
  ]);
  type MV = { m: number; v: number };
  type YV = { y: number; v: number };
  const inv = (invMonths?.results ?? []) as MV[];
  const pay = (payMonths?.results ?? []) as MV[];
  const months = Array.from({ length: 12 }, (_, i) => ({
    key: i + 1,
    invoiced: inv.find((r) => r.m === i + 1)?.v ?? 0,
    collected: pay.find((r) => r.m === i + 1)?.v ?? 0,
  }));
  const iy = (invYears?.results ?? []) as YV[];
  const py = (payYears?.results ?? []) as YV[];
  const yearKeys = [...new Set([...iy.map((r) => r.y), ...py.map((r) => r.y), year])].sort((a, b) => a - b).slice(-6);
  const years = yearKeys.map((y) => ({ key: y, invoiced: iy.find((r) => r.y === y)?.v ?? 0, collected: py.find((r) => r.y === y)?.v ?? 0 }));
  return c.json({
    today,
    year,
    unpaid: { ...(unpaidKpi?.results?.[0] as object), rows: unpaidList?.results ?? [] },
    chart: { months, years },
    estimates: { ...(estKpi?.results?.[0] as object), rows: estList?.results ?? [] },
    pendingCheques: cheques?.results ?? [],
  });
});

/** Jump to a client by its code (dashboard "type a client code" box). */
core.get("/clients/by-code/:code", async (c) => {
  const row = await c.env.DB.prepare("SELECT id FROM clients WHERE code = ?1 AND status <> 'deleted'").bind(c.req.param("code").trim()).first<{ id: number }>();
  if (!row) return c.json({ error: "No client with this code." }, 404);
  return c.json(row);
});
