import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { documents } from "../../src/worker/routes/documents";
import { approvals } from "../../src/worker/routes/approvals";
import { money } from "../../src/worker/routes/money";
import { expenses } from "../../src/worker/routes/expenses";
import { DocError } from "../../src/worker/lib/documents";
import { createD1 } from "./sqlite-adapter";

const owner: CurrentUser = {
  id: 1,
  email: "owner@example.com",
  name: "Owner",
  isSuperAdmin: true,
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
