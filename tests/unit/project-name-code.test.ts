import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { createTestDb } from "./sqlite-adapter";
import { stripProjectCode } from "../../src/worker/routes/projects";
import { splitProjectName } from "../../src/shared/entities";

describe("project name without its own code (#1071)", () => {
  it("strips a typed code prefix, keeps everything else", () => {
    expect(stripProjectCode("516", "516-1 - Panel Oxygen 300 Bar")).toBe("Panel Oxygen 300 Bar");
    expect(stripProjectCode("516", "516-12-Panel")).toBe("Panel");
    expect(stripProjectCode("516", "516-1")).toBe("516-1");
    expect(stripProjectCode("516", "AMC 516-1 - X")).toBe("AMC 516-1 - X");
    expect(stripProjectCode("51", "516-1 - X")).toBe("516-1 - X");
  });

  it("migration 0031 cleans names that repeat the code", () => {
    const { raw } = createTestDb();
    raw.exec(`
      INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'eq-technical', 'EQ Technical', 'EQ');
      INSERT INTO clients (id, code, name) VALUES (1, '516', 'BAE');
      INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES
        (1, 1, 1, 1, '516-1', '516-1 - Panel Oxygen 300 Bar'),
        (2, 1, 1, 2, '516-2', '516-2'),
        (3, 1, 1, 3, '516-3', 'Safety Valve');
    `);
    raw.exec(fs.readFileSync(path.resolve(__dirname, "../../migrations/0031_project_name_no_code.sql"), "utf8"));
    expect(raw.prepare("SELECT description FROM projects ORDER BY id").all().map((r) => (r as { description: string }).description)).toEqual([
      "Panel Oxygen 300 Bar",
      "516-2",
      "Safety Valve",
    ]);
  });
});

describe("one free Project name box (#1259)", () => {
  it("takes the first word as the code", () => {
    expect(splitProjectName("279-49 - Water")).toEqual({ code: "279-49", description: "Water" });
    expect(splitProjectName("  279-49 Water pump - Level 2 ")).toEqual({ code: "279-49", description: "Water pump - Level 2" });
    expect(splitProjectName("279-49 -Water")).toEqual({ code: "279-49", description: "Water" });
    expect(splitProjectName("279-49")).toEqual({ code: "279-49", description: "" });
    expect(splitProjectName("   ")).toEqual({ code: "", description: "" });
  });
});
