import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import { suppliers } from "../../src/worker/routes/suppliers";
import { createD1 } from "./sqlite-adapter";

// Dad #1683: suppliers renumbered from 0001 in their old code order; new ones get the next four-digit number.
describe("supplier codes from 0001 (#1683)", () => {
  it("renumbers in the old order and suggests the next code", async () => {
    const { d1, raw } = createD1(); // all migrations already applied to an empty table
    raw.exec(`
      INSERT INTO suppliers (id, code, name, country, status) VALUES
        (7, '1001', 'HAIER COMPANY', 'CHINA', 'active'), (12, '1234', 'GASCO', 'QATAR', 'active'), (8, '5262', 'SAILUOKE', 'CHINA', 'active'),
        (11, '5323', 'GARIONI', 'ITALY', 'active'), (9, '5326', 'PHE THERMAL', 'ITALY', 'active'), (10, '5334', 'CIPRIANI', 'ITALY', 'active'),
        (13, '999', 'OLD GONE', 'QATAR', 'deleted'), (14, 'ABC', 'TEXT CODE', 'QATAR', 'active');
    `);
    raw.exec(readFileSync(path.resolve(__dirname, "../../migrations/0048_supplier_codes_from_0001.sql"), "utf8"));
    const rows = raw.prepare("SELECT code, name FROM suppliers ORDER BY code").all() as { code: string; name: string }[];
    expect(rows.map((r) => `${r.code} ${r.name}`)).toEqual([
      "0001 HAIER COMPANY", "0002 GASCO", "0003 SAILUOKE", "0004 GARIONI", "0005 PHE THERMAL", "0006 CIPRIANI", "0007 TEXT CODE", "0008 OLD GONE",
    ]);

    const app = new Hono<AppEnv>();
    app.route("/suppliers", suppliers);
    const next = (await (await app.request("/suppliers/next-code", {}, { DB: d1 } as never)).json()) as { code: string };
    expect(next.code).toBe("0009");
  });
});
