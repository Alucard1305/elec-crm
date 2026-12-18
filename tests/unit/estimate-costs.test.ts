import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { estimateCosts } from "../../src/worker/routes/estimate-costs";
import { deals } from "../../src/worker/routes/deals";
import { createD1 } from "./sqlite-adapter";

const owner = { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as CurrentUser;
const admin = { ...owner, id: 2, isSuperAdmin: false, isAdmin: true } as CurrentUser;

function setup() {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin, is_admin) VALUES (1, 'owner@example.com', 'Owner', 1, 0), (2, 'admin@example.com', 'Admin', 0, 1);
    INSERT INTO divisions (id, slug, name, legal_name, email) VALUES (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.', 'info@eq-technical.com');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
    INSERT INTO estimates (id, division_id, client_id, status, doc_date, currency, total) VALUES (1, 2, 1, 'draft', '2026-12-18', 'QAR', 500000);
  `);
  let user = owner;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    await next();
  });
  app.route("/", estimateCosts);
  app.route("/", deals);
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) }, { DB: d1 } as never);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  return { raw, call, as: (u: CurrentUser) => (user = u) };
}

const line = { ref: "1", productId: null, description: "Burner nozzle", unit: "PCS", qtyMilli: 2500, unitCost: 12050 };

describe("estimate cost sheet (Dad #1372, #1465)", () => {
  it("Super Admin saves and reads it back; the estimate's total does not change", async () => {
    const { call, raw } = setup();
    expect((await call("GET", "/estimates/1/cost-sheet")).body).toEqual({ lines: [] });
    expect((await call("PUT", "/estimates/1/cost-sheet", { lines: [line] })).status).toBe(200);
    expect((await call("PUT", "/estimates/1/cost-sheet", { lines: [line, { ...line, ref: "2" }] })).status).toBe(200);
    expect((await call("GET", "/estimates/1/cost-sheet")).body).toEqual({ lines: [line, { ...line, ref: "2" }] });
    expect(raw.prepare("SELECT total FROM estimates WHERE id = 1").get()).toEqual({ total: 500000 });
  });

  it("is refused to anyone but a Super Admin, and for an unknown estimate", async () => {
    const { call, as } = setup();
    expect((await call("PUT", "/estimates/99/cost-sheet", { lines: [] })).status).toBe(404);
    expect((await call("PUT", "/estimates/1/cost-sheet", { lines: [{ ...line, unitCost: -1 }] })).status).toBe(400);
    as(admin);
    expect((await call("GET", "/estimates/1/cost-sheet")).status).toBe(403);
    expect((await call("PUT", "/estimates/1/cost-sheet", { lines: [line] })).status).toBe(403);
  });
});

describe("deal margin (Dad #1470)", () => {
  it("is saved, updated and listed as free text", async () => {
    const { call } = setup();
    const deal = { receivedDate: "2026-12-18", company: "BAE", source: "email", subject: "Chiller", stage: "new", urgent: false, reminderDate: "", notes: "", margin: "18%" };
    const id = (await call("POST", "/deals", deal)).body.id;
    await call("PUT", `/deals/${id}`, { ...deal, margin: "20% net" });
    expect(((await call("GET", "/deals")).body as unknown as { margin: string }[])[0]!.margin).toBe("20% net");
  });
});
