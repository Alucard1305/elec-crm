import { describe, expect, it } from "vitest";
import { people } from "../../src/worker/routes/people";
import { importApi } from "../../src/worker/routes/import";
import { letters } from "../../src/worker/routes/letters";
import { calculateSalary, parseMonth, sanitizeLetterHtml } from "../../src/shared/people";
import { setupPhase3 } from "./phase3.test";

const emp = { basicSalary: 300000, housingAllowance: 50000, transportAllowance: 20000, otherAllowance: 0, overtimeRate: 0 };

describe("salary calculation", () => {
  it("pays basic + allowances when there is no attendance", () => {
    expect(calculateSalary(emp, null)).toEqual({ basic: 300000, allowances: 70000, overtime: 0, deductions: 0, net: 370000 });
  });
  it("pays overtime at 125% / 150% of the hourly basic and deducts unpaid days", () => {
    // Hourly basic = 3,000 / 30 / 8 = 12.50 QAR → 15.625 per normal hour, 18.75 per Friday hour.
    const l = calculateSalary(emp, { daysWorked: 24, overtimeHoursCenti: 1000, overtimeHolidayHoursCenti: 400, absenceDays: 2 });
    expect(l.overtime).toBe(15625 + 7500);
    expect(l.deductions).toBe(20000);
    expect(l.net).toBe(300000 + 70000 + 23125 - 20000);
  });
  it("uses the employee's own overtime rate when set", () => {
    const l = calculateSalary({ ...emp, overtimeRate: 2000 }, { daysWorked: 26, overtimeHoursCenti: 500, overtimeHolidayHoursCenti: 100, absenceDays: 0 });
    expect(l.overtime).toBe(10000 + 2400);
  });
  it("never deducts more than the basic", () => {
    expect(calculateSalary(emp, { daysWorked: 0, overtimeHoursCenti: 0, overtimeHolidayHoursCenti: 0, absenceDays: 40 }).deductions).toBe(300000);
  });
});

describe("parseMonth", () => {
  it.each([
    ["2026-11", "2026-11"],
    ["11/2026", "2026-11"],
    ["11-26", "2026-11"],
    ["Nov 2026", "2026-11"],
    ["November-26", "2026-11"],
    ["30/11/2026", "2026-11"],
    ["2026-11-30", "2026-11"],
  ])("%s → %s", (input, out) => expect(parseMonth(input)).toBe(out));
  it("rejects nonsense", () => {
    expect(parseMonth("13/2026")).toBeNull();
    expect(parseMonth("hello")).toBeNull();
  });
});

describe("letter HTML", () => {
  it("keeps simple formatting and drops scripts and attributes", () => {
    const out = sanitizeLetterHtml('<p onclick="x()">Dear <b style="color:red">Sir</b><script>alert(1)</script></p><div>Line</div><img src=x onerror=alert(1)><a href="javascript:1">link</a>');
    expect(out).toBe("<p>Dear <b>Sir</b></p><p>Line</p>link");
  });
  it("escapes stray angle brackets", () => {
    expect(sanitizeLetterHtml("<p>a < b</p>")).toBe("<p>a &lt; b</p>");
  });
});

function setup() {
  const s = setupPhase3((app) => {
    app.route("/", people);
    app.route("/admin/import", importApi);
    app.route("/", letters);
  });
  s.raw.exec(`
    INSERT INTO employees (id, division_id, employee_number, name, basic_salary, housing_allowance, iban) VALUES
      (1, 2, '1001', 'Ahmed Khan', 300000, 50000, 'QA00QNBA000000000000123456789'),
      (2, 2, '1002', 'Ravi Kumar', 240000, 0, NULL);
  `);
  return s;
}

describe("salary run", () => {
  it("imports attendance, calculates, approves, pays from the bank and locks the month", async () => {
    const { call, raw } = setup();
    const imp = await call("POST", "/admin/import/attendance", {
      rows: [{ line: 2, data: { employeeNumber: "1001", month: "Nov 2026", daysWorked: 24000, overtimeHours: 1000, absenceDays: 2000 } }],
      mode: "update",
      dryRun: false,
    });
    expect((imp.body.results as { status: string }[])[0]!.status).toBe("new");

    const run = await call("POST", "/salary-runs", { divisionId: 2, month: "2026-11" });
    expect(run.status).toBe(201);
    const dup = await call("POST", "/salary-runs", { divisionId: 2, month: "2026-11" });
    expect(dup.status).toBe(409);

    const detail = await call("GET", `/salary-runs/${run.body.id}`);
    const lines = detail.body.lines as { name: string; net: number; hasAttendance: number }[];
    expect(lines).toHaveLength(2);
    expect(lines.find((l) => l.name === "Ahmed Khan")!.net).toBe(300000 + 50000 + 15625 - 20000);
    expect(lines.find((l) => l.name === "Ravi Kumar")).toMatchObject({ net: 240000, hasAttendance: 0 });
    const total = (detail.body.run as { total_net: number }).total_net;
    expect(total).toBe(345625 + 240000);

    expect((await call("POST", `/salary-runs/${run.body.id}/action`, { action: "approve_now" })).status).toBe(200);
    const approved = raw.prepare("SELECT number, status FROM salary_runs WHERE id = ?").get(run.body.id!) as { number: string; status: string };
    expect(approved).toEqual({ number: "26-001", status: "approved" });

    // Attendance is frozen once approved.
    const locked = await call("PUT", "/attendance", { employeeId: 1, month: "2026-11", daysWorked: 26, overtimeHours: 0, overtimeHolidayHours: 0, absenceDays: 0, leaveDays: 0 });
    expect(locked.status).toBe(409);

    const cash = await call("POST", `/salary-runs/${run.body.id}/action`, { action: "pay", bankAccountId: 2 });
    expect(cash.status).toBe(200); // petty cash is a QAR account of the division too
    const txn = raw.prepare("SELECT amount, status FROM bank_transactions WHERE source_type = 'salary' AND source_id = ?").get(run.body.id!) as { amount: number; status: string };
    expect(txn).toEqual({ amount: -total, status: "posted" });

    await call("POST", `/salary-runs/${run.body.id}/action`, { action: "cancel" });
    const after = raw.prepare("SELECT status FROM bank_transactions WHERE source_type = 'salary' AND source_id = ?").get(run.body.id!) as { status: string };
    expect(after.status).toBe("cancelled");
  });

  it("lets a draft line be adjusted and keeps totals in step", async () => {
    const { call } = setup();
    const run = await call("POST", "/salary-runs", { divisionId: 2, month: "2026-12" });
    const d = await call("GET", `/salary-runs/${run.body.id}`);
    const line = (d.body.lines as { id: number; name: string }[]).find((l) => l.name === "Ravi Kumar")!;
    const bad = await call("PUT", `/salary-runs/${run.body.id}/lines/${line.id}`, { overtime: 0, deductions: 999999 });
    expect(bad.status).toBe(400);
    await call("PUT", `/salary-runs/${run.body.id}/lines/${line.id}`, { overtime: 5000, deductions: 10000, notes: "Advance" });
    const after = await call("GET", `/salary-runs/${run.body.id}`);
    expect((after.body.run as { total_net: number }).total_net).toBe(350000 + 240000 + 5000 - 10000);
  });

  it("imports employees with their division", async () => {
    const { call, raw } = setup();
    const r = await call("POST", "/admin/import/employees", {
      rows: [
        { line: 2, data: { employeeNumber: "1003", name: "New Person", division: "EQ Technical", basicSalary: 200000 } },
        { line: 3, data: { employeeNumber: "1004", name: "Nowhere", division: "Mars", basicSalary: 1 } },
      ],
      mode: "skip",
      dryRun: false,
    });
    expect((r.body.results as { status: string }[]).map((x) => x.status)).toEqual(["new", "error"]);
    expect(raw.prepare("SELECT division_id FROM employees WHERE employee_number = '1003'").get()).toEqual({ division_id: 2 });
  });
});

describe("letters", () => {
  it("writes, approves, numbers and revises a letter, keeping the number", async () => {
    const { call, raw } = setup();
    const bad = await call("POST", "/letters", { divisionId: 2, docDate: "2026-12-08", subject: "Both", body: "<p>x</p>", clientId: 1, supplierId: 1 });
    expect(bad.status).toBe(400);

    const created = await call("POST", "/letters", {
      divisionId: 2,
      docDate: "2026-12-08",
      subject: "Handover",
      body: '<p onclick="x()">Dear <b>Sir</b></p><script>alert(1)</script>',
      clientId: 1,
      projectId: 1,
    });
    expect(created.status).toBe(201);
    const id = created.body.id!;
    expect((raw.prepare("SELECT body FROM letters WHERE id = ?").get(id) as { body: string }).body).toBe("<p>Dear <b>Sir</b></p>");

    expect((await call("POST", `/letters/${id}/action`, { action: "approve_now" })).status).toBe(200);
    const first = raw.prepare("SELECT number, status FROM letters WHERE id = ?").get(id) as { number: string; status: string };
    expect(first).toEqual({ number: "26-001", status: "approved" });
    expect((await call("PUT", `/letters/${id}`, { divisionId: 2, docDate: "2026-12-08", subject: "Changed", body: "<p>y</p>" })).status).toBe(409);

    const rev = await call("POST", `/letters/${id}/action`, { action: "revise" });
    expect(rev.status).toBe(200);
    const revId = rev.body.id!;
    expect(revId).not.toBe(id);
    const r = raw.prepare("SELECT number, revision, status, is_latest_revision FROM letters WHERE id = ?").get(revId);
    expect(r).toEqual({ number: "26-001", revision: 1, status: "draft", is_latest_revision: 1 });
    expect((raw.prepare("SELECT is_latest_revision FROM letters WHERE id = ?").get(id) as { is_latest_revision: number }).is_latest_revision).toBe(0);
    // Only the latest revision can be revised again.
    expect((await call("POST", `/letters/${id}/action`, { action: "revise" })).status).toBeGreaterThanOrEqual(400);

    const list = await call("GET", "/letters");
    expect((list.body.rows as { id: number }[]).map((x) => x.id)).toEqual([revId]);
  });
});
