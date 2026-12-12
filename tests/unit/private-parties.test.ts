import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { clients } from "../../src/worker/routes/clients";
import { suppliers } from "../../src/worker/routes/suppliers";
import { projects } from "../../src/worker/routes/projects";
import { search } from "../../src/worker/routes/search";
import { createD1 } from "./sqlite-adapter";

// Dad #821: clients and suppliers ticked "Super Admin only" are invisible to Admins and users, with their projects.
const base = { email: "x@example.com", name: "X", defaultDivisionId: null, hasPassword: true, mustChangePassword: false, approverDivisionIds: [], permissions: {} };
const superAdmin: CurrentUser = { ...base, id: 1, isSuperAdmin: true, isAdmin: false };
const admin: CurrentUser = { ...base, id: 2, isSuperAdmin: false, isAdmin: true };

describe("Super Admin only clients and suppliers (#821)", () => {
  it("hides them, and their projects, from everyone but a Super Admin", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'EQ');
      INSERT INTO users (id, email, name) VALUES (1, 's@example.com', 'Super'), (2, 'a@example.com', 'Admin');
      INSERT INTO clients (id, code, name) VALUES (1, '100', 'Open client'), (2, '200', 'Secret client');
      INSERT INTO suppliers (id, code, name) VALUES (1, 'S1', 'Open supplier'), (2, 'S2', 'Secret supplier');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 1, 1, 1, '100-1', 'a'), (2, 1, 2, 1, '200-1', 'b');
    `);
    let user = superAdmin;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("user", user);
      await next();
    });
    app.route("/clients", clients);
    app.route("/suppliers", suppliers);
    app.route("/projects", projects);
    app.route("/search", search);
    const call = (path: string, init: RequestInit = {}) => app.request(path, init, { DB: d1 } as never);
    const json = async (path: string) => (await (await call(path)).json()) as never;
    const put = (path: string, value: unknown) => call(path, { method: "PUT", body: JSON.stringify({ value }), headers: { "content-type": "application/json" } });

    // Only a Super Admin can tick it.
    user = admin;
    expect((await put("/clients/2/private", true)).status).toBe(403);
    user = superAdmin;
    expect((await put("/clients/2/private", "yes")).status).toBe(400);
    expect((await put("/clients/2/private", true)).status).toBe(200);
    expect((await put("/suppliers/2/private", true)).status).toBe(200);

    // The Super Admin still sees everything.
    expect(((await json("/clients")) as { rows: unknown[] }).rows.length).toBe(2);
    expect((await call("/clients/2")).status).toBe(200);
    expect((await call("/projects/2")).status).toBe(200);

    // An Admin does not.
    user = admin;
    expect(((await json("/clients")) as { rows: { code: string }[] }).rows.map((r) => r.code)).toEqual(["100"]);
    expect(((await json("/suppliers")) as { rows: { code: string }[] }).rows.map((r) => r.code)).toEqual(["S1"]);
    expect(((await json("/suppliers/options")) as { code: string }[]).map((r) => r.code)).toEqual(["S1"]);
    expect(((await json("/projects")) as { rows: { code: string }[] }).rows.map((r) => r.code)).toEqual(["100-1"]);
    expect((await call("/clients/2")).status).toBe(404);
    expect((await call("/suppliers/2")).status).toBe(404);
    expect((await call("/projects/2")).status).toBe(404);
    expect((await put("/clients/2", {})).status).not.toBe(200);
    const found = ((await json("/search?q=20")) as { results: { title: string }[] }).results.map((r) => r.title);
    expect(found).toEqual([]);

    // Unticking brings it back.
    user = superAdmin;
    expect((await put("/clients/2/private", false)).status).toBe(200);
    user = admin;
    expect((await call("/clients/2")).status).toBe(200);
  });
});

// Dad #879: products ticked "Super Admin only" are hidden from Admins and users (list, search, record).
describe("Super Admin only products (#879)", () => {
  it("hides them from everyone but a Super Admin", async () => {
    const { products } = await import("../../src/worker/routes/products");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name) VALUES (1, 's@example.com', 'Super'), (2, 'a@example.com', 'Admin');
      INSERT INTO products (id, code, description) VALUES (1, 'P1', 'Open boiler'), (2, 'P2', 'Secret boiler');
    `);
    let user = superAdmin;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("user", user);
      await next();
    });
    app.route("/products", products);
    app.route("/search", search);
    const call = (path: string, init: RequestInit = {}) => app.request(path, init, { DB: d1 } as never);
    const codes = async (path: string) => (((await (await call(path)).json()) as { rows?: { code: string }[]; results?: { code?: string; title?: string }[] }).rows ?? []).map((r) => r.code);
    const put = (value: unknown) => call("/products/2/private", { method: "PUT", body: JSON.stringify({ value }), headers: { "content-type": "application/json" } });

    user = admin;
    expect((await put(true)).status).toBe(403);
    user = superAdmin;
    expect((await put(true)).status).toBe(200);
    expect(await codes("/products")).toEqual(["P1", "P2"]);

    user = admin;
    expect(await codes("/products")).toEqual(["P1"]);
    expect((await call("/products/2")).status).toBe(404);
    const found = ((await (await call("/products/search?q=boiler")).json()) as { results: { code: string }[] }).results.map((r) => r.code);
    expect(found).toEqual(["P1"]);
    const global = ((await (await call("/search?q=P")).json()) as { results: { title: string }[] }).results.map((r) => r.title);
    expect(global.some((t) => t.includes("P2"))).toBe(false);
  });
});
