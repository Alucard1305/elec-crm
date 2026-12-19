import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { projects } from "../../src/worker/routes/projects";
import { createD1 } from "./sqlite-adapter";

describe("project calendar (#1090, #1097, #1110)", () => {
  it("lists open projects only, never the Urban Capital units, and saves, clears and reads month cells and the Division column", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQT'), (2, 'urban-capital', 'Urban Capital', 'UC');
      INSERT INTO clients (id, code, name) VALUES (1, '334', 'Waldorf'), (2, '900', 'Landlord');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, status) VALUES
        (1, 1, 1, 1, '334-1', 'Pump', 'open'), (2, 1, 1, 2, '334-2', 'Boiler', 'completed'), (4, 1, 1, 3, '334-3', 'Valve', 'open'), (3, 2, 2, 1, '900-1', 'Flat 4', 'open');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const env = { DB: d1 } as never;
    const put = (id: number, body: object) => app.request(`/projects/${id}/calendar`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, env);
    const get = async (year: number) => ((await (await app.request(`/projects/calendar?year=${year}`, {}, env)).json()) as { rows: { id: number; months: Record<string, string>; calendarDivision: string | null }[] }).rows;

    expect((await put(1, { year: 2027, month: 3, text: "  2 pumps  " })).status).toBe(200);
    expect((await put(1, { year: 2027, month: 4, text: "valves" })).status).toBe(200);
    expect((await put(1, { year: 2027, month: 4, text: "" })).status).toBe(200);
    expect((await put(1, { year: 2027, month: 0, text: "EQ TECH" })).status).toBe(200);
    expect((await put(1, { year: 2027, month: 13, text: "x" })).status).toBe(400);
    expect((await put(99, { year: 2027, month: 1, text: "x" })).status).toBe(404);

    const rows = await get(2027);
    expect(rows.map((r) => r.id)).toEqual([1, 4]);
    expect(rows[0]).toMatchObject({ months: { 3: "2 pumps" }, calendarDivision: "EQ TECH" });
    expect((await get(2028))[0]).toMatchObject({ months: {}, calendarDivision: "EQ TECH" });

    // Dad #1175: the Amount shows in the Start date month unless that cell was typed.
    raw.exec("UPDATE projects SET amount = 20621000, start_date = '2027-03-15' WHERE id IN (1, 4)");
    const filled = await get(2027);
    expect(filled[0]!.months).toEqual({ 3: "2 pumps" });
    expect(filled[1]!.months).toEqual({ 3: "206210.00" });
    expect((await get(2028))[1]!.months).toEqual({});
  });

  it("places a project by its Calendar month and fills an empty Division from the project's division (#1665, #1671)", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'EQ'), (2, 'eq-technical', 'EQ Technical', 'EQT');
      INSERT INTO clients (id, code, name) VALUES (1, '856', 'Four Seasons');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, status, amount, start_date, calendar_month, tracker_division, calendar_division) VALUES
        (1, 1, 1, 1, '856-1', 'Filters', 'completed', 1162000, '2020-08-04', '2020-08', 'COOLING DIVISION', NULL),
        (2, 2, 1, 2, '856-2', 'Pump', 'open', 50000, '2026-02-01', NULL, NULL, NULL),
        (3, 2, 1, 3, '856-3', 'Valve', 'open', 30000, '2026-05-01', '2026-07', NULL, 'EQ TECH'),
        (4, 1, 1, 4, '856-4', 'Panel', 'open', NULL, NULL, NULL, NULL, NULL);
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const env = { DB: d1 } as never;
    const get = async (year: number) => ((await (await app.request(`/projects/calendar?year=${year}`, {}, env)).json()) as { rows: { id: number; months: Record<string, string>; calendarDivision: string | null }[] }).rows;

    // 2020: the completed project whose order came in August 2020 (Amount in August, Division from its Tracker division), plus the open ones without a Calendar month.
    const y2020 = await get(2020);
    expect(y2020.map((r) => r.id)).toEqual([1, 2, 4]);
    expect(y2020[0]).toMatchObject({ months: { 8: "11620.00" }, calendarDivision: "Cooling" });
    // 2026: open projects without a Calendar month as before, plus 856-3 placed in July (not its May start); a typed Division wins.
    const y2026 = await get(2026);
    expect(y2026.map((r) => r.id)).toEqual([2, 3, 4]);
    expect(y2026[0]).toMatchObject({ months: { 2: "500.00" }, calendarDivision: "Technical" });
    expect(y2026[1]).toMatchObject({ months: { 7: "300.00" }, calendarDivision: "EQ TECH" });
    expect(y2026[2]).toMatchObject({ months: {}, calendarDivision: null });
    expect((await get(2027)).map((r) => r.id)).toEqual([2, 4]);
  });

  it("is for Super Admins only (#1115)", async () => {
    const { d1 } = createD1();
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 2, email: "staff@example.com", name: "Staff", isSuperAdmin: false, isAdmin: true, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const env = { DB: d1 } as never;
    expect((await app.request("/projects/calendar?year=2027", {}, env)).status).toBe(403);
    const put = await app.request("/projects/1/calendar", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ year: 2027, month: 1, text: "x" }) }, env);
    expect(put.status).toBe(403);
  });

  it("deletes a project with nothing linked, keeps one with expenses, Super Admin only (#1184)", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1), (2, 'staff@example.com', 'Staff', 0);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQT');
      INSERT INTO clients (id, code, name) VALUES (1, '737', 'Qabila');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, status) VALUES (1, 1, 1, 5, '737-5', 'Boiler', 'open'), (2, 1, 1, 4, '737-4', 'Hot water', 'open');
      INSERT INTO project_calendar (project_id, year, month, text) VALUES (1, 2027, 3, 'x');
      INSERT INTO expenses (division_id, project_id, expense_date, category, description, amount, method, status) VALUES (1, 2, '2026-02-02', 'Transport', 'Truck', 30000, 'cash', 'approved');
    `);
    let superAdmin = false;
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: superAdmin ? 1 : 2, email: "x@example.com", name: "X", isSuperAdmin: superAdmin, isAdmin: true, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/projects", projects as never);
    const env = { DB: d1 } as never;
    const del = (id: number) => app.request(`/projects/${id}`, { method: "DELETE" }, env);

    expect((await del(1)).status).toBe(403);
    superAdmin = true;
    const blocked = await del(2);
    expect(blocked.status).toBe(409);
    expect(((await blocked.json()) as { error: string }).error).toBe("737-4 cannot be deleted: it has 1 cash expenses.");
    expect((await del(1)).status).toBe(200);
    expect(raw.prepare("SELECT id FROM projects").all()).toEqual([{ id: 2 }]);
    expect(raw.prepare("SELECT COUNT(*) AS n FROM project_calendar").get()).toEqual({ n: 0 });
    expect((await del(1)).status).toBe(404);
  });
});
