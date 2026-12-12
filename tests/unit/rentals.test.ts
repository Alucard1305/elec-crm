import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { CurrentUser } from "../../src/shared/types";
import { rentals } from "../../src/worker/routes/rentals";
import { expenses } from "../../src/worker/routes/expenses";
import { attachmentsApi } from "../../src/worker/routes/attachments";
import { monthCell, prorate, rentPeriods } from "../../src/shared/rentals";
import { DocError, createDoc, reviseDoc, runAction } from "../../src/worker/lib/documents";
import { createD1 } from "./sqlite-adapter";

const owner: CurrentUser = { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] };
const staff = (level: "none" | "view" | "edit"): CurrentUser => ({ ...owner, id: 2, isSuperAdmin: false, permissions: { rentals: { "4": level } } });

function setup() {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1), (2, 'uc@example.com', 'UC', 0);
    INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'Elec Qatar W.L.L.'), (4, 'urban-capital', 'Urban Capital', 'Urban Capital Real Estate W.L.L.');
    INSERT INTO clients (id, code, name) VALUES (1, '1174', 'Wakrah owner'), (2, '10357', 'Vendome'), (3, '1180', 'Ali Hassan');
    INSERT INTO client_divisions (client_id, division_id) VALUES (3, 4);
    INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 4, 1, 1, '1174-1', 'Wakrah Building 10 units'), (2, 1, 2, 4, '10357-4', 'AMC VENDOME'), (3, 4, 1, 2, '1174-2', 'Second building');
    INSERT INTO bank_accounts (id, division_id, kind, bank_name, account_name, currency, opening_balance) VALUES (1, 4, 'cash', 'Cash', 'Petty Cash', 'QAR', 0);
  `);
  let user = owner;
  const app = new Hono();
  app.use("*", async (c, next) => {
    (c as unknown as { set: (k: string, v: unknown) => void }).set("user", user);
    await next();
  });
  app.route("/", rentals as never);
  app.route("/", expenses as never);
  app.route("/", attachmentsApi as never);
  app.onError((e, c) => (e instanceof DocError ? c.json({ error: e.message }, e.status) : c.json({ error: String(e) }, 500)));
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) }, { DB: d1 } as never);
    return { status: res.status, body: (await res.json()) as never };
  };
  return { raw, d1, call, as: (u: CurrentUser) => (user = u) };
}

const unit = { projectId: 1, code: "1174-1-10", description: "2 BHK, 1st floor", unitType: "2 BHK", areaSqm: 95, ownerRent: 300_000, monthlyCosts: 50_000, proposedRent: 520_000, notes: "" };
const lease = { unitId: 1, tenantName: "Ali Hassan", nationality: "Egypt", qatariId: "", passport: "", mobile: "", email: "", startDate: "2026-03-01", endDate: "2027-02-28", monthlyRent: 500_000, deposit: 500_000, depositType: "cheque", paymentMode: "cheque", notes: "" };

describe("monthCell (#490 occupancy)", () => {
  const l = [{ id: 1, unitId: 1, tenantName: "A", startDate: "2026-03-15", endDate: "2026-06-14", monthlyRent: 1000 }];
  it("empty outside the contract, due / part / paid / bounced inside", () => {
    expect(monthCell(l, [], "2026-02").status).toBe("empty");
    expect(monthCell(l, [], "2026-07").status).toBe("empty");
    expect(monthCell(l, [], "2026-03")).toMatchObject({ status: "due", due: 1000, received: 0 });
    expect(monthCell(l, [{ leaseId: 1, month: "2026-04", amount: 400, bounced: false }], "2026-04")).toMatchObject({ status: "part", received: 400 });
    expect(monthCell(l, [{ leaseId: 1, month: "2026-05", amount: 1000, bounced: false }], "2026-05").status).toBe("paid");
    expect(monthCell(l, [{ leaseId: 1, month: "2026-06", amount: 1000, bounced: true }], "2026-06")).toMatchObject({ status: "bounced", received: 0 });
  });
  it("rent invoice decides the cell", () => {
    const inv = (paid: number) => [{ leaseId: 1, month: "2026-04", total: 1000, paid }];
    expect(monthCell(l, [], "2026-04", inv(400))).toMatchObject({ status: "part", due: 1000, received: 400 });
    expect(monthCell(l, [], "2026-04", inv(1000)).status).toBe("paid");
    expect(monthCell(l, [], "2026-04", inv(0)).status).toBe("due");
    // the invoice wins over a receipt for the same month
    expect(monthCell(l, [{ leaseId: 1, month: "2026-04", amount: 1000, bounced: false }], "2026-04", inv(0)).status).toBe("due");
  });
  it("handover month counts the newer contract; open-ended contracts run on", () => {
    const two = [...l, { id: 2, unitId: 1, tenantName: "B", startDate: "2026-06-15", endDate: null, monthlyRent: 1200 }];
    expect(monthCell(two, [], "2026-06")).toMatchObject({ tenantName: "B" });
    expect(monthCell(two, [], "2030-01")).toMatchObject({ tenantName: "B" });
  });
});

describe("rentals API (#484/#488/#490)", () => {
  it("lease saves its Tenant", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    expect((await call("POST", "/rentals/leases", { ...lease, clientId: 3 })).status).toBe(201);
    const { body } = await call("GET", "/rentals");
    expect((body as { leases: { clientId: number | null }[] }).leases[0]!.clientId).toBe(3);
  });
  it("PUT without clientId keeps the Tenant", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    await call("POST", "/rentals/leases", { ...lease, clientId: 3 });
    expect((await call("PUT", "/rentals/leases/1", { ...lease, notes: "edited" })).status).toBe(200);
    const { body } = await call("GET", "/rentals");
    expect((body as { leases: { clientId: number | null }[] }).leases[0]!.clientId).toBe(3);
  });
  it("PUT with clientId null clears it", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    await call("POST", "/rentals/leases", { ...lease, clientId: 3 });
    expect((await call("PUT", "/rentals/leases/1", { ...lease, clientId: null })).status).toBe(200);
    const { body } = await call("GET", "/rentals");
    expect((body as { leases: { clientId: number | null }[] }).leases[0]!.clientId).toBeNull();
  });
  it("lease refuses a Tenant of another division", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    const r = await call("POST", "/rentals/leases", { ...lease, clientId: 2 });
    expect(r.status).toBe(400);
    expect((r.body as { error: string }).error).toBe("Choose a Tenant of Urban Capital.");
  });
  it("bounced cheque charge accepted", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    await call("POST", "/rentals/leases", lease);
    expect((await call("POST", "/rentals/charges", { leaseId: 1, chargeDate: "2026-04-01", month: "2026-04", type: "bounced_cheque", description: "", amount: 10_000 })).status).toBe(201);
  });

  it("adds a unit, a contract and rent; the year view returns them", async () => {
    const { call } = setup();
    expect((await call("POST", "/rentals/units", unit)).status).toBe(201);
    expect((await call("POST", "/rentals/leases", lease)).status).toBe(201);
    expect((await call("PUT", "/rentals/receipts", { leaseId: 1, month: "2026-03", amount: 500_000, paidDate: "2026-03-02", mode: "cheque", reference: "000123", bounced: false })).status).toBe(200);
    // Same month again replaces it (one row per contract and month).
    expect((await call("PUT", "/rentals/receipts", { leaseId: 1, month: "2026-03", amount: 250_000, paidDate: "", mode: null, reference: "", bounced: false })).status).toBe(200);
    const y = (await call("GET", "/rentals?year=2026")).body as { canEdit: boolean; properties: { code: string }[]; units: { code: string }[]; leases: { tenantName: string }[]; receipts: { amount: number; bounced: boolean }[] };
    expect(y.canEdit).toBe(true);
    expect(y.properties.map((p) => p.code)).toEqual(["1174-1", "1174-2"]);
    expect(y.units.map((u) => u.code)).toEqual(["1174-1-10"]);
    expect(y.leases[0]!.tenantName).toBe("Ali Hassan");
    expect(y.receipts).toEqual([expect.objectContaining({ amount: 250_000, bounced: false })]);
    expect(((await call("GET", "/rentals?year=2025")).body as { receipts: unknown[] }).receipts).toEqual([]);
    expect((await call("DELETE", "/rentals/receipts?leaseId=1&month=2026-03")).status).toBe(200);
  });

  it("rejects non-UC projects, duplicate codes, overlapping contracts and rent outside the contract", async () => {
    const { call } = setup();
    expect((await call("POST", "/rentals/units", { ...unit, projectId: 2 })).status).toBe(400);
    await call("POST", "/rentals/units", unit);
    expect((await call("POST", "/rentals/units", unit)).status).toBe(409);
    await call("POST", "/rentals/leases", lease);
    expect((await call("POST", "/rentals/leases", { ...lease, tenantName: "Overlap", startDate: "2026-06-01", endDate: "" })).status).toBe(409);
    // Handover in the end month is fine.
    expect((await call("POST", "/rentals/leases", { ...lease, tenantName: "Next", startDate: "2027-02-15", endDate: "" })).status).toBe(201);
    expect((await call("POST", "/rentals/leases", { ...lease, endDate: "2026-01-01" })).status).toBe(400);
    expect((await call("PUT", "/rentals/receipts", { leaseId: 1, month: "2026-01", amount: 1, bounced: false })).status).toBe(400);
  });

  it("follows the Rentals permission for Urban Capital: hidden, view only, edit", async () => {
    const { call, as } = setup();
    await call("POST", "/rentals/units", unit);
    as(staff("none"));
    expect((await call("GET", "/rentals")).status).toBe(403);
    as(staff("view"));
    expect((await call("GET", "/rentals")).status).toBe(200);
    expect((await call("POST", "/rentals/units", { ...unit, code: "x" })).status).toBe(403);
    as(staff("edit"));
    expect((await call("PUT", "/rentals/units/1", { ...unit, description: "renovated" })).status).toBe(200);
  });
});

describe("rentals phase 2: costs and charges (#490/#492/#496)", () => {
  const cost = { projectId: 1, ucUnitId: 1, expenseDate: "2026-07-05", category: "Maintenance (extraordinary)", supplierId: null, description: "AC compressor", amount: 120_000, currency: "QAR", method: "cash", bankAccountId: 1, chequeNumber: null, chequeDate: null };

  it("an expense may name a unit of its own property only; the year view lists UC costs", async () => {
    const { call, raw } = setup();
    await call("POST", "/rentals/units", unit);
    expect((await call("POST", "/expenses", { ...cost, projectId: 3 })).status).toBe(400);
    const e = await call("POST", "/expenses", cost);
    expect(e.status).toBe(201);
    raw.exec("UPDATE expenses SET status = 'approved'");
    await call("POST", "/expenses", { ...cost, ucUnitId: null, category: "Kahramaa", description: "building meter" }); // draft: listed, not approved
    const y = (await call("GET", "/rentals?year=2026")).body as { costs: { unitId: number | null; category: string; status: string; amount: number }[] };
    expect(y.costs).toEqual([
      expect.objectContaining({ unitId: 1, category: "Maintenance (extraordinary)", status: "approved", amount: 120_000 }),
      expect.objectContaining({ unitId: null, category: "Kahramaa", status: "draft" }),
    ]);
    expect(((await call("GET", "/rentals/units?projectId=1")).body as { code: string }[]).map((u) => u.code)).toEqual(["1174-1-10"]);
  });

  it("charges: add, mark paid, delete; due ones from past years stay listed", async () => {
    const { call, as } = setup();
    await call("POST", "/rentals/units", unit);
    await call("POST", "/rentals/leases", { ...lease, startDate: "2025-03-01" });
    const charge = { leaseId: 1, chargeDate: "2025-08-24", month: "2025-07", type: "kahramaa", description: "Need to pay", amount: 22_600, paidDate: "" };
    expect((await call("POST", "/rentals/charges", charge)).status).toBe(201);
    expect((await call("POST", "/rentals/charges", { ...charge, month: "2026-09", type: "contract_fee", amount: 10_000 })).status).toBe(201);
    expect((await call("POST", "/rentals/charges", { ...charge, amount: 0 })).status).toBe(400);
    expect((await call("POST", "/rentals/charges", { ...charge, type: "bogus" })).status).toBe(400);
    let y = (await call("GET", "/rentals?year=2026")).body as { charges: { id: number; type: string; paidDate: string | null }[] };
    expect(y.charges.map((c) => c.type)).toEqual(["contract_fee", "kahramaa"]); // 2025 one is still due
    expect((await call("PUT", "/rentals/charges/1", { ...charge, paidDate: "2026-12-01" })).status).toBe(200);
    y = (await call("GET", "/rentals?year=2026")).body as never;
    expect(y.charges.map((c) => c.type)).toEqual(["contract_fee"]);
    as(staff("view"));
    expect((await call("DELETE", "/rentals/charges/2")).status).toBe(403);
    as(owner);
    expect((await call("DELETE", "/rentals/charges/2")).status).toBe(200);
    expect((await call("DELETE", "/rentals/charges/2")).status).toBe(404);
  });
});

describe("rentals phase 3: furniture, deposits, photos (#494/#492/#498)", () => {
  const item = { projectId: 1, unitId: 1, itemDate: "2025-01-06", code: "24-0001", description: "Bed sheet 4 pcs", quantity: 2, unitCost: 17_000, supplier: "Ansar Gallery", cashRef: "490-25", replacedDate: "", notes: "" };

  it("furniture: unit must be of the property; replaced date kept; listed for all years", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    expect((await call("POST", "/rentals/furniture", { ...item, projectId: 3 })).status).toBe(400);
    expect((await call("POST", "/rentals/furniture", { ...item, projectId: 2, unitId: null })).status).toBe(400);
    expect((await call("POST", "/rentals/furniture", item)).status).toBe(201);
    expect((await call("POST", "/rentals/furniture", { ...item, unitId: null, description: "Pressure washer", quantity: 0 })).status).toBe(400);
    expect((await call("PUT", "/rentals/furniture/1", { ...item, replacedDate: "2026-11-30" })).status).toBe(200);
    const y = (await call("GET", "/rentals?year=2026")).body as { furniture: { description: string; replacedDate: string; quantity: number; unitCost: number }[] };
    expect(y.furniture).toEqual([expect.objectContaining({ description: "Bed sheet 4 pcs", replacedDate: "2026-11-30", quantity: 2, unitCost: 17_000 })]);
  });

  it("deposit returned date is saved on the contract", async () => {
    const { call } = setup();
    await call("POST", "/rentals/units", unit);
    await call("POST", "/rentals/leases", lease);
    expect((await call("PUT", "/rentals/leases/1", { ...lease, depositReturnedDate: "2027-03-05" })).status).toBe(200);
    const y = (await call("GET", "/rentals?year=2026")).body as { leases: { depositReturnedDate: string | null }[] };
    expect(y.leases[0]!.depositReturnedDate).toBe("2027-03-05");
  });

  it("photos on units and contracts follow the Rentals permission for Urban Capital", async () => {
    const { call, as } = setup();
    await call("POST", "/rentals/units", unit);
    await call("POST", "/rentals/leases", lease);
    expect((await call("GET", "/attachments?entityType=uc_unit&entityId=1")).status).toBe(200);
    expect((await call("GET", "/attachments?entityType=uc_lease&entityId=1")).status).toBe(200);
    expect((await call("GET", "/attachments?entityType=uc_lease&entityId=99")).status).toBe(404);
    as(staff("none"));
    expect((await call("GET", "/attachments?entityType=uc_unit&entityId=1")).status).toBe(404);
    as(staff("view"));
    expect((await call("GET", "/attachments?entityType=uc_lease&entityId=1")).status).toBe(200);
  });
});

describe("rentPeriods (#842)", () => {
  it("anchors on the start day", () => {
    const p = rentPeriods({ startDate: "2026-03-17", endDate: null, monthlyRent: 500_000 }, "2026-05-17");
    expect(p.map((x) => [x.start, x.end])).toEqual([["2026-03-17", "2026-04-16"], ["2026-04-17", "2026-05-16"], ["2026-05-17", "2026-06-16"]]);
    expect(p.every((x) => x.full && x.amount === 500_000)).toBe(true);
  });
  it("prorates a short last period by day", () => {
    const p = rentPeriods({ startDate: "2026-03-17", endDate: "2026-04-26", monthlyRent: 365_000 }, "2026-12-31");
    expect(p[1]).toEqual({ start: "2026-04-17", end: "2026-04-26", days: 10, full: false, amount: 120_000 });
  });
  it("day 31 start clamps to month end and returns to 31", () => {
    const p = rentPeriods({ startDate: "2026-01-31", endDate: null, monthlyRent: 1 }, "2026-03-31");
    expect(p.map((x) => x.start)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(p[0]!.end).toBe("2026-02-27");
  });
  it("nothing before the start", () => {
    expect(rentPeriods({ startDate: "2026-03-17", endDate: null, monthlyRent: 1 }, "2026-03-16")).toEqual([]);
  });
  it("prorate", () => expect(prorate(365_000, 10)).toBe(120_000));
});

describe("rent invoices in the document engine (#842/#844)", () => {
  const input = (over: object = {}) => ({ divisionId: 4, clientId: 3, projectId: 1, docDate: "2026-12-12", currency: "QAR", discountAmount: 0, vatBp: 0, retentionBp: 0, type: "rent", lines: [{ description: "Rent 2026-03-01 to 2026-03-31", unit: "LS", qtyMilli: 1000, unitPrice: 500_000 }], ...over }) as never;
  const links = { uc_lease_id: 1, period_start: "2026-03-01", period_end: "2026-03-31" };
  async function ready() {
    const s = setup();
    await s.call("POST", "/rentals/units", unit);
    await s.call("POST", "/rentals/leases", { ...lease, clientId: 3 });
    return s;
  }

  it("rent invoice to a tenant on the owner's property", async () => {
    const { d1 } = await ready();
    const id = await createDoc(d1, "invoice", input(), owner, links);
    expect(id).toBeGreaterThan(0);
  });
  it("final invoice still refuses another client's project", async () => {
    const { d1 } = await ready();
    await expect(createDoc(d1, "invoice", input({ type: "final" }), owner)).rejects.toMatchObject({ status: 400, message: "The project belongs to another client." });
  });
  it("rent invoice refuses a project of another division", async () => {
    const { d1 } = await ready();
    await expect(createDoc(d1, "invoice", input({ divisionId: 1, projectId: 1 }), owner, links)).rejects.toMatchObject({ status: 400, message: "The project belongs to another division." });
  });
  it("generic rent invoice without a lease is refused", async () => {
    const { d1 } = await ready();
    await expect(createDoc(d1, "invoice", input(), owner)).rejects.toMatchObject({ status: 400, message: "Rent invoices are issued from Rentals." });
  });
  it("revision keeps the period", async () => {
    const { d1, raw } = await ready();
    const id = await createDoc(d1, "invoice", input(), owner, links);
    await runAction(d1, "invoice", id, "approve_now", owner);
    const rev = await reviseDoc(d1, "invoice", id, owner);
    expect(raw.prepare("SELECT uc_lease_id AS l, period_start AS s, period_end AS e, is_latest_revision AS r FROM invoices WHERE id = ?").get(rev)).toEqual({ l: 1, s: "2026-03-01", e: "2026-03-31", r: 1 });
    expect(raw.prepare("SELECT is_latest_revision AS r FROM invoices WHERE id = ?").get(id)).toEqual({ r: 0 });
  });
  it("cancel frees period and charges", async () => {
    const { d1, raw } = await ready();
    const id = await createDoc(d1, "invoice", input(), owner, links);
    raw.exec(`INSERT INTO uc_charges (lease_id, charge_date, month, type, description, amount, invoice_id) VALUES (1, '2026-03-05', '2026-03', 'kahramaa', 'x', 22600, ${id})`);
    await runAction(d1, "invoice", id, "cancel", owner);
    expect(raw.prepare("SELECT invoice_id AS i FROM uc_charges WHERE id = 1").get()).toEqual({ i: null });
    await expect(createDoc(d1, "invoice", input(), owner, links)).resolves.toBeGreaterThan(0);
  });
});

describe("rent due (#842/#844)", () => {
  type Due = { date: string; rows: { leaseId: number; period: { start: string; amount: number }; late: boolean; clientId: number | null; charges: { id: number }[] }[] };
  type Issued = { issued: { leaseId: number; invoiceId: number; number: string | null }[]; skipped: { leaseId: number; reason: string }[] };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-05-15T08:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());
  async function ready(clientId: number | null = 3) {
    const s = setup();
    await s.call("POST", "/rentals/units", unit);
    await s.call("POST", "/rentals/leases", { ...lease, startDate: "2026-03-17", endDate: "", clientId });
    return s;
  }
  const item = { leaseId: 1, periodStart: "2026-03-17", chargeIds: [1] };

  it("lists periods due by the date", async () => {
    const { call } = await ready();
    const { status, body } = await call("GET", "/rentals/due?date=2026-05-20");
    expect(status).toBe(200);
    const d = body as Due;
    expect(d.date).toBe("2026-05-20");
    expect(d.rows.map((r) => [r.period.start, r.late])).toEqual([["2026-03-17", true], ["2026-04-17", true], ["2026-05-17", false]]);
    expect(((await call("GET", "/rentals/due")).body as Due).date).toBe("2026-05-22"); // today + 7
  });
  it("months with a receipt are not due", async () => {
    const { call } = await ready();
    await call("PUT", "/rentals/receipts", { leaseId: 1, month: "2026-03", amount: 500_000, bounced: false });
    const d = (await call("GET", "/rentals/due?date=2026-05-20")).body as Due;
    expect(d.rows.map((r) => r.period.start)).toEqual(["2026-04-17", "2026-05-17"]);
  });
  it("issues one numbered invoice per lease with charges", async () => {
    const { call, raw } = await ready();
    await call("POST", "/rentals/charges", { leaseId: 1, chargeDate: "2026-04-01", month: "2026-04", type: "kahramaa", description: "April", amount: 22_600 });
    expect(((await call("GET", "/rentals/due?date=2026-05-20")).body as Due).rows.map((r) => r.charges.map((x) => x.id))).toEqual([[1], [], []]);
    const r = await call("POST", "/rentals/invoices", { items: [item] });
    expect(r.status).toBe(200);
    const b = r.body as Issued;
    expect(b.skipped).toEqual([]);
    expect(b.issued).toHaveLength(1);
    expect(b.issued[0]!.number).not.toBeNull();
    expect(raw.prepare("SELECT total, type, due_date AS dueDate, status FROM invoices WHERE id = ?").get(b.issued[0]!.invoiceId)).toMatchObject({ total: 522_600, type: "rent", dueDate: "2026-03-17" });
    expect(raw.prepare("SELECT invoice_id AS i FROM uc_charges WHERE id = 1").get()).toEqual({ i: b.issued[0]!.invoiceId });
    const d = (await call("GET", "/rentals/due?date=2026-05-20")).body as Due;
    expect(d.rows.map((x) => x.period.start)).toEqual(["2026-04-17", "2026-05-17"]);
    expect(d.rows[0]!.charges).toEqual([]);
  });
  it("issuing twice skips", async () => {
    const { call } = await ready();
    expect(((await call("POST", "/rentals/invoices", { items: [{ ...item, chargeIds: [] }] })).body as Issued).issued).toHaveLength(1);
    const b = (await call("POST", "/rentals/invoices", { items: [{ ...item, chargeIds: [] }] })).body as Issued;
    expect(b.issued).toEqual([]);
    expect(b.skipped).toHaveLength(1);
  });
  it("unlinked lease refused", async () => {
    const { call } = await ready(null);
    expect(((await call("GET", "/rentals/due?date=2026-05-20")).body as Due).rows[0]!.clientId).toBeNull();
    const b = (await call("POST", "/rentals/invoices", { items: [{ ...item, chargeIds: [] }] })).body as Issued;
    expect(b).toEqual({ issued: [], skipped: [{ leaseId: 1, reason: "Link a Tenant first" }] });
  });
  it("invoiced charge reports its invoice and is not due", async () => {
    const { call, raw } = await ready();
    await call("POST", "/rentals/charges", { leaseId: 1, chargeDate: "2026-04-01", month: "2026-04", type: "kahramaa", description: "April", amount: 22_600 });
    const b = (await call("POST", "/rentals/invoices", { items: [item] })).body as Issued;
    type Y = { charges: { invoiceId: number | null; invoiceNumber: string | null; invoicePaymentStatus: string | null }[] };
    let y = (await call("GET", "/rentals?year=2026")).body as Y;
    expect(y.charges[0]).toMatchObject({ invoiceId: b.issued[0]!.invoiceId, invoiceNumber: b.issued[0]!.number, invoicePaymentStatus: "unpaid" });
    raw.exec("UPDATE invoices SET payment_status = 'paid'");
    y = (await call("GET", "/rentals?year=2026")).body as Y;
    expect(y.charges[0]!.invoicePaymentStatus).toBe("paid");
    expect(((await call("GET", "/rentals?year=2027")).body as Y).charges).toEqual([]); // paid by invoice: does not carry into later years
  });
  it("invoiced charge cannot be edited or deleted", async () => {
    const { call } = await ready();
    const charge = { leaseId: 1, chargeDate: "2026-04-01", month: "2026-04", type: "kahramaa", description: "April", amount: 22_600 };
    await call("POST", "/rentals/charges", charge);
    await call("POST", "/rentals/invoices", { items: [item] });
    expect((await call("PUT", "/rentals/charges/1", { ...charge, amount: 1 })).status).toBe(409);
    const del = await call("DELETE", "/rentals/charges/1");
    expect(del.status).toBe(409);
    expect((del.body as { error: string }).error).toMatch(/^This charge is on invoice .+\. Cancel the invoice to change it\.$/);
  });
  it("start date change does not re-offer billed months", async () => {
    const { call } = await ready();
    await call("POST", "/rentals/invoices", { items: [{ ...item, chargeIds: [] }] });
    expect((await call("PUT", "/rentals/leases/1", { ...lease, startDate: "2026-03-15", endDate: "", clientId: 3 })).status).toBe(200);
    const d = (await call("GET", "/rentals/due?date=2026-05-20")).body as Due;
    expect(d.rows.map((r) => r.period.start)).toEqual(["2026-04-15", "2026-05-15"]);
    const b = (await call("POST", "/rentals/invoices", { items: [{ leaseId: 1, periodStart: "2026-03-15", chargeIds: [] }] })).body as Issued;
    expect(b.issued).toEqual([]);
    expect(b.skipped[0]!.reason).toMatch(/already invoiced/);
  });
  it("view-only user gets 403", async () => {
    const { call, as } = await ready();
    as(staff("view"));
    expect((await call("GET", "/rentals/due")).status).toBe(403);
    expect((await call("POST", "/rentals/invoices", { items: [item] })).status).toBe(403);
  });
});
