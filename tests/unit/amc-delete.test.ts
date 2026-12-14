import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { amc } from "../../src/worker/routes/amc";
import { createD1 } from "./sqlite-adapter";

describe("AMC delete (#1215)", () => {
  it("deletes a contract with nothing done, refuses one with a done visit, and is Super Admin only", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQT');
      INSERT INTO clients (id, code, name) VALUES (1, '279', 'St Regis');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, status) VALUES (1, 1, 1, 1, '279-69', 'AMC St Regis', 'open');
      INSERT INTO amc_contracts (id, division_id, project_id, start_date, end_date, visit_frequency, status) VALUES
        (1, 1, 1, '2026-07-01', '2027-06-30', 'quarterly', 'active'), (2, 1, 1, '2026-01-01', '2026-12-31', 'monthly', 'active');
      INSERT INTO amc_visits (contract_id, scheduled_date, status) VALUES (1, '2026-07-01', 'scheduled'), (2, '2026-03-01', 'done');
    `);
    const app = (superAdmin: boolean) => {
      const a = new Hono();
      a.use("*", async (c, next) => {
        c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: superAdmin, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: { amc: { 1: "edit" } }, approverDivisionIds: [] } as never);
        await next();
      });
      a.route("/", amc as never);
      return a;
    };
    const env = { DB: d1 } as never;
    const del = (id: number, sa = true) => app(sa).request(`/amc/${id}`, { method: "DELETE" }, env);

    expect((await del(1, false)).status).toBe(403);
    expect((await del(2)).status).toBe(409);
    expect((await del(1)).status).toBe(200);
    expect(raw.prepare("SELECT id FROM amc_contracts").all()).toEqual([{ id: 2 }]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM amc_visits WHERE contract_id = 1").get()).toEqual({ n: 0 });
    expect((await del(1)).status).toBe(404);
  });
});
