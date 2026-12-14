import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import { search } from "../../src/worker/routes/search";
import { createD1 } from "./sqlite-adapter";

describe("global search by division (#1134)", () => {
  it("shows only the selected company's projects, all of them with no company selected", async () => {
    const { d1, raw } = createD1();
    raw.exec(`
      INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (2, 'eq-technical', 'EQ Technical', 'EQT'), (3, 'carlen', 'Carlen Pools', 'CP');
      INSERT INTO clients (id, code, name) VALUES (1, '279', 'St Regis');
      INSERT INTO projects (id, division_id, client_id, seq, code, description, status) VALUES (1, 2, 1, 1, '279-54', 'Boiler', 'open'), (2, 3, 1, 2, '279-55', 'Pool', 'open');
    `);
    const app = new Hono();
    app.use("*", async (c, next) => {
      c.set("user" as never, { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as never);
      await next();
    });
    app.route("/search", search as never);
    const env = { DB: d1 } as never;
    const projects = async (qs: string) =>
      ((await (await app.request(`/search?q=279${qs}`, {}, env)).json()) as { results: { kind: string }[] }).results.filter((r) => r.kind === "project");
    expect(await projects("")).toHaveLength(2);
    expect(await projects("&divisionId=3")).toHaveLength(1);
  });
});
