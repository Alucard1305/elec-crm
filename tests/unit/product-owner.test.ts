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
