import { describe, expect, it } from "vitest";
import { autoMatch, buildRow, convertCell, nameKey, parseLooseDate, parseLooseNumber, IMPORT_TARGETS } from "@shared/import";
import { CLIENT_FIELDS, PRODUCT_FIELDS } from "@shared/entities";

describe("parseLooseNumber", () => {
  it.each([
    ["1,900.00", 1900],
    ["1.900,00", 1900],
    ["1,900", 1900],
    ["1.234.567", 1234567],
    ["12,5", 12.5],
    ["0.125", 0.125],
    ["QAR 2,450.75", 2450.75],
    ["-15.5", -15.5],
    ["1 900,5", 1900.5],
  ])("%s → %d", (input, expected) => expect(parseLooseNumber(input)).toBeCloseTo(expected));
  it("rejects text", () => {
    expect(parseLooseNumber("abc")).toBeNull();
    expect(parseLooseNumber("")).toBeNull();
  });
  it("passes numbers through", () => expect(parseLooseNumber(42.5)).toBe(42.5));
});

describe("parseLooseDate", () => {
  it("reads day-first dates and ISO", () => {
    expect(parseLooseDate("04/12/2026")).toBe("2026-12-04");
    expect(parseLooseDate("4.12.26")).toBe("2026-12-04");
    expect(parseLooseDate("2026-01-31")).toBe("2026-01-31");
    expect(parseLooseDate(new Date(Date.UTC(2025, 5, 15)))).toBe("2025-06-15");
    expect(parseLooseDate(46000)).toBe("2025-12-09");
  });
  it("rejects impossible dates", () => {
    expect(parseLooseDate("31/02/2026")).toBeNull();
    expect(parseLooseDate("hello")).toBeNull();
  });
});

describe("convertCell", () => {
  const f = (key: string) => [...CLIENT_FIELDS, ...PRODUCT_FIELDS].find((x) => x.key === key)!;
  it("converts money to minor units and quantities to milli", () => {
    expect(convertCell(f("creditLimit"), "50.000,00")).toEqual({ ok: true, value: 5000000 });
    expect(convertCell(f("stockQty"), 12.5)).toEqual({ ok: true, value: 12500 });
  });
  it("keeps Excel numeric codes as text", () => {
    expect(convertCell(f("code"), 10357)).toEqual({ ok: true, value: "10357" });
    expect(convertCell(f("code"), "10357.0")).toEqual({ ok: true, value: "10357" });
    expect(convertCell(f("code"), "AB12").ok).toBe(false);
  });
  it("matches select options by value or label", () => {
    expect(convertCell(f("type"), "Individual")).toEqual({ ok: true, value: "individual" });
    expect(convertCell(f("currency"), "eur")).toEqual({ ok: true, value: "EUR" });
    expect(convertCell(f("currency"), "Yen").ok).toBe(false);
  });
  it("treats empty cells as null", () => expect(convertCell(f("city"), "  ")).toEqual({ ok: true, value: null }));
});

describe("autoMatch and buildRow", () => {
  it("matches FileMaker-style headers to fields", () => {
    const headers = ["Codice Cliente", "Ragione Sociale", "P.O. Box", "Tel", "E-mail", "Something else"];
    const m = autoMatch(headers, CLIENT_FIELDS);
    expect(m).toEqual({ 0: "code", 1: "name", 2: "poBox", 3: "phone", 4: "email" });
    const { data, errors } = buildRow([10357, "Vendome Hotel", "1234", "+974 4444", "INFO@VENDOME.QA", "x"], m, CLIENT_FIELDS);
    expect(errors).toEqual([]);
    expect(data).toEqual({ code: "10357", name: "Vendome Hotel", poBox: "1234", phone: "+974 4444", email: "info@vendome.qa" });
  });
  it("offers reference fields for contacts and projects", () => {
    expect(IMPORT_TARGETS.contacts.fields[0]!.key).toBe("clientCode");
    expect(IMPORT_TARGETS.projects.fields.map((f) => f.key)).toContain("projectCode");
  });
});

describe("nameKey", () => {
  it("ignores suffixes and punctuation", () => {
    expect(nameKey("Al Fardan Trading W.L.L.")).toBe(nameKey("AL FARDAN TRADING WLL"));
    expect(nameKey("Riello S.p.A.")).toBe("riello");
  });
});
