import { describe, expect, it } from "vitest";
import { idNumber, parseRows, rentMinor, toSql } from "../../scripts/import-uc-tenants";

// Dad #1341: the tenants Excel becomes safe, repeatable SQL.
const head = ["Item", "Property Code", "Property Name", "Room", "Tenant Code", "Tenant Name", "ID Number", "Total Payment of Month (QAR)", "Mail Address"];

describe("import-uc-tenants", () => {
  it("drops IDs Excel turned into 3.8E+11 and reads money in both forms", () => {
    expect(idNumber("3.82026E+11")).toBeNull();
    expect(idNumber("CR:12345")).toBe("CR:12345");
    expect(rentMinor("4650.00")).toBe(465000);
    expect(rentMinor(4100)).toBe(410000);
    expect(() => rentMinor("")).toThrow();
  });

  it("strips the code from the property name and leaves out skipped tenant codes", () => {
    const rows = parseRows([head, [1, "493-1", "493-1 - Villa Ain Khalid 2023", 1, 129, "Test Tenant One", "20000000001", "4300.00", null], [2, "493-1", "493-1 - Villa Ain Khalid 2023", 2, 169, "Test O'Tenant", "20000000002", 1900, "R@X.com"]]);
    expect(rows[0]!.propertyName).toBe("Villa Ain Khalid 2023");
    expect(rows[1]!.email).toBe("r@x.com");
    const sql = toSql(rows, "2026-12-01", new Set(["129"]));
    expect(sql).not.toContain("'Test Tenant One'");
    expect(sql).toContain("'Test O''Tenant'");
    // A tenancy needs the tenant's code and name to match, so a code clash never lands on another client.
    expect(sql).toMatch(/c\.code = '169' AND c\.name = 'Test O''Tenant'/);
  });
});
