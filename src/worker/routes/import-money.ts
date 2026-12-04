/**
 * Import of historical invoices and payments (SPEC §10, Phase 2). Called by the import wizard API in
 * import.ts for one chunk of rows at a time. Statements are collected in `writes` and run in one batch,
 * so a chunk is saved completely or not at all.
 *
 * Rows inserted in the batch are found again by a temporary token (pdf_key / attachment_key), because
 * last_insert_rowid() changes after every insert of the batch. The last statement clears the token.
 */
import { nameKey, normalizeHeader } from "../../shared/import";

type Val = string | number | boolean | null;
type Data = Record<string, Val>;
type Row = { line: number; data: Data };
export type ImportResult = { line: number; status: "new" | "updated" | "unchanged" | "skipped" | "error"; message?: string; warning?: string };

const inList = (n: number, start = 1) => Array.from({ length: n }, (_, i) => `?${i + start}`).join(", ");
const DOC_NUMBER = /^(\d{2})-(\d+)$/;
const str = (v: Val | undefined) => (v === null || v === undefined ? "" : String(v).trim());
const FX = (cur: string) => `COALESCE((SELECT rate_micros FROM exchange_rates r WHERE r.currency = ${cur} ORDER BY effective_date DESC, id DESC LIMIT 1), 1000000)`;

interface Division {
  id: number;
  slug: string;
  name: string;
  legalName: string;
}

async function lookups(db: D1Database, rows: Row[]) {
  const codes = [...new Set(rows.map((r) => str(r.data.clientCode)).filter(Boolean))];
  const [cl, divs] = await db.batch([
    db.prepare(`SELECT id, code, name FROM clients WHERE status <> 'deleted' AND code IN (${inList(codes.length || 1)})`).bind(...(codes.length ? codes : [""])),
    db.prepare("SELECT id, slug, name, legal_name AS legalName FROM divisions"),
  ]);
  const clients = new Map(((cl?.results ?? []) as { id: number; code: string; name: string }[]).map((c) => [c.code, c]));
  const divRows = (divs?.results ?? []) as Division[];
  const findDivision = (ref: string) => {
    const n = normalizeHeader(ref);
    return divRows.find((d) => [d.slug, d.name, d.legalName].some((x) => normalizeHeader(x) === n)) ?? divRows.find((d) => normalizeHeader(d.name).includes(n) || n.includes(normalizeHeader(d.name)));
  };
  const divisionError = (ref: string) => (ref ? `Unknown division "${ref}". Use one of: ${divRows.map((d) => d.name).join(", ")}.` : "Division is empty.");
  return { clients, findDivision, divisionError };
}

/** Keeps the numbering after the highest imported number of each division / year. */
function sequenceStatements(db: D1Database, docType: "invoice" | "payment", used: Map<string, { divisionId: number; year: number; next: number; padding: number }>) {
  return [...used.values()].map((u) =>
    db
      .prepare(
        `INSERT INTO number_sequences (division_id, doc_type, year, next_number, padding) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (division_id, doc_type, year) DO UPDATE SET next_number = MAX(next_number, excluded.next_number), updated_at = (unixepoch() * 1000)`,
      )
      .bind(u.divisionId, docType, u.year, u.next, u.padding),
  );
}

function noteNumber(used: Map<string, { divisionId: number; year: number; next: number; padding: number }>, divisionId: number, number: string) {
  const m = DOC_NUMBER.exec(number)!;
  const year = 2000 + Number(m[1]);
  const seq = Number(m[2]);
  const k = `${divisionId}|${year}`;
  const cur = used.get(k);
  if (!cur || cur.next <= seq) used.set(k, { divisionId, year, next: seq + 1, padding: Math.max(cur?.padding ?? 0, m[2]!.length) });
  return { year, seq };
}

const paymentStatusSql = (paid: string) => `CASE WHEN total - ${paid} <= 0 THEN 'paid' WHEN ${paid} > 0 THEN 'partially_paid' ELSE 'unpaid' END`;

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export async function importInvoices(db: D1Database, rows: Row[], mode: "skip" | "update", userId: number, fileName: string, batchId: number, results: ImportResult[], writes: D1PreparedStatement[]) {
  const ok = (line: number, status: ImportResult["status"], warning?: string) => results.push({ line, status, ...(warning ? { warning } : {}) });
  const fail = (line: number, message: string) => results.push({ line, status: "error", message });
  const { clients, findDivision, divisionError } = await lookups(db, rows);
  const numbers = [...new Set(rows.map((r) => str(r.data.number)).filter(Boolean))];
  const clientIds = [...clients.values()].map((c) => c.id);
  const [inv, proj] = await db.batch([
    db.prepare(`SELECT id, division_id, number, internal_notes, amount_paid FROM invoices WHERE is_latest_revision = 1 AND number IN (${inList(numbers.length || 1)})`).bind(...(numbers.length ? numbers : [""])),
    db.prepare(`SELECT id, client_id, code FROM projects WHERE client_id IN (${inList(clientIds.length || 1)})`).bind(...(clientIds.length ? clientIds : [0])),
  ]);
  const existing = new Map(((inv?.results ?? []) as { id: number; division_id: number; number: string; internal_notes: string | null; amount_paid: number }[]).map((r) => [`${r.division_id}|${r.number}`, r]));
  const projects = new Map(((proj?.results ?? []) as { id: number; client_id: number; code: string }[]).map((p) => [p.code, p]));
  const used = new Map<string, { divisionId: number; year: number; next: number; padding: number }>();
  const seen = new Set<string>();

  for (const { line, data } of rows) {
    const number = str(data.number);
    if (!DOC_NUMBER.test(number)) {
      fail(line, number ? `Invoice number ${number} must look like 25-123.` : "Invoice number is empty.");
      continue;
    }
    const client = clients.get(str(data.clientCode));
    if (!client) {
      fail(line, data.clientCode ? `No client with code ${data.clientCode}. Import clients first.` : "Client code is empty.");
      continue;
    }
    const div = findDivision(str(data.division));
    if (!div) {
      fail(line, divisionError(str(data.division)));
      continue;
    }
    const docDate = str(data.docDate);
    if (!docDate) {
      fail(line, "Invoice date is empty.");
      continue;
    }
    const total = Number(data.total);
    if (!Number.isFinite(total) || data.total === null || data.total === undefined) {
      fail(line, "Invoice total is empty.");
      continue;
    }
    const key = `${div.id}|${number}`;
    if (seen.has(key)) {
      fail(line, `Invoice ${number} appears twice for ${div.name}.`);
      continue;
    }
    seen.add(key);
    const warnings: string[] = [];
    let projectId: number | null = null;
    const pc = str(data.projectCode);
    if (pc) {
      const p = projects.get(pc);
      if (p && p.client_id === client.id) projectId = p.id;
      else warnings.push(`Project ${pc} not found for client ${client.code}: left empty`);
    }
    const vat = Number(data.vatAmount ?? 0);
    const retention = Number(data.retentionAmount ?? 0);
    const net = total - vat + retention;
    const vatBp = net > 0 && vat > 0 ? Math.round((vat * 10000) / net) : 0;
    const subject = str(data.subject) || null;
    const description = subject ?? `Invoice ${number}`;
    const po = str(data.clientPoNumber);
    const notes = po ? `Your PO no. ${po}` : null;
    const currency = str(data.currency) || "QAR";
    const type = str(data.type) || "final";
    const dueDate = str(data.dueDate) || null;
    const marker = `Imported from ${fileName}`;
    const old = existing.get(key);
    const { year, seq } = noteNumber(used, div.id, number);

    if (old) {
      if (mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      if (!old.internal_notes?.startsWith("Imported from")) {
        ok(line, "skipped", `Invoice ${number} was made in the CRM: not changed`);
        continue;
      }
      const paid = "amount_paid";
      writes.push(
        db
          .prepare(
            `UPDATE invoices SET client_id = ?1, project_id = ?2, doc_date = ?3, due_date = ?4, currency = ?5, type = ?6, subject = ?7, notes = ?8,
               subtotal = ?9, vat_bp = ?10, vat_amount = ?11, retention_amount = ?12, total = ?13, balance = ?13 - ${paid},
               payment_status = CASE WHEN ?13 - ${paid} <= 0 THEN 'paid' WHEN ${paid} > 0 THEN 'partially_paid' ELSE 'unpaid' END,
               updated_at = ?14, updated_by = ?15 WHERE id = ?16`,
          )
          .bind(client.id, projectId, docDate, dueDate, currency, type, subject, notes, net, vatBp, vat, retention, total, Date.now(), userId, old.id),
        db.prepare("UPDATE invoice_lines SET description = ?1, unit_price = ?2, line_total = ?2, updated_at = ?3, updated_by = ?4 WHERE invoice_id = ?5").bind(description, net, Date.now(), userId, old.id),
        db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'invoice', ?3, 'import', ?4)").bind(userId, div.id, old.id, `Updated from ${fileName}`),
      );
      ok(line, "updated", warnings.join("; ") || undefined);
      continue;
    }

    const token = `import:${batchId}:${line}:${crypto.randomUUID()}`;
    const idOf = `(SELECT id FROM invoices WHERE pdf_key = ?1)`;
    const now = Date.now();
    writes.push(
      db
        .prepare(
          `INSERT INTO invoices (division_id, client_id, project_id, number, number_year, number_seq, revision, is_latest_revision, status, doc_date, due_date,
             currency, exchange_rate_micros, type, subject, notes, internal_notes, subtotal, vat_bp, vat_amount, retention_amount, total,
             amount_paid, balance, payment_status, approved_at, approved_by, pdf_key, created_by, updated_by)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, 1, 'approved', ?7, ?8, ?9, ${FX("?9")}, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18,
             0, ?18, CASE WHEN ?18 <= 0 THEN 'paid' ELSE 'unpaid' END, ?19, ?20, ?21, ?20, ?20)`,
        )
        .bind(div.id, client.id, projectId, number, year, seq, docDate, dueDate, currency, type, subject, notes, marker, net, vatBp, vat, retention, total, now, userId, token),
      db
        .prepare(
          `INSERT INTO invoice_lines (invoice_id, position, description, unit, qty_milli, unit_price, line_total, created_by, updated_by)
           VALUES (${idOf}, 0, ?2, 'LS', 1000, ?3, ?3, ?4, ?4)`,
        )
        .bind(token, description, net, userId),
      db.prepare(`INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?2, ?3, 'invoice', ${idOf}, 'import', ?4)`).bind(token, userId, div.id, `Imported invoice ${number} from ${fileName}`),
      db.prepare("UPDATE invoices SET revision_group_id = id, pdf_key = NULL WHERE pdf_key = ?1").bind(token),
    );
    ok(line, "new", warnings.join("; ") || undefined);
  }
  writes.push(...sequenceStatements(db, "invoice", used));
}

// ---------------------------------------------------------------------------
// Payments
// ---------------------------------------------------------------------------

interface Account {
  id: number;
  division_id: number;
  kind: string;
  bank_name: string;
  account_name: string;
  account_number: string | null;
  iban: string | null;
  currency: string;
  opening_date: string | null;
}

export async function importPayments(db: D1Database, rows: Row[], mode: "skip" | "update", userId: number, fileName: string, batchId: number, results: ImportResult[], writes: D1PreparedStatement[]) {
  const ok = (line: number, status: ImportResult["status"], warning?: string) => results.push({ line, status, ...(warning ? { warning } : {}) });
  const fail = (line: number, message: string) => results.push({ line, status: "error", message });
  const { clients, findDivision, divisionError } = await lookups(db, rows);
  const numbers = [...new Set(rows.map((r) => str(r.data.number)).filter(Boolean))];
  const clientIds = [...clients.values()].map((c) => c.id);
  const [pays, accs, invs] = await db.batch([
    db.prepare(`SELECT id, division_id, number FROM payments_received WHERE number IN (${inList(numbers.length || 1)})`).bind(...(numbers.length ? numbers : [""])),
    db.prepare("SELECT id, division_id, kind, bank_name, account_name, account_number, iban, currency, opening_date FROM bank_accounts WHERE status = 'active' ORDER BY kind, id"),
    db
      .prepare(`SELECT id, division_id, client_id, number, currency, balance FROM invoices WHERE is_latest_revision = 1 AND status = 'approved' AND client_id IN (${inList(clientIds.length || 1)})`)
      .bind(...(clientIds.length ? clientIds : [0])),
  ]);
  const existing = new Set(((pays?.results ?? []) as { division_id: number; number: string }[]).map((p) => `${p.division_id}|${p.number}`));
  const accounts = (accs?.results ?? []) as Account[];
  const invoices = (invs?.results ?? []) as { id: number; division_id: number; client_id: number; number: string; currency: string; balance: number }[];
  const balance = new Map(invoices.map((i) => [i.id, i.balance]));
  const used = new Map<string, { divisionId: number; year: number; next: number; padding: number }>();

  const findAccount = (divisionId: number, ref: string, method: string) => {
    const mine = accounts.filter((a) => a.division_id === divisionId);
    if (!ref) return mine.find((a) => a.kind === (method === "cash" ? "cash" : "bank"));
    const n = normalizeHeader(ref);
    const compact = ref.replace(/[\s-]/g, "").toLowerCase();
    return (
      mine.find((a) => [a.account_number, a.iban].some((x) => x && x.replace(/[\s-]/g, "").toLowerCase() === compact)) ??
      mine.find((a) => normalizeHeader(`${a.bank_name} ${a.account_name}`) === n || normalizeHeader(a.account_name) === n) ??
      mine.find((a) => normalizeHeader(a.bank_name) === n) ??
      mine.find((a) => nameKey(a.bank_name) === nameKey(ref))
    );
  };

  for (const { line, data } of rows) {
    const client = clients.get(str(data.clientCode));
    if (!client) {
      fail(line, data.clientCode ? `No client with code ${data.clientCode}. Import clients first.` : "Client code is empty.");
      continue;
    }
    const div = findDivision(str(data.division));
    if (!div) {
      fail(line, divisionError(str(data.division)));
      continue;
    }
    const paymentDate = str(data.paymentDate);
    const amount = Number(data.amount);
    if (!paymentDate) {
      fail(line, "Payment date is empty.");
      continue;
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      fail(line, "Amount must be more than 0.");
      continue;
    }
    const number = str(data.number) || null;
    if (number && !DOC_NUMBER.test(number)) {
      fail(line, `Receipt number ${number} must look like 25-123.`);
      continue;
    }
    if (number && existing.has(`${div.id}|${number}`)) {
      // Payments move money and invoice balances, so an existing one is never changed by an import.
      ok(line, "skipped", mode === "update" ? `Payment ${number} already exists: not changed` : undefined);
      continue;
    }
    const method = str(data.method) || "transfer";
    const currency = str(data.currency) || "QAR";
    const acc = findAccount(div.id, str(data.bank), method);
    if (!acc) {
      fail(line, data.bank ? `No active account "${data.bank}" in ${div.name}. Add it in Banks first.` : `${div.name} has no active ${method === "cash" ? "cash" : "bank"} account. Add one in Banks first.`);
      continue;
    }
    if (method === "cash" && acc.kind !== "cash") {
      fail(line, "Cash goes into a cash account.");
      continue;
    }
    if (acc.currency !== currency) {
      fail(line, `${acc.bank_name} is in ${acc.currency}, the payment is in ${currency}.`);
      continue;
    }
    const warnings: string[] = [];
    const allocations: { i: number; a: number }[] = [];
    let remaining = amount;
    const refs = str(data.invoiceNumbers)
      .split(/[,;/\s]+/)
      .map((x) => x.trim())
      .filter(Boolean);
    for (const ref of refs) {
      const inv = invoices.find((i) => i.number === ref && i.client_id === client.id && i.division_id === div.id);
      if (!inv) {
        warnings.push(`Invoice ${ref} not found for this client and division`);
        continue;
      }
      if (inv.currency !== currency) {
        warnings.push(`Invoice ${ref} is in ${inv.currency}`);
        continue;
      }
      const open = balance.get(inv.id) ?? 0;
      const a = Math.min(open, remaining);
      if (a <= 0) {
        warnings.push(remaining <= 0 ? `Nothing left for invoice ${ref}` : `Invoice ${ref} is already paid`);
        continue;
      }
      allocations.push({ i: inv.id, a });
      balance.set(inv.id, open - a);
      remaining -= a;
    }
    if (remaining > 0) warnings.push(refs.length ? `${(remaining / 100).toFixed(2)} not allocated` : "No invoice number: not allocated");
    if (number) {
      noteNumber(used, div.id, number);
      existing.add(`${div.id}|${number}`);
    }
    const num = number ? DOC_NUMBER.exec(number)! : null;
    const token = `import:${batchId}:${line}:${crypto.randomUUID()}`;
    const idOf = "(SELECT id FROM payments_received WHERE attachment_key = ?1)";
    const now = Date.now();
    writes.push(
      db
        .prepare(
          `INSERT INTO payments_received (division_id, client_id, number, number_year, number_seq, payment_date, method, cheque_number, cheque_date, cheque_bank, cheque_status,
             amount, currency, exchange_rate_micros, bank_account_id, reference, notes, status, approved_at, approved_by, attachment_key, created_by, updated_by)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'cleared', ?11, ?12, ${FX("?12")}, ?13, ?14, ?15, 'approved', ?16, ?17, ?18, ?17, ?17)`,
        )
        .bind(
          div.id,
          client.id,
          number,
          num ? 2000 + Number(num[1]) : null,
          num ? Number(num[2]) : null,
          paymentDate,
          method,
          str(data.chequeNumber) || null,
          str(data.chequeDate) || null,
          str(data.chequeBank) || null,
          amount,
          currency,
          acc.id,
          str(data.reference) || null,
          [str(data.notes), `Imported from ${fileName}`].filter(Boolean).join(" · "),
          now,
          userId,
          token,
        ),
    );
    if (allocations.length) {
      const ids = JSON.stringify(allocations.map((x) => x.i));
      const paid = `COALESCE((SELECT SUM(pa.amount) FROM payment_allocations pa JOIN payments_received p ON p.id = pa.payment_id
          WHERE pa.invoice_id = invoices.id AND p.status = 'approved' AND COALESCE(p.cheque_status, '') <> 'bounced'), 0)`;
      writes.push(
        db
          .prepare(
            `INSERT INTO payment_allocations (payment_id, invoice_id, amount, created_by, updated_by)
             SELECT ${idOf}, json_extract(j.value, '$.i'), json_extract(j.value, '$.a'), ?2, ?2 FROM json_each(?3) j`,
          )
          .bind(token, userId, JSON.stringify(allocations)),
        db
          .prepare(`UPDATE invoices SET amount_paid = ${paid}, balance = total - ${paid}, payment_status = ${paymentStatusSql(paid)}, updated_at = ?2 WHERE id IN (SELECT value FROM json_each(?1))`)
          .bind(ids, now),
      );
    }
    // Opening balances already include older money: only payments from the opening date move the balance.
    const txnDate = method === "cheque" ? str(data.chequeDate) || paymentDate : paymentDate;
    if (acc.opening_date && txnDate >= acc.opening_date) {
      writes.push(
        db
          .prepare(
            `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, source_id, description, reference, created_by, updated_by)
             VALUES (?2, ?3, ?4, ?5, 'payment', ${idOf}, ?6, ?7, ?8, ?8)`,
          )
          .bind(token, div.id, acc.id, txnDate, amount, `Payment ${number ?? ""} · ${client.name}`.replace("  ", " "), str(data.chequeNumber) || str(data.reference) || null, userId),
      );
    } else warnings.push("Before the account's opening date: bank balance not changed");
    writes.push(
      db.prepare(`INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?2, ?3, 'payment', ${idOf}, 'import', ?4)`).bind(token, userId, div.id, `Imported payment ${number ?? ""} from ${fileName}`.replace("  ", " ")),
      db.prepare("UPDATE payments_received SET attachment_key = NULL WHERE attachment_key = ?1").bind(token),
    );
    ok(line, "new", warnings.join("; ") || undefined);
  }
  writes.push(...sequenceStatements(db, "payment", used));
}
