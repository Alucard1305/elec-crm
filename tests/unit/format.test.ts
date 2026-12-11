import { describe, expect, it } from "vitest";
import { formatMoney, parseMoney, tidyMoney, formatQty, formatDocDate, formatAppDate, formatPercent, todayInQatar, daysBetween, formatNumber } from "@shared/format";

describe("money formatting (SPEC §4: 1,900.00)", () => {
  it("formats minor units with comma thousands and dot decimals", () => {
    expect(formatMoney(190000)).toBe("1,900.00");
    expect(formatMoney(123456789)).toBe("1,234,567.89");
    expect(formatMoney(5)).toBe("0.05");
    expect(formatMoney(0)).toBe("0.00");
    expect(formatMoney(-150050)).toBe("-1,500.50");
    expect(formatMoney(190000, { currency: "QAR" })).toBe("QAR 1,900.00");
    expect(formatMoney(null)).toBe("");
  });
  it("parses user input back to minor units", () => {
    expect(parseMoney("1,900.00")).toBe(190000);
    expect(parseMoney("1900.5")).toBe(190050);
    expect(parseMoney("-12")).toBe(-1200);
    expect(parseMoney("12.345")).toBeNull();
    expect(parseMoney("abc")).toBeNull();
    expect(parseMoney("qar. 120,000")).toBe(12000000);
    expect(parseMoney("QAR 1,900.50")).toBe(190050);
    expect(parseMoney("QAR")).toBeNull();
  });
  it("tidies a typed amount on leaving the field", () => {
    expect(tidyMoney("15000")).toBe("15,000.00");
    expect(tidyMoney("1,900.5")).toBe("1,900.50");
    expect(tidyMoney("")).toBe("");
    expect(tidyMoney("12.345")).toBe("12.345");
  });
});

describe("quantities and percentages", () => {
  it("shows up to 3 decimals", () => {
    expect(formatQty(2500)).toBe("2.5");
    expect(formatQty(1000)).toBe("1");
    expect(formatQty(1234567)).toBe("1,234.567");
  });
  it("formats basis points", () => {
    expect(formatPercent(500)).toBe("5%");
    expect(formatPercent(1250)).toBe("12.50%");
    expect(formatNumber(1234.5, 1)).toBe("1,234.5");
  });
});

describe("dates (Asia/Qatar)", () => {
  it("formats document and app dates", () => {
    expect(formatDocDate("2026-11-18")).toBe("18-11-2026");
    expect(formatAppDate("2026-11-18")).toBe("18 Nov 2026");
  });
  it("uses Qatar time for timestamps (UTC+3)", () => {
    // 31 Dec 2026 22:30 UTC is already 1 Jan 2027 in Doha.
    const ts = Date.UTC(2026, 11, 31, 22, 30);
    expect(formatDocDate(ts)).toBe("01-01-2027");
    expect(todayInQatar(new Date(ts))).toBe("2027-01-01");
  });
  it("counts days", () => {
    expect(daysBetween("2026-01-01", "2026-03-01")).toBe(59);
  });
});

describe("parseQty", () => {
  it("parses quantities with up to 3 decimals", async () => {
    const { parseQty } = await import("../../src/shared/format");
    expect(parseQty("1,234.5")).toBe(1234500);
    expect(parseQty("2")).toBe(2000);
    expect(parseQty("0.125")).toBe(125);
    expect(parseQty("1.2345")).toBeNull();
    expect(parseQty("abc")).toBeNull();
  });
});
