import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { documents } from "../../src/worker/routes/documents";
import { approvals } from "../../src/worker/routes/approvals";
import { money } from "../../src/worker/routes/money";
import { expenses } from "../../src/worker/routes/expenses";
import { amc } from "../../src/worker/routes/amc";
import { profit } from "../../src/worker/routes/profit";
import { addMonths, amcSchedule, periodLabel } from "../../src/shared/purchasing";
import { DocError } from "../../src/worker/lib/documents";
import { createD1 } from "./sqlite-adapter";

const owner: CurrentUser = {
  id: 1,
  email: "owner@example.com",
  name: "Owner",
  isSuperAdmin: true, isAdmin: false,
  defaultDivisionId: null,
  hasPassword: true,
  mustChangePassword: false,
  permissions: {},
  approverDivisionIds: [],
};

export function setupPhase3(extra: (app: Hono<AppEnv>) => void = () => {}) {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
    INSERT INTO divisions (id, slug, name, legal_name) VALUES (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
    INSERT INTO projects (id, division_id, client_id, seq, code, description, type) VALUES (1, 2, 1, 4, '10357-4', 'AMC VENDOME 2026', 'amc');
    INSERT INTO products (id, code, description, unit, selling_price, cost_price, stock_qty_milli) VALUES (1, 'TCCA-50', 'TCCA tablet 50 kg', 'DRUM', 150000, 95000, 0);
    INSERT INTO suppliers (id, code, name) VALUES (1, '5328', 'Keeton Trading'), (2, '5400', 'Other Supplier');
    INSERT INTO supplier_contacts (id, supplier_id, name, email, is_primary) VALUES (1, 1, 'Habton Haileselassie', 'h@keeton.example', 1);
    INSERT INTO exchange_rates (currency, rate_micros, effective_date) VALUES ('EUR', 4000000, '2026-01-01');
    INSERT INTO bank_accounts (id, division_id, kind, bank_name, account_name, currency, opening_balance) VALUES (1, 2, 'bank', 'QNB', 'EQ Technical', 'QAR', 10000000), (2, 2, 'cash', 'Cash', 'Petty cash', 'QAR', 50000);
  `);
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", owner);
    await next();
  });
  app.route("/docs", documents);
  app.route("/", approvals);
  app.route("/", money);
  app.route("/", expenses);
  app.route("/", amc);
  app.route("/", profit);
  extra(app);
  app.onError((err, c) =>
    err instanceof DocError
      ? c.json({ error: err.message }, err.status)
      : c.json({ error: String(err) }, 500),
  );
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(
      path,
      {
        method,
        headers: { "Content-Type": "application/json" },
        body: json === undefined ? undefined : JSON.stringify(json),
      },
      { DB: d1 } as never,
    );
    return {
      status: res.status,
      body: (await res.json()) as Record<string, unknown> & {
        id?: number;
        error?: string;
      },
    };
  };
  return { raw, call };
}

const line = {
  productId: 1,
  code: "WEEK - 4",
  description: "TRICHLOROISOCYANURIC ACID (TCCA) TABLET 50 KG",
  unit: "DRUM",
  qtyMilli: 2000,
  unitPrice: 0,
  discountBp: 0,
};

describe("RFQ → supplier PO → goods receipt", () => {
  it("records the reply, makes the PO from it and puts received goods into stock", async () => {
    const { call, raw } = setupPhase3();
    const rfqBody = {
      divisionId: 2,
      supplierId: 1,
      supplierContactId: 1,
      projectId: 1,
      docDate: "2026-11-18",
      currency: "QAR",
      lines: [
        line,
        { ...line, productId: null, code: null, description: "Transport" },
      ],
    };
    expect(
      (await call("POST", "/docs/rfq", { ...rfqBody, supplierContactId: 99 }))
        .status,
    ).toBe(400); // contact of no supplier
    const rfq = await call("POST", "/docs/rfq", rfqBody);
    expect(rfq.status).toBe(201);
    const rfqId = rfq.body.id!;
    const lines = raw
      .prepare("SELECT id FROM rfq_lines WHERE rfq_id = ? ORDER BY position")
      .all(rfqId) as { id: number }[];
    // No reply on a draft; then approve (numbered) and record the supplier's prices.
    expect(
      (
        await call("POST", `/docs/rfq/${rfqId}/reply`, {
          replyReceivedDate: "2026-11-19",
          lines: [{ id: lines[0]!.id, quotedUnitPrice: 95000 }],
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await call("POST", `/docs/rfq/${rfqId}/action`, {
          action: "approve_now",
        })
      ).body.status,
    ).toBe("approved");
    expect(
      (
        await call(
          "GET",
          `/docs/supplier_po/prefill?source=rfq&sourceId=${rfqId}`,
        )
      ).status,
    ).toBe(409); // no reply yet
    const reply = await call("POST", `/docs/rfq/${rfqId}/reply`, {
      replyReceivedDate: "2026-11-19",
      replyReference: "Q-778",
      lines: [
        { id: lines[0]!.id, quotedUnitPrice: 95000, quotedLeadTime: "1 week" },
        { id: lines[1]!.id, quotedUnitPrice: null },
      ],
    });
    expect(reply.status).toBe(200);
    const listed = await call("GET", "/docs/rfq?view=replied");
    expect((listed.body.rows as { clientName: string }[])[0]?.clientName).toBe(
      "Keeton Trading",
    );

    // PO prefilled from the reply: only quoted lines, quoted prices, linked to the RFQ.
    const pre = (
      await call(
        "GET",
        `/docs/supplier_po/prefill?source=rfq&sourceId=${rfqId}`,
      )
    ).body as Record<string, unknown> & {
      lines: { unitPrice: number }[];
      links: { rfqId: number };
    };
    expect(pre.supplierId).toBe(1);
    expect(pre.supplierContactId).toBe(1);
    expect(pre.lines.map((l) => l.unitPrice)).toEqual([95000]);
    expect(pre.links).toEqual({ rfqId });
    const poBody = {
      divisionId: 2,
      supplierId: 1,
      supplierContactId: 1,
      projectId: 1,
      docDate: "2026-11-18",
      currency: "QAR",
      deliveryText: "YOUR STORES - DOHA QATAR.",
      goodsText: "IMMEDIATE",
      paymentText: "CASH",
      lines: pre.lines,
    };
    expect(
      (
        await call("POST", "/docs/supplier_po", {
          ...poBody,
          supplierId: 2,
          supplierContactId: null,
          links: pre.links,
        })
      ).status,
    ).toBe(400); // RFQ of another supplier
    const po = await call("POST", "/docs/supplier_po", {
      ...poBody,
      links: pre.links,
    });
    expect(po.status).toBe(201);
    const poId = po.body.id!;
    expect(
      raw
        .prepare(
          "SELECT total, rfq_id AS r, delivery_text AS d FROM supplier_purchase_orders WHERE id = ?",
        )
        .get(poId),
    ).toEqual({ total: 190000, r: rfqId, d: "YOUR STORES - DOHA QATAR." });
    expect(
      (await call("POST", `/docs/rfq/${rfqId}/action`, { action: "cancel" }))
        .status,
    ).toBe(409); // used by the PO

    // Goods: not before approval, partial, not more than ordered, then the rest.
    const poLine = (
      raw
        .prepare("SELECT id FROM supplier_po_lines WHERE supplier_po_id = ?")
        .get(poId) as { id: number }
    ).id;
    expect(
      (
        await call("POST", `/docs/supplier_po/${poId}/receive`, {
          receiptDate: "2026-11-20",
          lines: [{ id: poLine, qtyMilli: 1000 }],
        })
      ).status,
    ).toBe(409);
    await call("POST", `/docs/supplier_po/${poId}/action`, {
      action: "approve_now",
    });
    expect(
      (
        await call("POST", `/docs/supplier_po/${poId}/receive`, {
          receiptDate: "2026-11-20",
          lines: [{ id: poLine, qtyMilli: 1000 }],
        })
      ).status,
    ).toBe(201);
    expect(
      raw
        .prepare(
          "SELECT receipt_status AS s FROM supplier_purchase_orders WHERE id = ?",
        )
        .get(poId),
    ).toEqual({ s: "partially_received" });
    expect(
      (
        await call("POST", `/docs/supplier_po/${poId}/receive`, {
          receiptDate: "2026-11-21",
          lines: [{ id: poLine, qtyMilli: 1500 }],
        })
      ).status,
    ).toBe(400);
    await call("POST", `/docs/supplier_po/${poId}/receive`, {
      receiptDate: "2026-11-21",
      lines: [{ id: poLine, qtyMilli: 1000 }],
    });
    expect(
      raw
        .prepare(
          "SELECT receipt_status AS s FROM supplier_purchase_orders WHERE id = ?",
        )
        .get(poId),
    ).toEqual({ s: "received" });
    expect(
      raw
        .prepare("SELECT stock_qty_milli AS q FROM products WHERE id = 1")
        .get(),
    ).toEqual({ q: 2000 });
    expect(
      raw
        .prepare(
          "SELECT COUNT(*) AS n, SUM(qty_milli) AS q FROM stock_movements WHERE reason = 'supplier_po_receipt'",
        )
        .get(),
    ).toEqual({ n: 2, q: 2000 });
    expect(
      (await call("POST", `/docs/supplier_po/${poId}/revise`)).status,
    ).toBe(409); // goods already received
    expect(
      (
        await call("POST", `/docs/supplier_po/${poId}/action`, {
          action: "cancel",
        })
      ).status,
    ).toBe(409);

    // Record page and pending approvals read the supplier.
    const page = (await call("GET", `/docs/supplier_po/${poId}`)).body as {
      doc: Record<string, unknown>;
      related: Record<string, unknown[]>;
    };
    expect(page.doc.client_name).toBe("Keeton Trading");
    expect(page.doc.client_code).toBe("5328");
    expect(page.doc.party_id).toBe(1);
    expect(page.related.receipts).toHaveLength(2);
  });

  it("makes an RFQ from an estimate's items", async () => {
    const { call } = setupPhase3();
    const est = await call("POST", "/docs/estimate", {
      divisionId: 2,
      clientId: 1,
      projectId: 1,
      docDate: "2026-11-18",
      currency: "QAR",
      lines: [{ ...line, unitPrice: 150000, unitCost: 95000 }],
    });
    await call("POST", `/docs/estimate/${est.body.id}/action`, {
      action: "approve_now",
    });
    const pre = (
      await call(
        "GET",
        `/docs/rfq/prefill?source=estimate&sourceId=${est.body.id}`,
      )
    ).body as {
      projectId: number;
      lines: { unitPrice: number; description: string }[];
      supplierId?: number;
    };
    expect(pre.projectId).toBe(1);
    expect(pre.supplierId).toBeUndefined();
    expect(pre.lines).toHaveLength(1);
    expect(pre.lines[0]!.unitPrice).toBe(0);
  });
});

describe("expenses", () => {
  const exp = { projectId: 1, expenseDate: "2026-11-25", category: "Transport", description: "Truck to site", amount: 30000, currency: "QAR", method: "cash", bankAccountId: 2 };
  const balance = (raw: ReturnType<typeof setupPhase3>["raw"], acc: number) =>
    (raw.prepare("SELECT COALESCE(SUM(amount), 0) AS s FROM bank_transactions WHERE bank_account_id = ? AND status = 'posted'").get(acc) as { s: number }).s;

  it("checks the account, numbers at approval and takes the money out", async () => {
    const { call, raw } = setupPhase3();
    expect((await call("POST", "/expenses", { ...exp, bankAccountId: 1 })).status).toBe(400); // cash from a bank account
    expect((await call("POST", "/expenses", { ...exp, projectId: undefined })).status).toBe(400); // project required
    const e = await call("POST", "/expenses", exp);
    expect(e.status).toBe(201);
    expect(raw.prepare("SELECT division_id AS d, status FROM expenses WHERE id = ?").get(e.body.id!)).toEqual({ d: 2, status: "draft" });
    expect((await call("POST", `/expenses/${e.body.id}/action`, { action: "submit" })).status).toBe(200);
    expect(((await call("GET", "/approvals")).body.rows as { docType: string }[]).map((r) => r.docType)).toEqual(["expense"]);
    expect((await call("POST", `/expenses/${e.body.id}/action`, { action: "approve" })).body.status).toBe("approved");
    expect(raw.prepare("SELECT number FROM expenses WHERE id = ?").get(e.body.id!)).toEqual({ number: "26-001" });
    expect(balance(raw, 2)).toBe(-30000);
    // Cancel crosses out the bank entry.
    await call("POST", `/expenses/${e.body.id}/action`, { action: "cancel" });
    expect(balance(raw, 2)).toBe(0);
  });

  it("keeps Month and Activity, changes Payment after approval and locks once paid (#1140)", async () => {
    const { call, raw } = setupPhase3();
    const id = (await call("POST", "/expenses", { ...exp, expenseMonth: "December", activity: "MEP" })).body.id!;
    expect(raw.prepare("SELECT expense_month AS m, activity AS a, payment_status AS p FROM expenses WHERE id = ?").get(id)).toEqual({ m: "December", a: "MEP", p: "pending" });
    // A draft cannot be locked; an approved but pending one neither.
    expect((await call("PUT", `/expenses/${id}/lock`, { locked: true })).status).toBe(409);
    await call("POST", `/expenses/${id}/action`, { action: "approve_now" });
    expect((await call("PUT", `/expenses/${id}/lock`, { locked: true })).status).toBe(409);
    expect((await call("PUT", `/expenses/${id}/payment`, { paymentStatus: "paid" })).status).toBe(200);
    expect((await call("PUT", `/expenses/${id}/lock`, { locked: true })).status).toBe(200);
    // Locked: no payment change, no action, no CE number.
    expect((await call("PUT", `/expenses/${id}/payment`, { paymentStatus: "pending" })).status).toBe(409);
    expect((await call("POST", `/expenses/${id}/action`, { action: "cancel" })).status).toBe(409);
    expect((await call("POST", "/expenses/ce", { ids: [id], ceNumber: "2641-26" })).status).toBe(409);
    expect((await call("PUT", `/expenses/${id}/lock`, { locked: false })).status).toBe(200); // the owner is a Super Admin
    expect((await call("PUT", `/expenses/${id}/payment`, { paymentStatus: "bogus" })).status).toBe(400);
  });

  it("groups expenses under a typed CE number; drafts move, submitted ones stay (#1255, #1266)", async () => {
    const { call, raw } = setupPhase3();
    const ids: number[] = [];
    for (let i = 0; i < 4; i++) ids.push((await call("POST", "/expenses", exp)).body.id!);
    const yy = new Date().toISOString().slice(2, 4);
    const ceOf = (id: number) => (raw.prepare("SELECT ce_number AS c FROM expenses WHERE id = ?").get(id) as { c: string | null }).c;
    expect((await call("GET", "/expenses/ce/next")).body.ceNumber).toBe(`2641-${yy}`);
    expect((await call("POST", "/expenses/ce", { ids: ids.slice(0, 3), ceNumber: " " })).status).toBe(400); // no automatic number
    expect((await call("POST", "/expenses/ce", { ids: ids.slice(0, 3), ceNumber: "2650-26" })).body).toEqual({ ceNumber: "2650-26", count: 3 });
    expect((await call("GET", "/expenses/ce/next")).body.ceNumber).toBe(`2651-${yy}`);
    // Typing a number in use adds to that group; a whole group retyped is renamed.
    expect((await call("POST", "/expenses/ce", { ids: [ids[3]], ceNumber: "2650-26" })).body.count).toBe(1);
    expect((await call("POST", "/expenses/ce", { ids, ceNumber: "CE-A" })).body.count).toBe(4);
    expect(ids.map(ceOf)).toEqual(["CE-A", "CE-A", "CE-A", "CE-A"]);
    expect((await call("GET", "/expenses/ce/next")).body.ceNumber).toBe(`2641-${yy}`); // no digits: not counted
    // Once submitted, an expense keeps its group.
    expect((await call("POST", `/expenses/${ids[0]}/action`, { action: "submit" })).status).toBe(200);
    expect((await call("POST", "/expenses/ce", { ids: [ids[0]], ceNumber: "2700-26" })).status).toBe(409);
    expect(ceOf(ids[0]!)).toBe("CE-A");
    const list = (await call("GET", `/expenses?q=CE-A`)).body.rows as { id: number }[];
    expect(list.length).toBe(4);
  });

  it("posts cheques when cleared and counts payments on the supplier PO", async () => {
    const { call, raw } = setupPhase3();
    const po = await call("POST", "/docs/supplier_po", { divisionId: 2, supplierId: 1, projectId: 1, docDate: "2026-11-18", currency: "QAR", lines: [{ ...line, unitPrice: 95000 }] });
    const poId = po.body.id!;
    expect((await call("GET", `/expenses/prefill?supplierPoId=${poId}`)).status).toBe(409); // PO not approved
    await call("POST", `/docs/supplier_po/${poId}/action`, { action: "approve_now" });
    const pre = (await call("GET", `/expenses/prefill?supplierPoId=${poId}`)).body;
    expect(pre).toMatchObject({ supplierPoId: poId, supplierId: 1, projectId: 1, divisionId: 2, amount: 190000 });
    const body = { ...exp, category: "Materials", description: String(pre.description), supplierId: 1, supplierPoId: poId, amount: 100000, method: "cheque", bankAccountId: 1 };
    expect((await call("POST", "/expenses", body)).status).toBe(400); // cheque needs number and date
    const e = await call("POST", "/expenses", { ...body, chequeNumber: "000123", chequeDate: "2026-12-01" });
    await call("POST", `/expenses/${e.body.id}/action`, { action: "approve_now" });
    expect(raw.prepare("SELECT cheque_status AS c FROM expenses WHERE id = ?").get(e.body.id!)).toEqual({ c: "pending" });
    expect(balance(raw, 1)).toBe(0);
    expect(raw.prepare("SELECT amount_paid AS p FROM supplier_purchase_orders WHERE id = ?").get(poId)).toEqual({ p: 100000 });
    await call("POST", `/expenses/${e.body.id}/action`, { action: "clear" });
    expect(balance(raw, 1)).toBe(-100000);
    expect((await call("POST", `/docs/supplier_po/${poId}/action`, { action: "cancel" })).status).toBe(409); // paid
  });
});

describe("AMC schedule", () => {
  it("adds months safely and spreads visits over each period", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
    expect(amcSchedule("2026-01-01", "2026-12-31", "quarterly", 1).map((v) => v.date)).toEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"]);
    expect(amcSchedule("2026-01-01", "2026-12-31", "monthly", 1)).toHaveLength(12);
    expect(amcSchedule("2026-01-01", "2026-12-31", "twice_yearly", 2)).toEqual([
      { date: "2026-01-01", periodNo: 1 },
      { date: "2026-04-01", periodNo: 1 },
      { date: "2026-07-01", periodNo: 2 },
      { date: "2026-10-01", periodNo: 2 },
    ]);
    expect(amcSchedule("2026-03-01", "2027-02-28", "yearly", 1)).toEqual([{ date: "2026-03-01", periodNo: 1 }]);
    expect(amcSchedule("2026-03-01", "2026-01-01", "yearly", 1)).toEqual([]);
    expect(periodLabel("2026-01-01", "quarterly", 2)).toBe("01-04-26 to 30-06-26");
  });
});

describe("AMC contracts", () => {
  const contract = { projectId: 1, startDate: "2026-01-01", endDate: "2026-12-31", visitFrequency: "quarterly", visitsPerPeriod: "1", billingBasis: "per_period", valuePerUnit: 250000, currency: "QAR", renewalReminderDays: "30" };

  it("generates visits, invoices periods, keeps done visits when rescheduled and renews", async () => {
    const { call, raw } = setupPhase3();
    const a = await call("POST", "/amc", contract);
    expect(a.status).toBe(201);
    const id = a.body.id!;
    const visits = () => raw.prepare("SELECT id, scheduled_date AS d, status, period_no AS p, invoice_id AS inv FROM amc_visits WHERE contract_id = ? ORDER BY scheduled_date").all(id) as { id: number; d: string; status: string; p: number; inv: number | null }[];
    expect(visits().map((v) => v.d)).toEqual(["2026-01-01", "2026-04-01", "2026-07-01", "2026-10-01"]);
    const first = visits()[0]!;
    expect((await call("POST", `/amc/${id}/visits/${first.id}`, { action: "done" })).status).toBe(400); // date needed
    await call("POST", `/amc/${id}/visits/${first.id}`, { action: "done", doneDate: "2026-01-05", technician: "Ravi" });

    // Invoice the first two quarters: one draft AMC invoice with two lines.
    const inv = await call("POST", `/amc/${id}/invoice`, { periods: [1, 2] });
    expect(inv.status).toBe(201);
    expect(raw.prepare("SELECT type, amc_contract_id AS a, total, client_id AS c FROM invoices WHERE id = ?").get(inv.body.id!)).toEqual({ type: "amc", a: id, total: 500000, c: 1 });
    expect(visits().filter((v) => v.inv).length).toBe(2);
    expect((await call("POST", `/amc/${id}/invoice`, { periods: [2] })).status).toBe(409);

    // Monthly from now on: done and invoiced visits stay, the rest is rebuilt.
    await call("PUT", `/amc/${id}`, { ...contract, visitFrequency: "monthly" });
    const after = visits();
    expect(after.find((v) => v.id === first.id)?.status).toBe("done");
    expect(after).toHaveLength(12);

    // Cancelling the invoice frees the visits.
    await call("POST", `/docs/invoice/${inv.body.id}/action`, { action: "cancel" });
    expect(visits().filter((v) => v.inv).length).toBe(0);

    // Renewal: next year, same terms; the old one is marked renewed.
    const ren = await call("POST", `/amc/${id}/renew`);
    expect(raw.prepare("SELECT start_date AS s, end_date AS e, status FROM amc_contracts WHERE id = ?").get(ren.body.id!)).toEqual({ s: "2027-01-01", e: "2027-12-31", status: "active" });
    expect(raw.prepare("SELECT status FROM amc_contracts WHERE id = ?").get(id)).toEqual({ status: "renewed" });
  });

  it("invoices done visits on per-visit contracts and lists renewals due", async () => {
    const { call, raw } = setupPhase3();
    const soon = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
    const a = await call("POST", "/amc", { ...contract, billingBasis: "per_visit", startDate: addMonths(soon, -11), endDate: soon });
    const id = a.body.id!;
    const v = raw.prepare("SELECT id FROM amc_visits WHERE contract_id = ? ORDER BY scheduled_date").all(id) as { id: number }[];
    expect((await call("POST", `/amc/${id}/invoice`, { visitIds: [v[0]!.id] })).status).toBe(409); // not done yet
    await call("POST", `/amc/${id}/visits/${v[0]!.id}`, { action: "done", doneDate: addMonths(soon, -11) });
    const inv = await call("POST", `/amc/${id}/invoice`, { visitIds: [v[0]!.id] });
    expect(raw.prepare("SELECT total FROM invoices WHERE id = ?").get(inv.body.id!)).toEqual({ total: 250000 });
    const rem = (await call("GET", "/amc/reminders")).body as { renewals: { id: number; daysLeft: number }[]; lateVisits: unknown[] };
    expect(rem.renewals.map((r) => r.id)).toEqual([id]); // ends within 30 days of today
    expect(rem.lateVisits.length).toBeGreaterThan(0);
  });
});

describe("project profit", () => {
  it("counts invoices before VAT, POs, expenses not on a PO and delivered stock not bought for the project", async () => {
    const { call, raw } = setupPhase3();
    raw.exec(`
      INSERT INTO products (id, code, description, unit, cost_price, cost_currency) VALUES (2, 'PUMP', 'Pump', 'PCS', 10000, 'EUR');
      INSERT INTO invoices (division_id, project_id, client_id, doc_date, status, total, vat_amount) VALUES (2, 1, 1, '2026-03-01', 'approved', 1050000, 50000);
      INSERT INTO invoices (division_id, project_id, client_id, doc_date, status, total, vat_amount) VALUES (2, 1, 1, '2026-03-02', 'draft', 999999, 0);
      INSERT INTO invoices (division_id, project_id, client_id, doc_date, status, total, vat_amount, is_latest_revision) VALUES (2, 1, 1, '2026-03-02', 'approved', 999999, 0, 0);
      INSERT INTO supplier_purchase_orders (id, division_id, project_id, supplier_id, doc_date, status, currency, exchange_rate_micros, total, vat_amount) VALUES (1, 2, 1, 1, '2026-02-01', 'approved', 'EUR', 4000000, 50000, 0);
      INSERT INTO supplier_po_lines (supplier_po_id, product_id, description, qty_milli, unit_price, line_total) VALUES (1, 1, 'TCCA', 1000, 50000, 50000);
      INSERT INTO expenses (division_id, project_id, expense_date, category, description, amount, method, status) VALUES (2, 1, '2026-02-02', 'Transport', 'Truck', 30000, 'cash', 'approved');
      INSERT INTO expenses (division_id, project_id, supplier_po_id, expense_date, category, description, amount, method, status) VALUES (2, 1, 1, '2026-02-03', 'Materials', 'Pays the PO', 200000, 'transfer', 'approved');
      INSERT INTO delivery_notes (id, division_id, project_id, client_id, doc_date, status) VALUES (1, 2, 1, 1, '2026-03-01', 'approved');
      INSERT INTO delivery_note_lines (delivery_note_id, product_id, description, qty_milli) VALUES (1, 1, 'TCCA (bought on the PO)', 1000), (1, 2, 'Pump from stock', 2000);
    `);
    const r = (await call("GET", "/reports/profit?groupBy=project")).body as { rows: Record<string, unknown>[]; totals: Record<string, unknown> };
    // Revenue 10,000.00; PO EUR 500 = 2,000.00; expense 300.00; 2 pumps × EUR 100 = 800.00.
    expect(r.rows).toEqual([expect.objectContaining({ id: 1, revenue: 1000000, purchases: 200000, expenses: 30000, goods: 80000, cost: 310000, profit: 690000, marginBp: 6900 })]);
    expect(r.totals).toMatchObject({ profit: 690000 });
    expect(((await call("GET", "/reports/profit?groupBy=division&from=2026-03-01")).body as { rows: { purchases: number; revenue: number }[] }).rows[0]).toMatchObject({ purchases: 0, revenue: 1000000 });
  });
});
