import { describe, expect, it } from "vitest";
import { insertProjectStatement } from "../../src/worker/routes/projects";
import { createTestDb } from "./sqlite-adapter";

describe("project codes", () => {
  it("numbers projects per client and keeps imported numbers", async () => {
    const { db, raw } = createTestDb();
    raw.exec(`INSERT INTO divisions (id, slug, name, legal_name) VALUES (1,'eq-technical','EQ Technical','EQ Technical W.L.L.')`);
    raw.exec(`INSERT INTO clients (id, code, name) VALUES (1,'10357','Vendome'), (2,'10358','Other')`);
    const d1 = db as unknown as D1Database;
    const add = (clientId: number, description: string, seq?: number) =>
      insertProjectStatement(d1, { clientId, divisionId: 1, description, type: "supply", status: "open" }, 1, seq).first<{ code: string }>();
    expect((await add(1, "FIRST"))?.code).toBe("10357-1");
    expect((await add(1, "SECOND"))?.code).toBe("10357-2");
    expect((await add(2, "OTHER CLIENT"))?.code).toBe("10358-1");
    expect((await add(1, "IMPORTED", 7))?.code).toBe("10357-7");
    expect((await add(1, "AFTER IMPORT"))?.code).toBe("10357-8");
    await expect(add(1, "DUPLICATE", 7)).rejects.toThrow(/UNIQUE/);
  });
});

describe("project status from the list (#715)", () => {
  it("changes only the status, rejects unknown values and logs the change", async () => {
    const { Hono } = await import("hono");
    const { projects } = await import("../../src/worker/routes/projects");
    const { createD1 } = await import("./sqlite-adapter");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
      INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 1, 1, 1, '10357-1', 'AMC');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const put = (status: string) => app.request("/projects/1/status", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }) }, { DB: d1 } as never);
    expect((await put("bogus")).status).toBe(400);
    expect((await put("completed")).status).toBe(200);
    const row = raw.prepare("SELECT status, description FROM projects WHERE id = 1").get() as { status: string; description: string };
    expect(row).toEqual({ status: "completed", description: "AMC" });
    expect(raw.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE entity_type = 'project' AND entity_id = 1").get()).toEqual({ n: 1 });
  });
});

describe("Elec Qatar sub-division from the list (#781, #783)", () => {
  it("sets Cooling on Elec Qatar projects only, rejects unknown values", async () => {
    const { Hono } = await import("hono");
    const { projects } = await import("../../src/worker/routes/projects");
    const { createD1 } = await import("./sqlite-adapter");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'EQ'), (2, 'eq-technical', 'EQ Technical', 'EQT');
      INSERT INTO clients (id, code, name) VALUES (1, '856', 'Four Seasons');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 1, 1, 1, '856-1', 'Filters'), (2, 2, 1, 2, '856-2', 'Motor');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const put = (id: number, trackerDivision: string | null) => app.request(`/projects/${id}/tracker-division`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trackerDivision }) }, { DB: d1 } as never);
    expect((await put(1, "BOGUS")).status).toBe(400);
    expect((await put(2, "COOLING DIVISION")).status).toBe(400);
    expect((await put(1, "COOLING DIVISION")).status).toBe(200);
    expect(raw.prepare("SELECT tracker_division AS t FROM projects WHERE id = 1").get()).toEqual({ t: "COOLING DIVISION" });
    expect((await put(1, null)).status).toBe(200);
    expect(raw.prepare("SELECT tracker_division AS t FROM projects WHERE id = 1").get()).toEqual({ t: null });
  });
});

describe("project type for many projects at once (#951)", () => {
  it("changes only the type and rejects unknown values", async () => {
    const { Hono } = await import("hono");
    const { projects } = await import("../../src/worker/routes/projects");
    const { createD1 } = await import("./sqlite-adapter");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
      INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 1, 1, 1, '10357-1', 'AMC');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const put = (type: string) => app.request("/projects/1/type", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type }) }, { DB: d1 } as never);
    expect((await put("bogus")).status).toBe(400);
    expect((await put("amc")).status).toBe(200);
    expect(raw.prepare("SELECT type, status, description FROM projects WHERE id = 1").get()).toEqual({ type: "amc", status: "open", description: "AMC" });
  });
});

describe("AMC projects view (#1021)", () => {
  it("lists projects typed AMC or with AMC in the name", async () => {
    const { Hono } = await import("hono");
    const { projects } = await import("../../src/worker/routes/projects");
    const { createD1 } = await import("./sqlite-adapter");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
      INSERT INTO clients (id, code, name) VALUES (1, '129', 'Dusit');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, type) VALUES
        (1, 1, 1, 1, '129-1', 'AMC Dusit Hotel 2027', 'supply'),
        (2, 1, 1, 2, '129-2', 'Safety Valve', 'supply'),
        (3, 1, 1, 3, '129-3', 'Yearly contract', 'amc');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const r = await app.request("/projects?type=amc", {}, { DB: d1 } as never);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { rows: { code: string }[] };
    expect(body.rows.map((x) => x.code).sort()).toEqual(["129-1", "129-3"]);
  });
});

describe("project code typed by hand (#1199)", () => {
  it("uses a typed code on create and edit, refuses a taken one, and a client code change leaves it alone", async () => {
    const { Hono } = await import("hono");
    const { projects } = await import("../../src/worker/routes/projects");
    const { clients } = await import("../../src/worker/routes/clients");
    const { createD1 } = await import("./sqlite-adapter");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
      INSERT INTO clients (id, code, name) VALUES (1, '200', 'Petro White');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 1, 1, 1, '200-1', 'Boiler Services');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    app.route("/clients", clients as never);
    const call = async (method: string, path: string, json: unknown) => {
      const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }, { DB: d1 } as never);
      return { status: res.status, body: (await res.json()) as { code?: string; error?: string } };
    };
    const project = (description: string, code?: string) => ({ clientId: 1, divisionId: 1, description, type: "supply", status: "open", currency: "QAR", code });
    const codes = () => (raw.prepare("SELECT code FROM projects ORDER BY id").all() as { code: string }[]).map((r) => r.code);

    expect((await call("POST", "/projects", project("Auto"))).body.code).toBe("200-2");
    expect((await call("POST", "/projects", project("Typed", "200-15"))).body.code).toBe("200-15");
    expect((await call("POST", "/projects", project("Taken", "200-1"))).status).toBe(409);
    expect((await call("PUT", "/projects/2", project("Auto", "OLD-JOB-9"))).status).toBe(200);
    expect((await call("PUT", "/projects/2", project("Auto", "200-15"))).status).toBe(409);
    expect((await call("PUT", "/projects/2", project("Auto renamed"))).status).toBe(200); // no code sent: kept
    expect(codes()).toEqual(["200-1", "OLD-JOB-9", "200-15"]);

    // #1128 still renumbers codes that start with the client code; OLD-JOB-9 stays.
    expect((await call("PUT", "/clients/1", { code: "300", name: "Petro White", type: "company", country: "Qatar", currency: "QAR", status: "active" })).status).toBe(200);
    expect(codes()).toEqual(["300-1", "OLD-JOB-9", "300-15"]);
  });
});
