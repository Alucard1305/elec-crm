import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createD1 } from "./sqlite-adapter";

describe("clear-business-data.sql", () => {
  it("empties business tables of the demo database and keeps the setup", () => {
    // seed/ is not in git, so build the demo data the same way the deploy does.
    execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/build-seed.ts"], { stdio: "ignore" });
    const { raw } = createD1();
    raw.exec("PRAGMA foreign_keys = ON");
    raw.exec(readFileSync("seed/seed.sql", "utf8"));
    const count = (t: string) => (raw.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
    expect(count("clients")).toBeGreaterThan(0);
    raw.exec("BEGIN");
    raw.exec(readFileSync("scripts/clear-business-data.sql", "utf8"));
    raw.exec("COMMIT");
    for (const t of ["clients", "products", "projects", "invoices", "bank_accounts", "suppliers", "number_sequences"]) expect(count(t)).toBe(0);
    for (const t of ["divisions", "settings", "email_templates"]) expect(count(t)).toBeGreaterThan(0);
    expect(raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });
});
