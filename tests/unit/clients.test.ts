import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { clients } from "../../src/worker/routes/clients";
import { trackerProjects } from "../../src/worker/lib/tracker-sync";
import { createD1 } from "./sqlite-adapter";

const owner: CurrentUser = { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] };

function setup() {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
    INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'Elec Qatar W.L.L.'), (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome'), (2, 'EST-001', 'Prospect Hotel');
    INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 2, 1, 1, '10357-1', 'AMC'), (2, 2, 2, 1, 'EST-001-1', 'CHILLER QUOTE'), (3, 1, 2, 2, 'EST-001-2', 'LIGHTING');
  `);
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", owner);
    await next();
  });
  app.route("/clients", clients);
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) }, { DB: d1 } as never);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: string } };
  };
  return { raw, d1, call };
}

describe("prospect client codes (#704)", () => {
  it("accepts EST- codes and renumbers the projects when the prospect gets a real code", async () => {
    const { raw, d1, call } = setup();
    const body = (code: string, name: string) => ({ code, name, type: "company", country: "Qatar", currency: "QAR", status: "active" });
    expect((await call("POST", "/clients", body("EST-002", "Another Prospect"))).status).toBe(201);
    expect((await call("POST", "/clients", body("EST2", "Bad"))).status).toBe(400);

    // Prospects never reach the Workforce Tracker.
    expect((await trackerProjects(d1 as unknown as D1Database)).map((p) => p.code)).toEqual(["10357-1"]);

    // Dad #1128: a real client with projects can change code too; its projects are renumbered. Taken codes are refused.
    expect((await call("PUT", "/clients/1", body("10999", "Vendome"))).status).toBe(200);
    expect(raw.prepare("SELECT code FROM projects WHERE client_id = 1").all()).toEqual([{ code: "10999-1" }]);
    expect((await call("PUT", "/clients/2", body("10999", "Prospect Hotel"))).status).toBe(409);

    expect((await call("PUT", "/clients/2", body("10453", "Prospect Hotel"))).status).toBe(200);
    expect(raw.prepare("SELECT code FROM projects WHERE client_id = 2 ORDER BY seq").all()).toEqual([{ code: "10453-1" }, { code: "10453-2" }]);
    expect(raw.prepare("SELECT code FROM clients WHERE id = 2").get()).toEqual({ code: "10453" });
    expect((await trackerProjects(d1 as unknown as D1Database)).map((p) => p.code)).toEqual(["10999-1", "10453-1", "10453-2"]);
  });
});

describe("duplicate client names (#1207)", () => {
  it("refuses a new client with the name of an existing one, whatever the case or spacing", async () => {
    const { call } = setup();
    const body = (code: string, name: string) => ({ code, name, type: "company", country: "Qatar", currency: "QAR", status: "active" });
    const dupe = await call("POST", "/clients", body("10400", "  vendome "));
    expect(dupe.status).toBe(409);
    expect(dupe.body.error).toContain("10357");
    expect((await call("POST", "/clients", body("10401", "Vendome Mall"))).status).toBe(201);
  });
});

describe("client divisions (#706)", () => {
  it("stores divisions set by hand and shows them with the project divisions", async () => {
    const { raw, call } = setup();
    const body = { code: "10357", name: "Vendome", type: "company", country: "Qatar", currency: "QAR", status: "active" };
    const list = async (divisionId?: number) =>
      ((await call("GET", `/clients?sort=code${divisionId ? `&divisionId=${divisionId}` : ""}`)).body.rows as { code: string; divisions: string | null }[]).filter((r) => r.code === "10357");

    // Vendome has one EQ Technical project only.
    expect(await list(1)).toEqual([]);
    expect((await call("PUT", "/clients/1", { ...body, divisionIds: "1,99" })).status).toBe(200);
    expect(raw.prepare("SELECT division_id AS d FROM client_divisions WHERE client_id = 1").all()).toEqual([{ d: 1 }]);
    expect((await list(1))[0]?.divisions).toBe("Elec Qatar, EQ Technical");
    expect(((await call("GET", "/clients/1")).body.divisions as { name: string }[]).map((d) => d.name)).toEqual(["Elec Qatar"]);

    // No divisionIds in the body leaves them alone; an empty value clears them.
    await call("PUT", "/clients/1", body);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM client_divisions").get()).toEqual({ n: 1 });
    await call("PUT", "/clients/1", { ...body, divisionIds: null });
    expect(await list(1)).toEqual([]);

    const created = await call("POST", "/clients", { ...body, code: "EST-003", name: "New Prospect", divisionIds: "2" });
    expect(raw.prepare("SELECT division_id AS d FROM client_divisions WHERE client_id = ?").all(created.body.id as number)).toEqual([{ d: 2 }]);
  });
});

describe("tenant ID on the tenant card (#1349)", () => {
  it("shows the newest lease's ID and saves a new one on all the tenant's leases", async () => {
    const { raw, call } = setup();
    const body = { code: "10357", name: "Vendome", type: "individual", country: "Qatar", currency: "QAR", status: "active" };
    // No lease: an ID cannot be saved, an empty one is fine.
    expect((await call("PUT", "/clients/1", { ...body, idNumber: "28512345678" })).status).toBe(409);
    expect((await call("PUT", "/clients/1", { ...body, idNumber: "" })).status).toBe(200);

    raw.exec(`
      INSERT INTO uc_units (id, project_id, code) VALUES (1, 1, '10357-1-1'), (2, 1, '10357-1-2');
      INSERT INTO uc_leases (id, unit_id, client_id, tenant_name, qatari_id, start_date, monthly_rent) VALUES (1, 1, 1, 'Vendome', 'OLD', '2025-01-01', 100000), (2, 2, 1, 'Vendome', 'NEW', '2026-01-01', 100000);
    `);
    expect(((await call("GET", "/clients/1")).body.client as { id_number: string }).id_number).toBe("NEW");
    expect((await call("PUT", "/clients/1", { ...body, idNumber: " 28512345678 " })).body.changed).toBeGreaterThan(0);
    expect(raw.prepare("SELECT qatari_id AS q FROM uc_leases ORDER BY id").all()).toEqual([{ q: "28512345678" }, { q: "28512345678" }]);
    // Saving the card without the field leaves the ID alone.
    await call("PUT", "/clients/1", body);
    expect(raw.prepare("SELECT DISTINCT qatari_id AS q FROM uc_leases").all()).toEqual([{ q: "28512345678" }]);
  });
});
