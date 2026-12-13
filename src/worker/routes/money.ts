import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { auditStatement, canEditModule, firstIssue, notPrivate, privateExpr } from "../lib/entity";
import { allocateNumber } from "../lib/numbering";
import { DocError, approvalActionStatement, canApprove, closeRequestsStatement, notifyApproversStatement, notifyUserStatement } from "../lib/documents";
import { CURRENCIES } from "../../shared/entities";
import { numberingYear } from "../../shared/numbering";

/** Banks, cash accounts, payments received and their allocation to invoices (SPEC §6 Money). */
export const money = new Hono<AppEnv>();

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const FX = (cur: string) => `COALESCE((SELECT rate_micros FROM exchange_rates r WHERE r.currency = ${cur} ORDER BY effective_date DESC, id DESC LIMIT 1), 1000000)`;

// ---------------------------------------------------------------------------
// Bank and cash accounts
// ---------------------------------------------------------------------------

const BALANCE = `b.opening_balance + COALESCE((SELECT SUM(t.amount) FROM bank_transactions t WHERE t.bank_account_id = b.id AND t.status = 'posted'), 0)`;

money.get("/banks", async (c) => {
  const divisionId = Number(c.req.query("divisionId")) || null;
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.division_id AS divisionId, d.name AS divisionName, b.kind, b.bank_name AS bankName, b.short_name AS shortName, b.account_name AS accountName,
            b.account_number AS accountNumber, b.iban, b.swift, b.currency, b.opening_balance AS openingBalance, b.opening_date AS openingDate,
            b.show_on_documents AS showOnDocuments, b.status, ${BALANCE} AS balance, ${FX("b.currency")} AS rateMicros,
            (SELECT COUNT(*) FROM payments_received p WHERE p.bank_account_id = b.id AND p.status = 'approved' AND p.cheque_status = 'pending') AS pendingCheques,
            (SELECT COALESCE(SUM(p.amount), 0) FROM payments_received p WHERE p.bank_account_id = b.id AND p.status = 'approved' AND p.cheque_status = 'pending') AS pendingChequesAmount
     FROM bank_accounts b JOIN divisions d ON d.id = b.division_id
     WHERE b.status <> 'deleted' AND (?1 IS NULL OR b.division_id = ?1)
     ORDER BY d.sort_order, b.status, b.kind, b.bank_name`,
  )
    .bind(divisionId)
    .all<{ balance: number; rateMicros: number; currency: string; status: string }>();
  const rows = results.map((r) => ({ ...r, balanceQar: r.currency === "QAR" ? r.balance : Math.round((r.balance * r.rateMicros) / 1_000_000) }));
  return c.json({ rows, totalQar: rows.filter((r) => r.status === "active").reduce((s, r) => s + r.balanceQar, 0) });
});

const bankSchema = z.object({
  divisionId: z.number().int().positive(),
  kind: z.enum(["bank", "cash"]),
  bankName: z.string().trim().min(1, "Enter the bank name").max(120),
  shortName: z.string().trim().max(12).nullable().optional(),
  accountName: z.string().trim().min(1, "Enter the account name").max(120),
  accountNumber: z.string().trim().max(60).nullable().optional(),
  iban: z.string().trim().max(40).nullable().optional(),
  swift: z.string().trim().max(20).nullable().optional(),
  currency: z.enum(CURRENCIES),
  openingBalance: z.number().int().min(-1e13).max(1e13),
  openingDate: date.nullable().optional(),
  showOnDocuments: z.boolean().default(false),
  status: z.enum(["active", "inactive"]).default("active"),
});

money.post("/banks", async (c) => {
  const user = c.get("user");
  const b = bankSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  if (!user.isSuperAdmin && !canEditModule(user, "banks", v.divisionId)) return c.json({ error: "You cannot add accounts in this division." }, 403);
  const db = c.env.DB;
  const row = await db
    .prepare(
      `INSERT INTO bank_accounts (division_id, kind, bank_name, account_name, account_number, iban, swift, currency, opening_balance, opening_date, show_on_documents, status, created_by, updated_by, short_name)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14) RETURNING id`,
    )
    .bind(v.divisionId, v.kind, v.bankName, v.accountName, v.accountNumber ?? null, v.iban ?? null, v.swift ?? null, v.currency, v.openingBalance, v.openingDate ?? null, v.showOnDocuments ? 1 : 0, v.status, user.id, v.shortName || null)
    .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId: v.divisionId, entityType: "bank_account", entityId: row!.id, action: "create", summary: `Created account ${v.bankName} · ${v.accountName}` }).run();
  return c.json({ id: row!.id }, 201);
});

money.put("/banks/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = bankSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const db = c.env.DB;
  const old = await db.prepare("SELECT division_id, currency, (SELECT COUNT(*) FROM bank_transactions WHERE bank_account_id = ?1) AS n FROM bank_accounts WHERE id = ?1").bind(id).first<{ division_id: number; currency: string; n: number }>();
  if (!old) return c.json({ error: "Account not found." }, 404);
  if (!user.isSuperAdmin && !canEditModule(user, "banks", old.division_id)) return c.json({ error: "You cannot change this account." }, 403);
  if (old.n > 0 && (old.currency !== v.currency || old.division_id !== v.divisionId)) return c.json({ error: "Currency and division cannot change once the account has transactions." }, 409);
  await db.batch([
    db
      .prepare(
        `UPDATE bank_accounts SET division_id = ?1, kind = ?2, bank_name = ?3, account_name = ?4, account_number = ?5, iban = ?6, swift = ?7, currency = ?8,
           opening_balance = ?9, opening_date = ?10, show_on_documents = ?11, status = ?12, updated_at = ?13, updated_by = ?14, short_name = ?16 WHERE id = ?15`,
      )
      .bind(v.divisionId, v.kind, v.bankName, v.accountName, v.accountNumber ?? null, v.iban ?? null, v.swift ?? null, v.currency, v.openingBalance, v.openingDate ?? null, v.showOnDocuments ? 1 : 0, v.status, Date.now(), user.id, id, v.shortName || null),
    auditStatement(db, { userId: user.id, divisionId: v.divisionId, entityType: "bank_account", entityId: id, action: "update", summary: `Edited account ${v.bankName} · ${v.accountName}` }),
  ]);
  return c.json({ ok: true });
});

money.get("/banks/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [acc, txns, cheques] = await db.batch([
    db
      .prepare(
        `SELECT b.id, b.division_id AS divisionId, d.name AS divisionName, b.kind, b.bank_name AS bankName, b.short_name AS shortName, b.account_name AS accountName, b.account_number AS accountNumber,
                b.iban, b.swift, b.currency, b.opening_balance AS openingBalance, b.opening_date AS openingDate, b.show_on_documents AS showOnDocuments, b.status, ${BALANCE} AS balance
         FROM bank_accounts b JOIN divisions d ON d.id = b.division_id WHERE b.id = ?1`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT t.id, t.txn_date AS txnDate, t.amount, t.source_type AS sourceType, t.source_id AS sourceId, t.description, t.reference, t.status,
                t.transfer_group_id AS transferGroupId, p.code AS projectCode, u.name AS userName
         FROM bank_transactions t LEFT JOIN projects p ON p.id = t.project_id LEFT JOIN users u ON u.id = t.created_by
         WHERE t.bank_account_id = ?1 ORDER BY t.txn_date DESC, t.id DESC LIMIT 300`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT p.id, p.number, p.cheque_number AS chequeNumber, p.cheque_date AS chequeDate, p.cheque_bank AS chequeBank, p.amount, c.name AS clientName
         FROM payments_received p JOIN clients c ON c.id = p.client_id WHERE p.bank_account_id = ?1 AND p.status = 'approved' AND p.cheque_status = 'pending' ORDER BY p.cheque_date`,
      )
      .bind(id),
  ]);
  const a = acc?.results?.[0] as { openingBalance: number; balance: number } | undefined;
  if (!a) return c.json({ error: "Account not found." }, 404);
  // Running balance, newest first.
  let running = a.balance;
  const rows = ((txns?.results ?? []) as { amount: number; status: string }[]).map((t) => {
    const r = { ...t, balanceAfter: t.status === "posted" ? running : null };
    if (t.status === "posted") running -= t.amount;
    return r;
  });
  return c.json({ account: a, transactions: rows, pendingCheques: cheques?.results ?? [] });
});

const manualSchema = z.object({
  txnDate: date,
  direction: z.enum(["in", "out"]),
  amount: z.number().int().positive("Enter an amount").max(1e13),
  description: z.string().trim().min(1, "Write a description").max(300),
  reference: z.string().trim().max(120).nullable().optional(),
  projectId: z.number().int().positive().nullable().optional(),
});

/** Manual money in/out (bank charges, deposits, …). Transfers between accounts use /banks/transfer. */
money.post("/banks/:id{[0-9]+}/transactions", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = manualSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const db = c.env.DB;
  const acc = await db.prepare("SELECT division_id FROM bank_accounts WHERE id = ?1 AND status = 'active'").bind(id).first<{ division_id: number }>();
  if (!acc) return c.json({ error: "Account not found or inactive." }, 404);
  if (!canEditModule(user, "banks", acc.division_id)) return c.json({ error: "You cannot record transactions here." }, 403);
  const amount = b.data.direction === "in" ? b.data.amount : -b.data.amount;
  await db.batch([
    db
      .prepare(
        `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, project_id, description, reference, created_by, updated_by)
         VALUES (?1, ?2, ?3, ?4, 'manual', ?5, ?6, ?7, ?8, ?8)`,
      )
      .bind(acc.division_id, id, b.data.txnDate, amount, b.data.projectId ?? null, b.data.description, b.data.reference ?? null, user.id),
    auditStatement(db, { userId: user.id, divisionId: acc.division_id, entityType: "bank_account", entityId: id, action: "update", summary: `Manual ${b.data.direction === "in" ? "deposit" : "withdrawal"} ${amount / 100}: ${b.data.description}` }),
  ]);
  return c.json({ ok: true }, 201);
});

money.post("/banks/transactions/:tid{[0-9]+}/cancel", async (c) => {
  const user = c.get("user");
  const db = c.env.DB;
  const t = await db.prepare("SELECT id, division_id, bank_account_id, source_type, transfer_group_id FROM bank_transactions WHERE id = ?1 AND status = 'posted'").bind(Number(c.req.param("tid"))).first<{ id: number; division_id: number; bank_account_id: number; source_type: string; transfer_group_id: number | null }>();
  if (!t) return c.json({ error: "Transaction not found." }, 404);
  if (t.source_type !== "manual" && t.source_type !== "transfer") return c.json({ error: "This entry comes from a payment. Cancel the payment instead." }, 409);
  if (!canEditModule(user, "banks", t.division_id)) return c.json({ error: "You cannot change this account." }, 403);
  await db.batch([
    db.prepare("UPDATE bank_transactions SET status = 'cancelled', updated_at = ?2, updated_by = ?3 WHERE id = ?1 OR (?4 IS NOT NULL AND transfer_group_id = ?4)").bind(t.id, Date.now(), user.id, t.transfer_group_id),
    auditStatement(db, { userId: user.id, divisionId: t.division_id, entityType: "bank_account", entityId: t.bank_account_id, action: "update", summary: `Cancelled entry #${t.id}` }),
  ]);
  return c.json({ ok: true });
});

const transferSchema = z.object({
  fromId: z.number().int().positive(),
  toId: z.number().int().positive(),
  txnDate: date,
  amount: z.number().int().positive("Enter an amount"),
  /** Amount received in the destination account's currency (only when the currencies differ). */
  amountTo: z.number().int().positive().nullable().optional(),
  description: z.string().trim().max(300).nullable().optional(),
});

money.post("/banks/transfer", async (c) => {
  const user = c.get("user");
  const b = transferSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  if (v.fromId === v.toId) return c.json({ error: "Choose two different accounts." }, 400);
  const db = c.env.DB;
  const { results } = await db.prepare("SELECT id, division_id, currency, bank_name, account_name FROM bank_accounts WHERE id IN (?1, ?2) AND status = 'active'").bind(v.fromId, v.toId).all<{ id: number; division_id: number; currency: string; bank_name: string; account_name: string }>();
  const from = results.find((r) => r.id === v.fromId);
  const to = results.find((r) => r.id === v.toId);
  if (!from || !to) return c.json({ error: "Account not found or inactive." }, 404);
  if (!canEditModule(user, "banks", from.division_id) || !canEditModule(user, "banks", to.division_id)) return c.json({ error: "You cannot move money between these accounts." }, 403);
  const amountTo = from.currency === to.currency ? v.amount : v.amountTo;
  if (!amountTo) return c.json({ error: `Enter the amount received in ${to.currency}.` }, 400);
  const desc = v.description || `Transfer ${from.bank_name} → ${to.bank_name}`;
  const leg = (accId: number, div: number, amount: number) =>
    db
      .prepare(
        `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, description, transfer_group_id, created_by, updated_by)
         VALUES (?1, ?2, ?3, ?4, 'transfer', ?5, (SELECT COALESCE(MAX(transfer_group_id), 0) + ?6 FROM bank_transactions), ?7, ?7)`,
      )
      .bind(div, accId, v.txnDate, amount, desc, 1, user.id);
  await db.batch([
    leg(from.id, from.division_id, -v.amount),
    // Second leg joins the group created by the first.
    db
      .prepare(
        `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, description, transfer_group_id, created_by, updated_by)
         VALUES (?1, ?2, ?3, ?4, 'transfer', ?5, (SELECT MAX(transfer_group_id) FROM bank_transactions), ?6, ?6)`,
      )
      .bind(to.division_id, to.id, v.txnDate, amountTo, desc, user.id),
    auditStatement(db, { userId: user.id, divisionId: from.division_id, entityType: "bank_account", entityId: from.id, action: "update", summary: desc }),
  ]);
  return c.json({ ok: true }, 201);
});

// ---------------------------------------------------------------------------
// Payments received
// ---------------------------------------------------------------------------

const paymentSchema = z.object({
  divisionId: z.number().int().positive("Choose a division"),
  clientId: z.number().int().positive("Choose the client"),
  projectId: z.number().int().positive().nullable().optional(),
  paymentDate: date,
  method: z.enum(["transfer", "cash", "cheque"]),
  chequeNumber: z.string().trim().max(40).nullable().optional(),
  chequeDate: date.nullable().optional(),
  chequeBank: z.string().trim().max(120).nullable().optional(),
  amount: z.number().int().positive("Enter the amount received").max(1e13),
  bankAccountId: z.number().int().positive("Choose the bank or cash account"),
  reference: z.string().trim().max(120).nullable().optional(),
  notes: z.string().trim().max(2000).nullable().optional(),
  allocations: z.array(z.object({ invoiceId: z.number().int().positive(), amount: z.number().int().positive() })).max(100).default([]),
});
type PaymentInput = z.infer<typeof paymentSchema>;

interface PaymentRow {
  id: number;
  division_id: number;
  client_id: number;
  number: string | null;
  status: string;
  method: string;
  cheque_status: string | null;
  cheque_date: string | null;
  amount: number;
  currency: string;
  payment_date: string;
  bank_account_id: number;
  submitted_by: number | null;
}

async function checkPayment(db: D1Database, v: PaymentInput, paymentId: number | null) {
  if (v.method === "cheque" && (!v.chequeNumber || !v.chequeDate)) throw new DocError(400, "Enter the cheque number and the cheque date.");
  const acc = await db.prepare("SELECT division_id, currency, kind, status FROM bank_accounts WHERE id = ?1").bind(v.bankAccountId).first<{ division_id: number; currency: string; kind: string; status: string }>();
  if (!acc || acc.status !== "active") throw new DocError(400, "Choose an active bank or cash account.");
  if (acc.division_id !== v.divisionId) throw new DocError(400, "The account belongs to another division.");
  if (v.method === "cash" && acc.kind !== "cash") throw new DocError(400, "Cash payments go to a cash account.");
  if (v.method !== "cash" && acc.kind === "cash") throw new DocError(400, "Transfers and cheques go to a bank account.");
  const allocated = v.allocations.reduce((s, a) => s + a.amount, 0);
  if (allocated > v.amount) throw new DocError(400, "The amounts given to invoices are more than the payment.");
  if (new Set(v.allocations.map((a) => a.invoiceId)).size !== v.allocations.length) throw new DocError(400, "Each invoice can appear once.");
  if (v.allocations.length) {
    const ids = v.allocations.map((a) => a.invoiceId);
    const { results } = await db
      .prepare(
        `SELECT i.id, i.number, i.client_id, i.division_id, i.currency, i.status, i.is_latest_revision AS latest,
                i.total - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments_received p ON p.id = pa.payment_id
                   WHERE pa.invoice_id = i.id AND p.status = 'approved' AND COALESCE(p.cheque_status, '') <> 'bounced' AND p.id <> ?1), 0) AS open
         FROM invoices i WHERE i.id IN (${ids.map((_, i) => `?${i + 2}`).join(",")})`,
      )
      .bind(paymentId ?? 0, ...ids)
      .all<{ id: number; number: string; client_id: number; division_id: number; currency: string; status: string; latest: number; open: number }>();
    for (const a of v.allocations) {
      const inv = results.find((r) => r.id === a.invoiceId);
      if (!inv || inv.client_id !== v.clientId) throw new DocError(400, "An invoice belongs to another client.");
      if (inv.division_id !== v.divisionId) throw new DocError(400, `Invoice ${inv.number} belongs to another division.`);
      if (inv.status !== "approved" || !inv.latest) throw new DocError(400, `Invoice ${inv.number ?? a.invoiceId} is not an approved invoice.`);
      if (inv.currency !== acc.currency) throw new DocError(400, `Invoice ${inv.number} is in ${inv.currency}; the account is in ${acc.currency}.`);
      if (a.amount > inv.open) throw new DocError(400, `Invoice ${inv.number} has only ${(inv.open / 100).toFixed(2)} open.`);
    }
  }
  return acc.currency;
}

/** Recomputes paid / balance / status of the invoices a payment touches (only approved, not bounced payments count). */
function refreshInvoicesStatement(db: D1Database, paymentId: number) {
  const paid = `COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments_received p ON p.id = pa.payment_id
      WHERE pa.invoice_id = invoices.id AND p.status = 'approved' AND COALESCE(p.cheque_status, '') <> 'bounced'), 0)`;
  return db
    .prepare(
      `UPDATE invoices SET amount_paid = ${paid}, balance = total - ${paid},
         payment_status = CASE WHEN total - ${paid} <= 0 THEN 'paid' WHEN ${paid} > 0 THEN 'partially_paid' ELSE 'unpaid' END, updated_at = ?2
       WHERE id IN (SELECT invoice_id FROM payment_allocations WHERE payment_id = ?1)`,
    )
    .bind(paymentId, Date.now());
}

function bankTxnStatement(db: D1Database, p: PaymentRow, clientName: string, userId: number) {
  return db
    .prepare(
      `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, source_id, project_id, description, reference, created_by, updated_by)
       SELECT ?1, ?2, ?3, ?4, 'payment', ?5, project_id, ?6, COALESCE(cheque_number, reference), ?7, ?7 FROM payments_received WHERE id = ?5`,
    )
    .bind(p.division_id, p.bank_account_id, p.method === "cheque" ? (p.cheque_date ?? p.payment_date) : p.payment_date, p.amount, p.id, `Payment ${p.number ?? ""} · ${clientName}`.trim(), userId);
}

function allocationStatements(db: D1Database, paymentId: number, allocations: PaymentInput["allocations"], userId: number) {
  return [
    db.prepare("DELETE FROM payment_allocations WHERE payment_id = ?1").bind(paymentId),
    ...(allocations.length
      ? [
          db
            .prepare(
              `INSERT INTO payment_allocations (payment_id, invoice_id, amount, created_by, updated_by)
               SELECT ?1, json_extract(j.value, '$.invoiceId'), json_extract(j.value, '$.amount'), ?3, ?3 FROM json_each(?2) j`,
            )
            .bind(paymentId, JSON.stringify(allocations), userId),
        ]
      : []),
  ];
}

money.get("/payments", async (c) => {
  const q = pageQuery
    .extend({ q: z.string().trim().max(100).optional(), view: z.string().optional(), divisionId: z.coerce.number().int().optional(), clientId: z.coerce.number().int().optional(), projectId: z.coerce.number().int().optional(), invoiceId: z.coerce.number().int().optional(), sort: z.string().optional(), dir: z.enum(["asc", "desc"]).default("desc") })
    .safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const w = new Where();
  if (p.divisionId) w.add((n) => `p.division_id = ${n(p.divisionId)}`);
  if (p.clientId) w.add((n) => `p.client_id = ${n(p.clientId)}`);
  if (p.projectId) w.add((n) => { const pid = n(p.projectId); return `(p.project_id = ${pid} OR p.id IN (SELECT a.payment_id FROM payment_allocations a JOIN invoices i ON i.id = a.invoice_id WHERE i.project_id = ${pid}))`; });
  if (p.invoiceId) w.add((n) => `p.id IN (SELECT payment_id FROM payment_allocations WHERE invoice_id = ${n(p.invoiceId)})`);
  if (p.q) w.add((n) => `(p.number LIKE ${n(likePattern(p.q!, "prefix"))} ESCAPE '\\' OR c.code LIKE ${n(likePattern(p.q!, "prefix"))} ESCAPE '\\' OR c.name LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\' OR p.cheque_number LIKE ${n(likePattern(p.q!, "prefix"))} ESCAPE '\\' OR p.reference LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\')`);
  w.raw(notPrivate(c.get("user"), "c"));
  if (p.view === "cheques") w.raw("p.status = 'approved' AND p.cheque_status = 'pending'");
  else if (p.view === "drafts") w.raw("p.status IN ('draft','rejected')");
  else if (p.view === "pending") w.raw("p.status = 'submitted'");
  else if (p.view === "unallocated") w.raw("p.status = 'approved' AND p.amount > COALESCE((SELECT SUM(amount) FROM payment_allocations WHERE payment_id = p.id), 0)");
  else w.raw("p.status <> 'cancelled'");
  const SORT: Record<string, string> = { paymentDate: "p.payment_date", amount: "p.amount", clientName: "c.name", number: "p.number_year DESC, p.number_seq", division: "d.name", method: "p.method", bank: "b.bank_name", status: "p.status" };
  const order = p.sort && SORT[p.sort] ? `${SORT[p.sort]} ${p.dir === "asc" ? "ASC" : "DESC"}, p.id DESC` : "p.payment_date DESC, p.id DESC";
  const from = `FROM payments_received p JOIN clients c ON c.id = p.client_id JOIN divisions d ON d.id = p.division_id JOIN bank_accounts b ON b.id = p.bank_account_id ${w.sql}`;
  const res = await pagedList(c.env.DB, {
    select: `p.id, p.number, p.status, p.payment_date AS paymentDate, p.method, p.cheque_number AS chequeNumber, p.cheque_date AS chequeDate, p.cheque_status AS chequeStatus,
             p.amount, p.currency, p.reference, p.client_id AS clientId, c.code AS clientCode, c.name AS clientName, d.name AS divisionName, COALESCE(b.short_name, b.bank_name) AS bankName,
             (SELECT COALESCE(SUM(amount), 0) FROM payment_allocations WHERE payment_id = p.id) AS allocated`,
    from,
    params: w.params,
    orderBy: order,
    page: p.page,
    pageSize: p.pageSize,
  });
  const sum = await c.env.DB.prepare(`SELECT COALESCE(SUM(p.amount), 0) AS total ${from}`).bind(...w.params).first<{ total: number }>();
  return c.json({ ...res, sums: sum });
});

/** Approved invoices of a client with money still open (for allocating a payment). */
money.get("/payments/open-invoices", async (c) => {
  const clientId = Number(c.req.query("clientId")) || 0;
  const divisionId = Number(c.req.query("divisionId")) || null;
  const paymentId = Number(c.req.query("paymentId")) || 0;
  const { results } = await c.env.DB.prepare(
    `SELECT i.id, i.number, i.revision, i.type, i.doc_date AS docDate, i.due_date AS dueDate, i.currency, i.total, i.division_id AS divisionId,
            p.code AS projectCode, p.description AS projectName,
            i.total - COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments_received pr ON pr.id = pa.payment_id
               WHERE pa.invoice_id = i.id AND pr.status = 'approved' AND COALESCE(pr.cheque_status, '') <> 'bounced' AND pr.id <> ?3), 0) AS open
     FROM invoices i LEFT JOIN projects p ON p.id = i.project_id
     WHERE i.client_id = ?1 AND i.status = 'approved' AND i.is_latest_revision = 1 AND (?2 IS NULL OR i.division_id = ?2)
       AND (i.balance > 0 OR i.id IN (SELECT invoice_id FROM payment_allocations WHERE payment_id = ?3))
     ORDER BY COALESCE(i.due_date, i.doc_date), i.id`,
  )
    .bind(clientId, divisionId, paymentId)
    .all();
  return c.json(results);
});

money.get("/payments/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const user = c.get("user");
  const [p, allocs, approvals, activity] = await db.batch([
    db
      .prepare(
        `SELECT p.*, ${privateExpr("c", null)} AS is_private, c.code AS client_code, c.name AS client_name, d.name AS division_name, b.bank_name, b.account_name, b.kind AS account_kind,
                pr.code AS project_code, pr.description AS project_name, us.name AS submitted_by_name, ua.name AS approved_by_name
         FROM payments_received p JOIN clients c ON c.id = p.client_id JOIN divisions d ON d.id = p.division_id JOIN bank_accounts b ON b.id = p.bank_account_id
         LEFT JOIN projects pr ON pr.id = p.project_id LEFT JOIN users us ON us.id = p.submitted_by LEFT JOIN users ua ON ua.id = p.approved_by
         WHERE p.id = ?1`,
      )
      .bind(id),
    db
      .prepare(
        `SELECT pa.id, pa.invoice_id AS invoiceId, pa.amount, i.number, i.revision, i.total, i.balance, i.doc_date AS docDate, i.currency
         FROM payment_allocations pa JOIN invoices i ON i.id = pa.invoice_id WHERE pa.payment_id = ?1 ORDER BY i.doc_date`,
      )
      .bind(id),
    db.prepare(`SELECT a.id, a.action, a.comment, a.created_at AS at, u.name AS userName FROM approval_actions a LEFT JOIN users u ON u.id = a.user_id WHERE a.doc_type = 'payment' AND a.doc_id = ?1 ORDER BY a.id DESC`).bind(id),
    db.prepare(`SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'payment' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30`).bind(id),
  ]);
  const row = p?.results?.[0] as (PaymentRow & { is_private?: number }) | undefined;
  if (!row || (row.is_private && !user.isSuperAdmin)) return c.json({ error: "Payment not found." }, 404);
  return c.json({
    payment: row,
    allocations: allocs?.results ?? [],
    approvals: approvals?.results ?? [],
    activity: activity?.results ?? [],
    canEdit: canEditModule(user, "payments", row.division_id),
    canApprove: canApprove(user, row.division_id),
  });
});

money.post("/payments", async (c) => {
  const user = c.get("user");
  const b = paymentSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  if (!canEditModule(user, "payments", v.divisionId)) return c.json({ error: "You cannot record payments in this division." }, 403);
  const db = c.env.DB;
  const currency = await checkPayment(db, v, null);
  const row = await db
    .prepare(
      `INSERT INTO payments_received (division_id, client_id, project_id, payment_date, method, cheque_number, cheque_date, cheque_bank, amount, currency, bank_account_id, reference, notes, status, created_by, updated_by)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'draft', ?14, ?14) RETURNING id`,
    )
    .bind(v.divisionId, v.clientId, v.projectId ?? null, v.paymentDate, v.method, v.chequeNumber ?? null, v.chequeDate ?? null, v.chequeBank ?? null, v.amount, currency, v.bankAccountId, v.reference ?? null, v.notes ?? null, user.id)
    .first<{ id: number }>();
  await db.batch([
    ...allocationStatements(db, row!.id, v.allocations, user.id),
    auditStatement(db, { userId: user.id, divisionId: v.divisionId, entityType: "payment", entityId: row!.id, action: "create", summary: `Recorded payment of ${currency} ${(v.amount / 100).toFixed(2)} (draft)` }),
  ]);
  return c.json({ id: row!.id }, 201);
});

money.put("/payments/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = paymentSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM payments_received WHERE id = ?1").bind(id).first<PaymentRow>();
  if (!old) return c.json({ error: "Payment not found." }, 404);
  if (!canEditModule(user, "payments", old.division_id) || !canEditModule(user, "payments", v.divisionId)) return c.json({ error: "You cannot change this payment." }, 403);
  if (!["draft", "rejected"].includes(old.status)) return c.json({ error: "Only draft payments can be changed. Cancel an approved payment and record it again." }, 409);
  const currency = await checkPayment(db, v, id);
  await db.batch([
    db
      .prepare(
        `UPDATE payments_received SET division_id = ?1, client_id = ?2, project_id = ?3, payment_date = ?4, method = ?5, cheque_number = ?6, cheque_date = ?7, cheque_bank = ?8,
           amount = ?9, currency = ?10, bank_account_id = ?11, reference = ?12, notes = ?13, status = 'draft', updated_at = ?14, updated_by = ?15 WHERE id = ?16`,
      )
      .bind(v.divisionId, v.clientId, v.projectId ?? null, v.paymentDate, v.method, v.chequeNumber ?? null, v.chequeDate ?? null, v.chequeBank ?? null, v.amount, currency, v.bankAccountId, v.reference ?? null, v.notes ?? null, Date.now(), user.id, id),
    ...allocationStatements(db, id, v.allocations, user.id),
    auditStatement(db, { userId: user.id, divisionId: v.divisionId, entityType: "payment", entityId: id, action: "update", summary: "Edited payment" }),
  ]);
  return c.json({ ok: true });
});

const actionSchema = z.object({
  action: z.enum(["submit", "approve", "approve_now", "reject", "recall", "cancel", "clear", "bounce"]),
  comment: z.string().trim().max(1000).nullable().optional(),
});

money.post("/payments/:id{[0-9]+}/action", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = actionSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const { action, comment } = b.data;
  const db = c.env.DB;
  const p = await db.prepare("SELECT p.*, c.name AS client_name FROM payments_received p JOIN clients c ON c.id = p.client_id WHERE p.id = ?1").bind(id).first<PaymentRow & { client_name: string }>();
  if (!p) return c.json({ error: "Payment not found." }, 404);
  const div = p.division_id;
  const editor = canEditModule(user, "payments", div);
  const approver = canApprove(user, div);
  const now = Date.now();
  const link = `/payments/${id}`;
  const label = p.number ?? `Draft #${id}`;
  const stmts: D1PreparedStatement[] = [];
  let status = p.status;
  const money2 = `${p.currency} ${(p.amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
  switch (action) {
    case "submit":
      if (!editor) throw new DocError(403, "You cannot submit this payment.");
      if (!["draft", "rejected"].includes(p.status)) throw new DocError(409, "Only drafts can be submitted.");
      status = "submitted";
      stmts.push(
        db.prepare("UPDATE payments_received SET status = 'submitted', submitted_at = ?1, submitted_by = ?2, rejection_comment = NULL, updated_at = ?1 WHERE id = ?3").bind(now, user.id, id),
        notifyApproversStatement(db, { divisionId: div, title: `Payment ${money2} to approve`, body: `${user.name ?? user.email}: payment from ${p.client_name}.`, docType: "payment", docId: id, link, exceptUserId: user.id }),
      );
      break;
    case "approve":
    case "approve_now": {
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can approve.");
      if (action === "approve" && p.status !== "submitted") throw new DocError(409, "Only submitted payments can be approved.");
      if (action === "approve_now" && !["draft", "rejected", "submitted"].includes(p.status)) throw new DocError(409, "This payment is already decided.");
      // Allocations must still fit the open balances.
      const { results: allocs } = await db.prepare("SELECT invoice_id AS invoiceId, amount FROM payment_allocations WHERE payment_id = ?1").bind(id).all<{ invoiceId: number; amount: number }>();
      await checkPayment(db, { ...(p as unknown as PaymentInput), divisionId: p.division_id, clientId: p.client_id, bankAccountId: p.bank_account_id, chequeNumber: (p as unknown as { cheque_number: string }).cheque_number, chequeDate: p.cheque_date, allocations: allocs }, id);
      const n = p.number ? null : await allocateNumber(db, div, "payment", numberingYear(p.payment_date));
      const number = p.number ?? n!.number;
      const chequeStatus = p.method === "cheque" ? "pending" : "cleared";
      status = "approved";
      if (action === "approve_now" && p.status !== "submitted") stmts.push(approvalActionStatement(db, { divisionId: div, docType: "payment", docId: id, action: "submit", userId: user.id }));
      stmts.push(
        db
          .prepare(
            `UPDATE payments_received SET status = 'approved', number = ?1, number_year = COALESCE(?2, number_year), number_seq = COALESCE(?3, number_seq), cheque_status = ?4,
               approved_at = ?5, approved_by = ?6, submitted_at = COALESCE(submitted_at, ?5), submitted_by = COALESCE(submitted_by, ?6), updated_at = ?5 WHERE id = ?7`,
          )
          .bind(number, n?.year ?? null, n?.seq ?? null, chequeStatus, now, user.id, id),
        refreshInvoicesStatement(db, id),
        closeRequestsStatement(db, "payment", id),
        notifyUserStatement(db, { userId: p.submitted_by, divisionId: div, kind: "approved", title: `Payment ${number} approved`, body: `${money2} from ${p.client_name}`, docType: "payment", docId: id, link, exceptUserId: user.id }),
      );
      if (chequeStatus === "cleared") stmts.push(bankTxnStatement(db, { ...p, number }, p.client_name, user.id));
      break;
    }
    case "reject":
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can reject.");
      if (p.status !== "submitted") throw new DocError(409, "Only submitted payments can be rejected.");
      if (!comment) throw new DocError(400, "Write why the payment is rejected.");
      status = "rejected";
      stmts.push(
        db.prepare("UPDATE payments_received SET status = 'rejected', rejection_comment = ?1, updated_at = ?2 WHERE id = ?3").bind(comment, now, id),
        closeRequestsStatement(db, "payment", id),
        notifyUserStatement(db, { userId: p.submitted_by, divisionId: div, kind: "rejected", title: `Payment ${label} rejected`, body: comment, docType: "payment", docId: id, link, exceptUserId: user.id }),
      );
      break;
    case "recall":
      if (!editor || p.status !== "submitted") throw new DocError(409, "Only submitted payments can be recalled.");
      status = "draft";
      stmts.push(db.prepare("UPDATE payments_received SET status = 'draft', updated_at = ?1 WHERE id = ?2").bind(now, id), closeRequestsStatement(db, "payment", id));
      break;
    case "clear":
    case "bounce":
      if (!(editor || approver)) throw new DocError(403, "You cannot change this payment.");
      if (p.status !== "approved" || p.cheque_status !== "pending") throw new DocError(409, "Only pending cheques can be cleared or marked as bounced.");
      if (action === "clear") {
        stmts.push(db.prepare("UPDATE payments_received SET cheque_status = 'cleared', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id), bankTxnStatement(db, p, p.client_name, user.id));
      } else {
        stmts.push(db.prepare("UPDATE payments_received SET cheque_status = 'bounced', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id), refreshInvoicesStatement(db, id));
      }
      break;
    case "cancel":
      if (p.status === "cancelled") throw new DocError(409, "Already cancelled.");
      if (p.status === "approved" ? !approver : !editor) throw new DocError(403, "Only an approver can cancel an approved payment.");
      status = "cancelled";
      stmts.push(
        db.prepare("UPDATE payments_received SET status = 'cancelled', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id),
        refreshInvoicesStatement(db, id),
        db.prepare("UPDATE bank_transactions SET status = 'cancelled', updated_at = ?1 WHERE source_type = 'payment' AND source_id = ?2").bind(now, id),
        closeRequestsStatement(db, "payment", id),
      );
      break;
  }
  if (["submit", "approve", "approve_now", "reject", "recall"].includes(action)) {
    stmts.push(approvalActionStatement(db, { divisionId: div, docType: "payment", docId: id, action: action === "approve_now" ? "approve" : action, userId: user.id, comment }));
  }
  const words: Record<string, string> = { submit: "Submitted for approval", approve: "Approved", approve_now: "Approved", reject: "Rejected", recall: "Recalled", cancel: "Cancelled", clear: "Cheque cleared", bounce: "Cheque bounced" };
  stmts.push(auditStatement(db, { userId: user.id, divisionId: div, entityType: "payment", entityId: id, action: action === "approve_now" ? "approve" : action, summary: `${words[action]}${comment ? `: ${comment}` : ""}` }));
  await db.batch(stmts);
  return c.json({ ok: true, status });
});
