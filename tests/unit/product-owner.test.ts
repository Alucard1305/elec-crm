import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { products } from "../../src/worker/routes/products";
import { createD1 } from "./sqlite-adapter";

// Dad #1571, #1586, #1647: a plain user sees only their own products; Admins see all and set the owner.
const base = { email: "x@example.com", name: "X", defaultDivisionId: null, hasPassword: true, mustChangePassword: false, approverDivisionIds: [], permissions: {} };
const admin: CurrentUser = { ...base, id: 1, isSuperAdmin: false, isAdmin: true };
const ann: CurrentUser = { ...base, id: 2, isSuperAdmin: false, isAdmin: false };
const bob: CurrentUser = { ...base, id: 3, isSuperAdmin: false, isAdmin: false };

describe("products per user (#1571)", () => {
  it("shows a plain user only their own products", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name) VALUES (1, 'a@example.com', 'Admin'), (2, 'ann@example.com', 'Ann'), (3, 'bob@example.com', 'Bob');
      INSERT INTO products (id, code, description) VALUES (1, 'OLD', 'Existing product');
    `);
    let user = ann;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("user", user);
      await next();
    });
    app.route("/products", products);
    const call = (path: string, init: RequestInit = {}) => app.request(path, init, { DB: d1 } as never);
    const codes = async () => ((await (await call("/products")).json()) as { rows: { code: string }[] }).rows.map((r) => r.code);
    const post = (json: unknown) => call("/products", { method: "POST", body: JSON.stringify(json), headers: { "content-type": "application/json" } });

    // Ann adds a product, even claiming Bob as owner: it is hers.
    const created = await post({ code: "ANN1", description: "Ann's item", addedBy: 3 });
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };
    expect((raw.prepare("SELECT added_by FROM products WHERE id = ?").get(id) as { added_by: number }).added_by).toBe(2);
    expect(await codes()).toEqual(["ANN1"]); // Dad #1647: the unowned OLD is not hers

    // Dad #1645: a plain user cannot switch Active off, on create or on edit.
    const active = () => (raw.prepare("SELECT is_active FROM products WHERE id = ?").get(id) as { is_active: number }).is_active;
    expect(active()).toBe(1);
    const put = await call(`/products/${id}`, { method: "PUT", body: JSON.stringify({ code: "ANN1", description: "Ann's item", isActive: false }), headers: { "content-type": "application/json" } });
    expect(put.status).toBe(200);
    expect(active()).toBe(1);

    // Bob owns nothing, so sees nothing; Ann's answers 404 (also in the line-item search).
    user = bob;
    expect(await codes()).toEqual([]);
    expect((await call(`/products/${id}`)).status).toBe(404);
    expect(((await (await call("/products/search?q=item")).json()) as { results: unknown[] }).results).toEqual([]);
    expect((await call("/products/users")).status).toBe(403);

    // The Admin sees both and can list the owners.
    user = admin;
    expect(await codes()).toEqual(["ANN1", "OLD"]);
    expect(((await (await call("/products/users")).json()) as { label: string }[]).map((u) => u.label)).toEqual(["Admin", "Ann", "Bob"]);
  });
});

describe("suppliers per user (#1657)", () => {
  it("shows a plain user only their own suppliers, and those suppliers' products", async () => {
    const { suppliers } = await import("../../src/worker/routes/suppliers");
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name) VALUES (1, 'a@example.com', 'Admin'), (2, 'ann@example.com', 'Ann'), (3, 'bob@example.com', 'Bob');
      INSERT INTO suppliers (id, code, name, country) VALUES (1, '100', 'OLD SUPPLIER', 'QATAR');
      INSERT INTO products (id, code, description, default_supplier_id) VALUES (1, 'OLD', 'Existing product', 1);
    `);
    let user = ann;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("user", user);
      await next();
    });
    app.route("/suppliers", suppliers);
    app.route("/products", products);
    const call = (path: string, init: RequestInit = {}) => app.request(path, init, { DB: d1 } as never);
    const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
    const names = async () => ((await (await call("/suppliers")).json()) as { rows: { name: string }[] }).rows.map((r) => r.name);
    const options = async () => ((await (await call("/suppliers/options")).json()) as { label: string }[]).map((o) => o.label);
    const codes = async () => ((await (await call("/products")).json()) as { rows: { code: string }[] }).rows.map((r) => r.code);

    // Ann adds a supplier, even claiming Bob: it is hers. The unowned OLD SUPPLIER is for Admins.
    const created = await call("/suppliers", json("POST", { code: "200", name: "SAILUOKE", country: "CHINA", addedBy: 3 }));
    expect(created.status).toBe(201);
    const { id } = (await created.json()) as { id: number };
    expect((raw.prepare("SELECT added_by AS a FROM suppliers WHERE id = ?").get(id) as { a: number }).a).toBe(2);
    expect(await names()).toEqual(["SAILUOKE"]);
    expect(await options()).toEqual(["SAILUOKE (200)"]);
    expect((await call("/suppliers/1")).status).toBe(404);
    expect((await call("/suppliers/1", json("PUT", { code: "100", name: "X", country: "QATAR" }))).status).toBe(404);

    // A product of her supplier, added by an Admin, is hers to see; her edit keeps her as owner.
    raw.exec(`INSERT INTO products (id, code, description, default_supplier_id) VALUES (2, 'SAIL1', 'Valve', ${id})`);
    expect(await codes()).toEqual(["SAIL1"]);
    expect((await call(`/suppliers/${id}`, json("PUT", { code: "200", name: "SAILUOKE FLUID", country: "CHINA", addedBy: 3 }))).status).toBe(200);
    expect((raw.prepare("SELECT added_by AS a FROM suppliers WHERE id = ?").get(id) as { a: number }).a).toBe(2);

    // Bob sees none of it.
    user = bob;
    expect(await names()).toEqual([]);
    expect(await codes()).toEqual([]);
    expect((await call(`/suppliers/${id}`)).status).toBe(404);

    // The Admin sees everything and can hand OLD SUPPLIER to Bob, who then sees it and its product.
    user = admin;
    expect(await names()).toEqual(["OLD SUPPLIER", "SAILUOKE FLUID"]);
    expect((await call("/suppliers/1", json("PUT", { code: "100", name: "OLD SUPPLIER", country: "QATAR", addedBy: 3 }))).status).toBe(200);
    user = bob;
    expect(await names()).toEqual(["OLD SUPPLIER"]);
    expect(await codes()).toEqual(["OLD"]);
  });
});

describe("Rate QAR from the list (#1678)", () => {
  it("lets only Admins set the Rate QAR, and Cost QAR follows it", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name) VALUES (1, 'a@example.com', 'Admin'), (2, 'ann@example.com', 'Ann');
      INSERT INTO products (id, code, description, cost_price, cost_currency, added_by) VALUES (1, 'P1', 'Item', 10000, 'USD', 2);
    `);
    let user = ann;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("user", user);
      await next();
    });
    app.route("/products", products);
    const put = (value: unknown) => app.request("/products/1/rate-qar", { method: "PUT", body: JSON.stringify({ value }), headers: { "content-type": "application/json" } }, { DB: d1 } as never);
    const rate = () => (raw.prepare("SELECT rate_qar_milli AS r FROM products WHERE id = 1").get() as { r: number | null }).r;

    expect((await put(3640)).status).toBe(403); // Ann owns it but is not an Admin
    expect(rate()).toBeNull();

    user = admin;
    expect((await put(0)).status).toBe(400);
    expect((await put(3640)).status).toBe(200);
    expect(rate()).toBe(3640);
    const list = (await (await app.request("/products", {}, { DB: d1 } as never)).json()) as { rows: { costQar: number }[] };
    expect(list.rows[0]!.costQar).toBe(36400); // 100.00 USD × 3.64
    expect((await put(null)).status).toBe(200);
    expect(rate()).toBeNull();
  });
});
