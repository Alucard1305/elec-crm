import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "./sqlite-adapter";

describe("bank short names (#996, #998)", () => {
  it("migration 0029 sets CBQ and fixes the QNB account name", () => {
    const { raw } = createTestDb();
    raw.exec(`
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQ'), (2, 'carlen-pools', 'Carlen Pools', 'CP');
      INSERT INTO bank_accounts (id, division_id, kind, bank_name, account_name) VALUES
        (1, 1, 'bank', 'COMMERCIAL BANK OF QATAR', 'E Q TECHNICAL'),
        (2, 2, 'bank', 'QATAR NATION ABANK', 'CARLEN POOLS'),
        (3, 1, 'cash', 'Cash', 'Petty Cash'),
        (4, 1, 'bank', 'Qatar National Bank', 'Elec Qatar');
    `);
    const sql = fs.readFileSync(path.resolve(__dirname, "../../migrations/0029_bank_short_name.sql"), "utf8");
    raw.exec(sql.split("\n").filter((l) => !l.startsWith("ALTER")).join("\n"));
    expect(raw.prepare("SELECT id, bank_name, short_name FROM bank_accounts ORDER BY id").all()).toEqual([
      { id: 1, bank_name: "COMMERCIAL BANK OF QATAR", short_name: "CBQ" },
      { id: 2, bank_name: "QATAR NATIONAL BANK", short_name: "QNB" },
      { id: 3, bank_name: "Cash", short_name: null },
      { id: 4, bank_name: "Qatar National Bank", short_name: "QNB" },
    ]);
  });
});
