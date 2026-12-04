import { describe, expect, it } from "vitest";
import { insertProjectStatement } from "../../src/worker/routes/projects";
import { createTestDb } from "./sqlite-adapter";

describe("project codes", () => {
  it("numbers projects per client and keeps imported numbers", async () => {
    const { db, raw } = createTestDb();
    raw.exec(`INSERT INTO divisions (id, slug, name, legal_name) VALUES (1,'eq-technical','EQ Technical','EQ Technical W.L.L.')`);
    raw.exec(`INSERT INTO clients (id, code, name) VALUES (1,'10357','Vendome'), (2,'10358','Other')`);
    const d1 = db as unknown as D1Database;
    const add = (clientId: number, description: string, seq?: number) =>
      insertProjectStatement(d1, { clientId, divisionId: 1, description, type: "supply", status: "open" }, 1, seq).first<{ code: string }>();
    expect((await add(1, "FIRST"))?.code).toBe("10357-1");
    expect((await add(1, "SECOND"))?.code).toBe("10357-2");
    expect((await add(2, "OTHER CLIENT"))?.code).toBe("10358-1");
    expect((await add(1, "IMPORTED", 7))?.code).toBe("10357-7");
    expect((await add(1, "AFTER IMPORT"))?.code).toBe("10357-8");
    await expect(add(1, "DUPLICATE", 7)).rejects.toThrow(/UNIQUE/);
  });
});
