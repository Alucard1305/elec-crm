import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createD1 } from "./sqlite-adapter";

// Dad #836/#838/#840: migration 0024 loads Villa Luqta and Wakrah under Dad's clients 1170 and 1174, once, and never on the demo data.
const sql = readFileSync(path.resolve(__dirname, "../../migrations/0024_uc_units_luqta_wakrah.sql"), "utf8")
  .replaceAll("--> statement-breakpoint", "")
  .split("\n")
  .filter((l) => !l.startsWith("--"))
  .join("\n");
const inserts = sql.split(/;\s*\n/).filter((s) => s.trimStart().startsWith("INSERT")).join(";\n") + ";";

describe("Urban Capital units import (migration 0024)", () => {
  it("creates the two properties and their 14 units with Dad's amounts, and is safe to run twice", () => {
    const { raw } = createD1(); // all migrations ran already: no clients 1170/1174, so nothing was loaded
    expect(raw.prepare("SELECT COUNT(*) AS n FROM uc_units").get()).toEqual({ n: 0 });
    raw.exec(`
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (4, 'urban-capital', 'Urban Capital', 'Urban Capital Real Estate W.L.L.');
      INSERT INTO clients (id, code, name) VALUES (66, '1170', '1170-1 - Villa Luqta 4 Units'), (67, '1174', '1174-1 - Wakrah Building 10 Units');
    `);
    raw.exec(inserts);
    raw.exec(inserts); // a second run adds nothing
    const props = raw.prepare("SELECT code, client_id AS clientId, division_id AS div, uc_landlord AS landlord, uc_ground_rent AS ground FROM projects ORDER BY code").all();
    expect(props).toEqual([
      { code: "1170-1", clientId: 66, div: 4, landlord: "JASSIM AL KATER", ground: 750000 },
      { code: "1174-1", clientId: 67, div: 4, landlord: "MOHAMMED AL QADI", ground: 3500000 },
    ]);
    const sums = raw.prepare("SELECT p.code, COUNT(*) AS n, SUM(u.owner_rent) AS owner, SUM(u.tenant_pays_kahramaa) AS k, SUM(u.furnished) AS f FROM uc_units u JOIN projects p ON p.id = u.project_id GROUP BY p.code ORDER BY p.code").all();
    expect(sums).toEqual([
      { code: "1170-1", n: 4, owner: 750000, k: 4, f: 4 },
      { code: "1174-1", n: 10, owner: 3525000, k: 8, f: 8 },
    ]);
    expect(raw.prepare("SELECT description, monthly_costs AS wifi FROM uc_units WHERE code = '1174-1-4'").get()).toEqual({ description: "2BHK - UF - Google", wifi: 4400 });
  });
});
