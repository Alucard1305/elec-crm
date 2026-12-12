import { describe, expect, it, beforeEach } from "vitest";
import { formatDocNumber, parseDocNumber, formatRevision, numberingYear } from "@shared/numbering";
import { allocateNumber, configureSequence } from "../../src/worker/lib/numbering";
import { createTestDb } from "./sqlite-adapter";
import type { DatabaseSync } from "node:sqlite";

describe("formatDocNumber", () => {
  it("formats YY-NNN with padding", () => {
    expect(formatDocNumber(2026, 1)).toBe("26-001");
    expect(formatDocNumber(2026, 42)).toBe("26-042");
    expect(formatDocNumber(2026, 1002)).toBe("26-1002");
    expect(formatDocNumber(2027, 1, 4)).toBe("27-0001");
    expect(formatDocNumber(2030, 5, 1)).toBe("30-5");
  });
  it("puts the year last on purchase orders (#899)", () => {
    expect(formatDocNumber(2026, 1, 3, "supplier_po")).toBe("001-26");
    expect(formatDocNumber(2026, 1, 3, "client_po")).toBe("001-26");
    expect(formatDocNumber(2026, 1, 3, "invoice")).toBe("26-001");
  });
  it("rejects invalid input", () => {
    expect(() => formatDocNumber(2026, 0)).toThrow();
    expect(() => formatDocNumber(26, 1)).toThrow();
    expect(() => formatDocNumber(2026, 1, 0)).toThrow();
  });
  it("parses and labels", () => {
    expect(parseDocNumber("26-1002")).toEqual({ yy: 26, seq: 1002 });
    expect(parseDocNumber("PO-1")).toBeNull();
    expect(formatRevision(2)).toBe("REV. 2");
    expect(numberingYear("2027-01-01")).toBe(2027);
  });
});

describe("allocateNumber (database)", () => {
  let db: ReturnType<typeof createTestDb>["db"];
  let raw: DatabaseSync;
  beforeEach(() => {
    ({ db, raw } = createTestDb());
    raw.exec(`INSERT INTO divisions (id, slug, name, legal_name) VALUES (1,'elec-qatar','Elec Qatar','Elec Qatar W.L.L.'), (2,'eq-technical','EQ Technical','EQ Technical W.L.L.')`);
  });

  it("starts at 001 and counts up", async () => {
    expect((await allocateNumber(db, 1, "invoice", 2026)).number).toBe("26-001");
    expect((await allocateNumber(db, 1, "invoice", 2026)).number).toBe("26-002");
    expect((await allocateNumber(db, 1, "invoice", 2026)).number).toBe("26-003");
  });

  it("keeps separate sequences per division and per document type", async () => {
    await allocateNumber(db, 1, "invoice", 2026);
    await allocateNumber(db, 1, "invoice", 2026);
    expect((await allocateNumber(db, 2, "invoice", 2026)).number).toBe("26-001");
    expect((await allocateNumber(db, 1, "estimate", 2026)).number).toBe("26-001");
    expect((await allocateNumber(db, 1, "invoice", 2026)).number).toBe("26-003");
  });

  it("restarts every year and keeps the configured padding", async () => {
    await configureSequence(db, 1, "estimate", 2026, 1002, 3);
    expect((await allocateNumber(db, 1, "estimate", 2026)).number).toBe("26-1002");
    expect((await allocateNumber(db, 1, "estimate", 2026)).number).toBe("26-1003");
    expect((await allocateNumber(db, 1, "estimate", 2027)).number).toBe("27-001");
    await configureSequence(db, 1, "estimate", 2028, 1, 4);
    expect((await allocateNumber(db, 1, "estimate", 2028)).number).toBe("28-0001");
    // 2029 copies padding 4 from 2028
    expect((await allocateNumber(db, 1, "estimate", 2029)).number).toBe("29-0001");
  });

  it("continues from the old system's starting number", async () => {
    await configureSequence(db, 2, "supplier_po", 2026, 986);
    expect((await allocateNumber(db, 2, "supplier_po", 2026)).number).toBe("986-26");
  });

  it("never lets the next number go backwards (no reuse)", async () => {
    await allocateNumber(db, 1, "invoice", 2026);
    await allocateNumber(db, 1, "invoice", 2026);
    await expect(configureSequence(db, 1, "invoice", 2026, 1)).rejects.toThrow(/already used/);
  });

  it("hands out unique, gap-free numbers under concurrent requests", async () => {
    const results = await Promise.all(Array.from({ length: 50 }, () => allocateNumber(db, 1, "payment", 2026)));
    const seqs = results.map((r) => r.seq).sort((a, b) => a - b);
    expect(new Set(seqs).size).toBe(50);
    expect(seqs[0]).toBe(1);
    expect(seqs[49]).toBe(50);
  });
});
