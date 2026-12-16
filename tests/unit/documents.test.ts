import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { autoAllocate, computeTotals, lineTotal, marginBp, paymentStatus } from "../../src/shared/documents";
import { documents } from "../../src/worker/routes/documents";
import { approvals } from "../../src/worker/routes/approvals";
import { money } from "../../src/worker/routes/money";
import { DocError } from "../../src/worker/lib/documents";
import { createD1 } from "./sqlite-adapter";

describe("document totals", () => {
  it("multiplies quantity by price and applies the line discount", () => {
    expect(lineTotal({ qtyMilli: 2500, unitPrice: 190000, discountBp: 0 })).toBe(475000); // 2.5 × 1,900.00
    expect(lineTotal({ qtyMilli: 3000, unitPrice: 10000, discountBp: 1000 })).toBe(27000); // 3 × 100.00 − 10%
    expect(lineTotal({ qtyMilli: 1000, unitPrice: -50000, discountBp: 0 })).toBe(-50000); // deduction line
  });

  it("runs subtotal → discount → retention → VAT → total", () => {
    const t = computeTotals({
      lines: [
        { description: "A", unit: "PCS", qtyMilli: 2000, unitPrice: 500000, discountBp: 0, unitCost: 300000 },
        { description: "B", unit: "LS", qtyMilli: 1000, unitPrice: 100000, discountBp: 500, unitCost: 50000 },
      ],
      discountAmount: 45000,
      retentionBp: 1000,
      vatBp: 500,
    });
    expect(t.subtotal).toBe(1095000); // 10,000.00 + 950.00
    expect(t.net).toBe(1050000);
    expect(t.retentionAmount).toBe(105000); // 10% held
    expect(t.vatAmount).toBe(52500); // 5% on net
    expect(t.total).toBe(1050000 + 52500 - 105000);
    expect(t.expectedCost).toBe(650000);
    expect(marginBp(t.net, t.expectedCost)).toBe(3810); // 38.10%
  });

  it("derives payment status", () => {
    expect(paymentStatus(1000, 0, "2026-12-31", "2026-12-04")).toBe("unpaid");
    expect(paymentStatus(1000, 400, "2026-12-31", "2026-12-04")).toBe("partially_paid");
    expect(paymentStatus(1000, 400, "2026-11-30", "2026-12-04")).toBe("overdue");
    expect(paymentStatus(1000, 1000, "2026-11-30", "2026-12-04")).toBe("paid");
  });

  it("allocates a payment to the oldest invoices first", () => {
    const r = autoAllocate(1500, [
      { id: 1, balance: 1000 },
      { id: 2, balance: 0 },
      { id: 3, balance: 800 },
    ]);
    expect(r.allocations).toEqual([
      { invoiceId: 1, amount: 1000 },
      { invoiceId: 3, amount: 500 },
    ]);
    expect(r.unallocated).toBe(0);
    expect(autoAllocate(100, [{ id: 1, balance: 40 }]).unallocated).toBe(60);
  });
});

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
const staff: CurrentUser = { ...owner, id: 2, email: "staff@example.com", name: "Staff", isSuperAdmin: false };

function setup() {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1), (2, 'staff@example.com', 'Staff', 0);
    INSERT INTO divisions (id, slug, name, legal_name) VALUES (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
    INSERT INTO contacts (id, client_id, name, is_primary) VALUES (1, 1, 'Mr. Ali', 1);
    INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 2, 1, 4, '10357-4', 'AMC VENDOME 2026');
    INSERT INTO products (id, code, description, unit, selling_price, cost_price, stock_qty_milli) VALUES (1, 'RIE-100', 'Burner', 'PCS', 500000, 300000, 10000);
  `);
  let user = owner;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    await next();
  });
  app.route("/docs", documents);
  app.route("/", approvals);
  app.route("/", money);
  app.onError((err, c) => (err instanceof DocError ? c.json({ error: err.message }, err.status) : c.json({ error: String(err) }, 500)));
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) }, { DB: d1 } as never);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { id?: number; error?: string } };
  };
  return { raw, call, as: (u: CurrentUser) => (user = u) };
}

const estimate = {
  divisionId: 2,
  clientId: 1,
  projectId: 1,
  contactId: 1,
  docDate: "2026-12-04",
  currency: "QAR",
  discountAmount: 0,
  vatBp: 0,
  lines: [{ productId: 1, code: "RIE-100", description: "Burner", unit: "PCS", qtyMilli: 2000, unitPrice: 500000, discountBp: 0, unitCost: 300000 }],
};

describe("sales document workflow", () => {
  it("refuses a project of another division, so the PDF has the right letterhead (#908/#913)", async () => {
    const { call, raw } = setup();
    raw.exec(`INSERT INTO divisions (id, slug, name, legal_name) VALUES (3, 'carlen-pools', 'Carlen Pools', 'Carlen W.L.L.')`);
    const res = await call("POST", "/docs/invoice", { ...estimate, divisionId: 3, type: "final" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("The project belongs to another division.");
  });

  it("creates, submits, approves (numbers) and revises an estimate", async () => {
    const { call, raw, as } = setup();
    as(staff);
    const created = await call("POST", "/docs/estimate", estimate);
    expect(created.status).toBe(201);
    const id = created.body.id!;
    expect(raw.prepare("SELECT total, expected_cost AS c, number FROM estimates WHERE id = ?").get(id)).toEqual({ total: 1000000, c: 600000, number: null });

    expect((await call("POST", `/docs/estimate/${id}/action`, { action: "approve" })).status).toBe(403); // staff is no approver
    expect((await call("POST", `/docs/estimate/${id}/action`, { action: "submit" })).status).toBe(200);
    // The Super Admin is told (no approvers set for the division).
    expect(raw.prepare("SELECT user_id AS u, kind FROM notifications").all()).toEqual([{ u: 1, kind: "approval_request" }]);
    expect((await call("PUT", `/docs/estimate/${id}`, estimate)).status).toBe(409); // locked while submitted

    as(owner);
    expect(((await call("GET", "/approvals")).body.rows as unknown[]).length).toBe(1);
    expect((await call("POST", `/docs/estimate/${id}/action`, { action: "reject" })).status).toBe(400); // comment required
    const ok = await call("POST", `/docs/estimate/${id}/action`, { action: "approve" });
    expect(ok.body.status).toBe("approved");
    expect(raw.prepare("SELECT number, number_year AS y FROM estimates WHERE id = ?").get(id)).toEqual({ number: "26-001", y: 2026 });
    expect(raw.prepare("SELECT user_id AS u, kind FROM notifications WHERE kind = 'approved'").all()).toEqual([{ u: 2, kind: "approved" }]);

    // Editing an approved estimate makes REV. 1 with the same number.
    const rev = await call("POST", `/docs/estimate/${id}/revise`);
    expect(rev.status).toBe(201);
    const revId = rev.body.id!;
    expect(raw.prepare("SELECT number, revision, status, is_latest_revision AS l FROM estimates WHERE id = ?").get(revId)).toEqual({ number: "26-001", revision: 1, status: "draft", l: 1 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM estimate_lines WHERE estimate_id = ?").get(revId)).toEqual({ n: 1 });
    expect((await call("PUT", `/docs/estimate/${revId}`, { ...estimate, lines: [...estimate.lines, { description: "Labour", unit: "LS", qtyMilli: 1000, unitPrice: 150000 }] })).status).toBe(200);
    expect((await call("POST", `/docs/estimate/${revId}/action`, { action: "approve_now" })).body.status).toBe("approved");
    expect(raw.prepare("SELECT number, total FROM estimates WHERE id = ?").get(revId)).toEqual({ number: "26-001", total: 1150000 });

    const list = await call("GET", "/docs/estimate?view=open");
    expect(list.body.total).toBe(1); // only the latest revision is listed
    const detail = await call("GET", `/docs/estimate/${revId}`);
    expect((detail.body.revisions as unknown[]).length).toBe(2);
  });

  it("converts estimate → client PO → advance + final invoice → delivery note (stock out)", async () => {
    const { call, raw } = setup();
    const est = (await call("POST", "/docs/estimate", estimate)).body.id!;
    await call("POST", `/docs/estimate/${est}/action`, { action: "approve_now" });

    const poPrefill = (await call("GET", `/docs/client_po/prefill?source=estimate&sourceId=${est}`)).body;
    expect(poPrefill.total).toBe(1000000);
    const po = (await call("POST", "/docs/client_po", { ...estimate, lines: [], clientPoNumber: "PO-778", total: poPrefill.total, estimateId: est })).body.id!;
    await call("POST", `/docs/client_po/${po}/action`, { action: "approve_now" });
    expect(raw.prepare("SELECT status FROM estimates WHERE id = ?").get(est)).toEqual({ status: "accepted" });

    const adv = (await call("GET", `/docs/invoice/prefill?source=client_po&sourceId=${po}&invoiceType=advance&percentBp=3000`)).body as { lines: { unitPrice: number }[]; links: object };
    expect(adv.lines[0]!.unitPrice).toBe(300000);
    const advId = (await call("POST", "/docs/invoice", { ...estimate, type: "advance", lines: adv.lines, links: adv.links })).body.id!;
    await call("POST", `/docs/invoice/${advId}/action`, { action: "approve_now" });
    expect(raw.prepare("SELECT number, balance, client_po_id AS po, estimate_id AS e FROM invoices WHERE id = ?").get(advId)).toEqual({ number: "26-001", balance: 300000, po, e: est });

    const fin = (await call("GET", `/docs/invoice/prefill?source=client_po&sourceId=${po}&invoiceType=final`)).body as { lines: { unitPrice: number; description: string }[]; links: object };
    expect(fin.lines.map((l) => l.unitPrice)).toEqual([500000, -300000]);
    const finId = (await call("POST", "/docs/invoice", { ...estimate, type: "final", retentionBp: 1000, lines: fin.lines, links: fin.links })).body.id!;
    expect(raw.prepare("SELECT total, retention_amount AS r FROM invoices WHERE id = ?").get(finId)).toEqual({ total: 630000, r: 70000 });

    const dn = (await call("GET", `/docs/delivery_note/prefill?source=client_po&sourceId=${po}`)).body as { lines: { qtyMilli: number; unitPrice: number }[]; links: object };
    expect(dn.lines).toHaveLength(1);
    const dnId = (await call("POST", "/docs/delivery_note", { ...estimate, lines: dn.lines, links: dn.links })).body.id!;
    await call("POST", `/docs/delivery_note/${dnId}/action`, { action: "approve_now" });
    expect(raw.prepare("SELECT stock_qty_milli AS s FROM products WHERE id = 1").get()).toEqual({ s: 8000 });
    // Revise to 3 pcs and approve: stock follows the latest revision.
    const dn2 = (await call("POST", `/docs/delivery_note/${dnId}/revise`)).body.id!;
    await call("PUT", `/docs/delivery_note/${dn2}`, { ...estimate, lines: [{ ...estimate.lines[0], qtyMilli: 3000 }] });
    await call("POST", `/docs/delivery_note/${dn2}/action`, { action: "approve_now" });
    expect(raw.prepare("SELECT stock_qty_milli AS s FROM products WHERE id = 1").get()).toEqual({ s: 7000 });
    await call("POST", `/docs/delivery_note/${dn2}/action`, { action: "cancel" });
    expect(raw.prepare("SELECT stock_qty_milli AS s FROM products WHERE id = 1").get()).toEqual({ s: 10000 });
    expect(raw.prepare("SELECT SUM(qty_milli) AS s FROM stock_movements").get()).toEqual({ s: 0 });

    // The PO cannot be cancelled while invoices use it.
    expect((await call("POST", `/docs/client_po/${po}/action`, { action: "cancel" })).status).toBe(409);
  });
});

describe("payments and banks", () => {
  it("allocates payments to invoices, posts to the bank, and handles cheques", async () => {
    const { call, raw } = setup();
    raw.exec(`INSERT INTO bank_accounts (id, division_id, kind, bank_name, account_name, currency, opening_balance) VALUES (1, 2, 'bank', 'QNB', 'Current', 'QAR', 100000), (2, 2, 'cash', 'Cash', 'Petty', 'QAR', 0)`);
    const inv = async (price: number) => {
      const id = (await call("POST", "/docs/invoice", { ...estimate, type: "final", lines: [{ description: "Work", unit: "LS", qtyMilli: 1000, unitPrice: price }] })).body.id!;
      await call("POST", `/docs/invoice/${id}/action`, { action: "approve_now" });
      return id;
    };
    const i1 = await inv(1000000);
    const i2 = await inv(500000);
    const open = await call("GET", "/payments/open-invoices?clientId=1");
    expect((open.body as unknown as unknown[]).length).toBe(2);

    const base = { divisionId: 2, clientId: 1, paymentDate: "2026-12-04", method: "transfer", amount: 1200000, bankAccountId: 1 };
    // Cannot allocate more than an invoice's balance, nor send a transfer to a cash account.
    expect((await call("POST", "/payments", { ...base, allocations: [{ invoiceId: i2, amount: 600000 }] })).status).toBe(400);
    expect((await call("POST", "/payments", { ...base, bankAccountId: 2, allocations: [] })).status).toBe(400);

    const p1 = (await call("POST", "/payments", { ...base, allocations: [{ invoiceId: i1, amount: 1000000 }, { invoiceId: i2, amount: 200000 }] })).body.id!;
    expect((await call("POST", `/payments/${p1}/action`, { action: "approve_now" })).status).toBe(200);
    expect(raw.prepare("SELECT number, cheque_status AS c FROM payments_received WHERE id = ?").get(p1)).toEqual({ number: "26-001", c: "cleared" });
    expect(raw.prepare("SELECT amount_paid AS p, balance AS b, payment_status AS s FROM invoices WHERE id = ?").get(i1)).toEqual({ p: 1000000, b: 0, s: "paid" });
    expect(raw.prepare("SELECT amount_paid AS p, balance AS b, payment_status AS s FROM invoices WHERE id = ?").get(i2)).toEqual({ p: 200000, b: 300000, s: "partially_paid" });
    const bank = await call("GET", "/banks/1");
    expect((bank.body.account as { balance: number }).balance).toBe(1300000);
    // A paid invoice cannot be cancelled.
    expect((await call("POST", `/docs/invoice/${i1}/action`, { action: "cancel" })).status).toBe(409);

    // Post-dated cheque: counts on the invoice, reaches the bank only when cleared; bounced reverses it.
    const p2 = (await call("POST", "/payments", { ...base, method: "cheque", chequeNumber: "000123", chequeDate: "2027-01-15", amount: 300000, allocations: [{ invoiceId: i2, amount: 300000 }] })).body.id!;
    await call("POST", `/payments/${p2}/action`, { action: "approve_now" });
    expect(raw.prepare("SELECT balance AS b FROM invoices WHERE id = ?").get(i2)).toEqual({ b: 0 });
    expect(((await call("GET", "/banks/1")).body.account as { balance: number }).balance).toBe(1300000);
    await call("POST", `/payments/${p2}/action`, { action: "bounce" });
    expect(raw.prepare("SELECT balance AS b, payment_status AS s FROM invoices WHERE id = ?").get(i2)).toEqual({ b: 300000, s: "partially_paid" });

    // Cancelling the first payment re-opens the invoices and removes the bank entry.
    await call("POST", `/payments/${p1}/action`, { action: "cancel" });
    expect(raw.prepare("SELECT balance AS b FROM invoices WHERE id = ?").get(i1)).toEqual({ b: 1000000 });
    expect(((await call("GET", "/banks/1")).body.account as { balance: number }).balance).toBe(100000);

    // Transfer between accounts: two legs, totals unchanged.
    expect((await call("POST", "/banks/transfer", { fromId: 1, toId: 2, txnDate: "2026-12-04", amount: 50000 })).status).toBe(201);
    const list = (await call("GET", "/banks")).body as { rows: { id: number; balance: number }[]; totalQar: number };
    expect(list.rows.find((r) => r.id === 2)!.balance).toBe(50000);
    expect(list.totalQar).toBe(100000);
  });
});

describe("deleting drafts (Dad #1279)", () => {
  it("deletes a draft without a number, refuses a numbered document", async () => {
    const { raw, call } = setup();
    const draft = (await call("POST", "/docs/estimate", estimate)).body.id!;
    expect((await call("POST", `/docs/estimate/${draft}/delete`)).status).toBe(200);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM estimates WHERE id = ?").get(draft)).toEqual({ n: 0 });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM estimate_lines WHERE estimate_id = ?").get(draft)).toEqual({ n: 0 });

    const approved = (await call("POST", "/docs/estimate", estimate)).body.id!;
    expect((await call("POST", `/docs/estimate/${approved}/action`, { action: "approve_now" })).body.status).toBe("approved");
    const refused = await call("POST", `/docs/estimate/${approved}/delete`);
    expect(refused.status).toBe(409);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM estimates WHERE id = ?").get(approved)).toEqual({ n: 1 });
  });
});
