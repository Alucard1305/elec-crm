import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { importApi } from "../../src/worker/routes/import";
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

function setup() {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
    INSERT INTO divisions (id, slug, name, legal_name) VALUES (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
    INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 2, 1, 4, '10357-4', 'AMC VENDOME 2026');
    INSERT INTO bank_accounts (id, division_id, kind, bank_name, account_name, account_number, currency, opening_balance, opening_date)
      VALUES (1, 2, 'bank', 'QNB', 'Current', '0110-1', 'QAR', 100000, '2026-01-01');
  `);
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", owner);
    await next();
  });
  app.route("/admin/import", importApi);
  const call = async (path: string, json: unknown) => {
    const res = await app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }, { DB: d1 } as never);
    return (await res.json()) as { results: { line: number; status: string; message?: string; warning?: string }[] };
  };
  return { raw, call };
}

describe("import of past invoices and payments", () => {
  it("imports invoices as approved, continues numbering, and allocates payments", async () => {
    const { raw, call } = setup();
    const inv = await call("/admin/import/invoices", {
      mode: "skip",
      dryRun: false,
      fileName: "invoices.xlsx",
      rows: [
        { line: 2, data: { number: "25-120", clientCode: "10357", division: "EQ Technical", projectCode: "10357-4", docDate: "2025-11-10", total: 500000, subject: "Burner service" } },
        { line: 3, data: { number: "26-007", clientCode: "10357", division: "eq technical", docDate: "2026-02-01", dueDate: "2026-03-01", total: 105000, vatAmount: 5000 } },
        { line: 4, data: { number: "26-008", clientCode: "99999", division: "EQ Technical", docDate: "2026-02-01", total: 1000 } },
      ],
    });
    expect(inv.results.map((r) => r.status)).toEqual(["new", "new", "error"]);
    expect(raw.prepare("SELECT number, status, total, balance, subtotal, project_id AS p, revision_group_id = id AS g, pdf_key FROM invoices ORDER BY id").all()).toEqual([
      { number: "25-120", status: "approved", total: 500000, balance: 500000, subtotal: 500000, p: 1, g: 1, pdf_key: null },
      { number: "26-007", status: "approved", total: 105000, balance: 105000, subtotal: 100000, p: null, g: 1, pdf_key: null },
    ]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM invoice_lines").get()).toEqual({ n: 2 });
    expect(raw.prepare("SELECT year, next_number AS n FROM number_sequences WHERE doc_type = 'invoice' ORDER BY year").all()).toEqual([
      { year: 2025, n: 121 },
      { year: 2026, n: 8 },
    ]);

    // Same file again: skipped.
    const again = await call("/admin/import/invoices", { mode: "skip", dryRun: false, rows: [{ line: 2, data: { number: "25-120", clientCode: "10357", division: "EQ Technical", docDate: "2025-11-10", total: 500000 } }] });
    expect(again.results[0]!.status).toBe("skipped");

    const pay = await call("/admin/import/payments", {
      mode: "skip",
      dryRun: false,
      fileName: "payments.xlsx",
      rows: [
        { line: 2, data: { number: "25-050", clientCode: "10357", division: "EQ Technical", paymentDate: "2025-12-01", amount: 300000, invoiceNumbers: "25-120" } },
        { line: 3, data: { clientCode: "10357", division: "EQ Technical", paymentDate: "2026-02-10", amount: 305000, bank: "0110-1", invoiceNumbers: "25-120, 26-007" } },
      ],
    });
    expect(pay.results.map((r) => r.status)).toEqual(["new", "new"]);
    expect(pay.results[0]!.warning).toMatch(/opening date/);
    expect(raw.prepare("SELECT number, balance, payment_status AS s FROM invoices ORDER BY id").all()).toEqual([
      { number: "25-120", balance: 0, s: "paid" },
      { number: "26-007", balance: 0, s: "paid" },
    ]);
    expect(raw.prepare("SELECT payment_id AS p, invoice_id AS i, amount FROM payment_allocations ORDER BY id").all()).toEqual([
      { p: 1, i: 1, amount: 300000 },
      { p: 2, i: 1, amount: 200000 },
      { p: 2, i: 2, amount: 105000 },
    ]);
    // Only the payment after the opening date moves the bank balance.
    expect(raw.prepare("SELECT source_id AS s, amount FROM bank_transactions").all()).toEqual([{ s: 2, amount: 305000 }]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM payments_received WHERE attachment_key IS NOT NULL").get()).toEqual({ n: 0 });
  });
});
