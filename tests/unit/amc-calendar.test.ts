import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { amc } from "../../src/worker/routes/amc";
import { createD1 } from "./sqlite-adapter";

describe("AMC calendar (#1126)", () => {
  it("lists one row per contract with that year's visits, skipping cancelled contracts and other divisions", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQT'), (2, 'carlen-pools', 'Carlen Pools', 'CP');
      INSERT INTO clients (id, code, name) VALUES (1, '279', 'St Regis');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, status) VALUES (1, 1, 1, 1, '279-69', 'AMC St Regis', 'open'), (2, 2, 1, 2, '279-70', 'Pool AMC', 'open');
      INSERT INTO amc_contracts (id, division_id, project_id, start_date, end_date, visit_frequency, status) VALUES
        (1, 1, 1, '2026-07-01', '2027-06-30', 'quarterly', 'active'), (2, 1, 1, '2026-01-01', '2026-12-31', 'monthly', 'cancelled'), (3, 2, 2, '2026-01-01', '2026-12-31', 'monthly', 'active');
      INSERT INTO amc_visits (contract_id, scheduled_date, status) VALUES
        (1, '2026-07-01', 'done'), (1, '2026-10-01', 'scheduled'), (1, '2027-01-01', 'scheduled'), (2, '2026-03-01', 'scheduled'), (3, '2026-02-01', 'scheduled');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/", amc as never);
    const env = { DB: d1 } as never;
    const get = async (qs: string) => (await (await app.request(`/amc/calendar?${qs}`, {}, env)).json()) as { rows: { contractId: number; visits: { date: string; status: string }[] }[] };

    const rows = (await get("year=2026&divisionId=1")).rows;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ contractId: 1, visits: [{ date: "2026-07-01", status: "done" }, { date: "2026-10-01", status: "scheduled" }] });
    expect((await get("year=2026")).rows.map((r) => r.contractId)).toEqual([1, 3]);
    expect((await app.request("/amc/calendar?year=abc", {}, env)).status).toBe(400);
  });
});
