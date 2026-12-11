import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { MODULES } from "../../src/shared/modules";
import { clients } from "../../src/worker/routes/clients";
import { core } from "../../src/worker/routes/core";
import { createD1 } from "./sqlite-adapter";

// #779: a user restricted to Urban Capital must not see the other companies or their clients.
const hideAll = (divisionId: string) => Object.fromEntries(MODULES.filter((m) => m.perDivision).map((m) => [m.key, { [divisionId]: "none" as const }]));
const ucOnly: CurrentUser = {
  id: 2, email: "hm@example.com", name: "HM", isSuperAdmin: false, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, approverDivisionIds: [],
  permissions: Object.fromEntries(Object.entries(hideAll("1")).map(([k, v]) => [k, { ...v, "4": "edit" as const }])),
};

describe("division access (#779)", () => {
  it("lists only visible companies and their clients", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'EQ'), (4, 'urban-capital', 'Urban Capital', 'UC');
      INSERT INTO clients (id, code, name) VALUES (1, '100', 'EQ only'), (2, '200', 'UC tenant'), (3, '300', 'Both'), (4, '400', 'No division');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 1, 1, 1, '100-1', 'a'), (2, 4, 2, 1, '200-1', 'b'), (3, 1, 3, 1, '300-1', 'c'), (4, 4, 3, 2, '300-2', 'd');
    `);
    let user = ucOnly;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("user", user);
      await next();
    });
    app.route("/", core);
    app.route("/clients", clients);
    const get = async (path: string) => (await (await app.request(path, {}, { DB: d1 } as never)).json()) as never;

    expect((await get("/divisions") as { slug: string }[]).map((d) => d.slug)).toEqual(["urban-capital"]);
    expect((await get("/clients") as { rows: { code: string }[] }).rows.map((r) => r.code).sort()).toEqual(["200", "300", "400"]);

    user = { ...ucOnly, isAdmin: true };
    expect(((await get("/divisions")) as unknown[]).length).toBe(2);
    expect(((await get("/clients")) as { rows: unknown[] }).rows.length).toBe(4);
  });
});
