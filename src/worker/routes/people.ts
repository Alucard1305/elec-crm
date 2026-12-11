import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import type { CurrentUser } from "../../shared/types";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { auditStatement, canEditModule, canViewModule, columnsFor, firstIssue, insertStatement, schemaFor, updateWithAudit } from "../lib/entity";
import { allocateNumber } from "../lib/numbering";
import { DocError, approvalActionStatement, canApprove, closeRequestsStatement, notifyApproversStatement, notifyUserStatement } from "../lib/documents";
import { DEFAULT_SALARY_RULES, EMPLOYEE_FIELDS, calculateSalary, monthLabel, type SalaryRules } from "../../shared/people";
import { formatMoney, todayInQatar } from "../../shared/format";

/** People (SPEC §6): employees, monthly attendance and salary runs. Permission module "employees". */
export const people = new Hono<AppEnv>();

const MODULE = "employees";
const employeeSchema = schemaFor(EMPLOYEE_FIELDS);
type Row = Record<string, string | number | boolean | null>;
const MONTH = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month");

/** Divisions the user may not see in this module (for list filters). */
function hiddenDivisions(user: CurrentUser): number[] {
  if (user.isSuperAdmin) return [];
  return Object.entries(user.permissions[MODULE] ?? {})
    .filter(([, l]) => l === "none")
    .map(([d]) => Number(d));
}

export async function salaryRules(db: D1Database): Promise<SalaryRules> {
  const r = await db.prepare("SELECT value FROM settings WHERE key = 'salary_rules'").first<{ value: string }>();
  try {
    return { ...DEFAULT_SALARY_RULES, ...(r ? (JSON.parse(r.value) as Partial<SalaryRules>) : {}) };
  } catch {
    return DEFAULT_SALARY_RULES;
  }
}

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  view: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
});

people.get("/employees", async (c) => {
  const q = listQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const w = new Where();
  if (p.divisionId) w.add((n) => `e.division_id = ${n(p.divisionId)}`);
  const hidden = hiddenDivisions(c.get("user"));
  if (hidden.length) w.raw(`e.division_id NOT IN (${hidden.join(",")})`);
  if (p.q) w.add((n) => `(e.employee_number LIKE ${n(likePattern(p.q!, "prefix"))} ESCAPE '\\' OR e.name LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\' OR e.job_title LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\')`);
  if (p.view === "all") w.raw("1 = 1");
  else if (p.view === "terminated") w.raw("e.status = 'terminated'");
  else if (p.view === "no_iban") w.raw("e.status <> 'terminated' AND (e.iban IS NULL OR e.iban = '')");
  else if (p.view === "expiring") w.add((n) => `e.status <> 'terminated' AND (e.qid_expiry <= ${n(addDays(todayInQatar(), 60))} OR e.passport_expiry <= ${n(addDays(todayInQatar(), 60))})`);
  else w.raw("e.status <> 'terminated'");
  const SORT: Record<string, string> = { employeeNumber: "e.employee_number", name: "e.name", jobTitle: "e.job_title", basicSalary: "e.basic_salary", joiningDate: "e.joining_date", qidExpiry: "e.qid_expiry", divisionName: "d.sort_order", nationality: "e.nationality", allowances: "allowances", iban: "e.iban", status: "e.status" };
  const order = `${(p.sort && SORT[p.sort]) || "e.name"} ${p.dir === "desc" ? "DESC" : "ASC"}, e.id`;
  const from = `FROM employees e JOIN divisions d ON d.id = e.division_id ${w.sql}`;
  const res = await pagedList(c.env.DB, {
    select: `e.id, e.employee_number AS employeeNumber, e.name, e.job_title AS jobTitle, e.nationality, e.status, e.joining_date AS joiningDate, e.qid_expiry AS qidExpiry,
             e.passport_expiry AS passportExpiry, e.basic_salary AS basicSalary, e.housing_allowance + e.transport_allowance + e.other_allowance AS allowances,
             e.iban, d.name AS divisionName`,
    from,
    params: w.params,
    orderBy: order,
    page: p.page,
    pageSize: p.pageSize,
  });
  const sum = await c.env.DB.prepare(`SELECT COALESCE(SUM(e.basic_salary + e.housing_allowance + e.transport_allowance + e.other_allowance), 0) AS total ${from}`).bind(...w.params).first<{ total: number }>();
  return c.json({ ...res, sums: { monthly: sum?.total ?? 0 } });
});

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

people.get("/employees/next-number", async (c) => {
  const r = await c.env.DB.prepare("SELECT MAX(CAST(employee_number AS INTEGER)) AS m FROM employees WHERE employee_number GLOB '[0-9]*'").first<{ m: number | null }>();
  return c.json({ employeeNumber: String((r?.m ?? 1000) + 1) });
});

people.get("/employees/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [e, att, pay, activity] = await db.batch([
    db.prepare("SELECT e.*, d.name AS division_name FROM employees e JOIN divisions d ON d.id = e.division_id WHERE e.id = ?1").bind(id),
    db.prepare(
      `SELECT month, days_worked AS daysWorked, overtime_hours_centi AS overtimeHours, overtime_holiday_hours_centi AS overtimeHolidayHours, absence_days AS absenceDays, leave_days AS leaveDays
       FROM attendance WHERE employee_id = ?1 ORDER BY month DESC LIMIT 12`,
    ).bind(id),
    db.prepare(
      `SELECT r.id AS runId, r.number, r.month, r.status, l.basic, l.allowances, l.overtime, l.deductions, l.net
       FROM salary_run_lines l JOIN salary_runs r ON r.id = l.salary_run_id WHERE l.employee_id = ?1 AND r.status <> 'cancelled' ORDER BY r.month DESC LIMIT 12`,
    ).bind(id),
    db.prepare("SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'employee' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30").bind(id),
  ]);
  const row = e?.results?.[0] as Record<string, unknown> | undefined;
  const user = c.get("user");
  if (!row || !canViewModule(user, MODULE, Number(row.division_id))) return c.json({ error: "Employee not found." }, 404);
  return c.json({ employee: row, attendance: att?.results ?? [], salaries: pay?.results ?? [], activity: activity?.results ?? [], canEdit: canEditModule(user, MODULE, Number(row.division_id)) });
});

people.post("/employees", async (c) => {
  const user = c.get("user");
  const b = employeeSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data as Row;
  if (!canEditModule(user, MODULE, Number(v.divisionId))) return c.json({ error: "You cannot add employees in this division." }, 403);
  const db = c.env.DB;
  const dupe = await db.prepare("SELECT name FROM employees WHERE employee_number = ?1").bind(v.employeeNumber).first<{ name: string }>();
  if (dupe) return c.json({ error: `Employee number ${v.employeeNumber} is already used by ${dupe.name}.` }, 409);
  const { cols, values } = columnsFor(EMPLOYEE_FIELDS, v);
  const row = await insertStatement(db, "employees", cols, values, user.id).first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId: Number(v.divisionId), entityType: "employee", entityId: row!.id, action: "create", summary: `Added employee ${v.employeeNumber} · ${v.name}` }).run();
  return c.json({ id: row!.id }, 201);
});

people.put("/employees/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = employeeSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data as Row;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM employees WHERE id = ?1").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Employee not found." }, 404);
  if (!canEditModule(user, MODULE, Number(old.division_id)) || !canEditModule(user, MODULE, Number(v.divisionId))) return c.json({ error: "You cannot change this employee." }, 403);
  const dupe = await db.prepare("SELECT name FROM employees WHERE employee_number = ?1 AND id <> ?2").bind(v.employeeNumber, id).first<{ name: string }>();
  if (dupe) return c.json({ error: `Employee number ${v.employeeNumber} is already used by ${dupe.name}.` }, 409);
  const n = await updateWithAudit(db, { table: "employees", entityType: "employee", id, fields: EMPLOYEE_FIELDS, old, data: v, userId: user.id, divisionId: Number(v.divisionId) });
  return c.json({ ok: true, changed: n });
});

// ---------------------------------------------------------------------------
// Attendance (monthly figures per employee)
// ---------------------------------------------------------------------------

/** Active employees of a division with their attendance for the month (missing rows = not imported yet). */
people.get("/attendance", async (c) => {
  const q = z.object({ divisionId: z.coerce.number().int().positive(), month: MONTH }).safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Choose a division and a month." }, 400);
  const { divisionId, month } = q.data;
  const user = c.get("user");
  if (!canViewModule(user, MODULE, divisionId)) return c.json({ error: "You do not have access to this division." }, 403);
  const db = c.env.DB;
  const [rows, run] = await db.batch([
    db.prepare(
      `SELECT e.id AS employeeId, e.employee_number AS employeeNumber, e.name, e.job_title AS jobTitle, e.status, a.id AS attendanceId,
              a.days_worked AS daysWorked, a.overtime_hours_centi AS overtimeHours, a.overtime_holiday_hours_centi AS overtimeHolidayHours,
              a.absence_days AS absenceDays, a.leave_days AS leaveDays
       FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.month = ?2
       WHERE e.division_id = ?1 AND (e.status <> 'terminated' OR a.id IS NOT NULL) ORDER BY e.name LIMIT 1000`,
    ).bind(divisionId, month),
    db.prepare("SELECT id, number, status FROM salary_runs WHERE division_id = ?1 AND month = ?2 AND status <> 'cancelled' ORDER BY id DESC LIMIT 1").bind(divisionId, month),
  ]);
  return c.json({ rows: rows?.results ?? [], run: run?.results?.[0] ?? null, canEdit: canEditModule(user, MODULE, divisionId) });
});

const attendanceBody = z.object({
  employeeId: z.number().int().positive(),
  month: MONTH,
  daysWorked: z.number().int().min(0).max(31),
  overtimeHours: z.number().int().min(0).max(50000),
  overtimeHolidayHours: z.number().int().min(0).max(50000),
  absenceDays: z.number().int().min(0).max(31),
  leaveDays: z.number().int().min(0).max(31),
});

/** A salary run that is approved or paid freezes the month's attendance. */
export async function lockedRun(db: D1Database, divisionId: number, month: string) {
  return db
    .prepare("SELECT number FROM salary_runs WHERE division_id = ?1 AND month = ?2 AND status IN ('submitted','approved','paid') LIMIT 1")
    .bind(divisionId, month)
    .first<{ number: string | null }>();
}

people.put("/attendance", async (c) => {
  const b = attendanceBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const user = c.get("user");
  const db = c.env.DB;
  const e = await db.prepare("SELECT division_id, name FROM employees WHERE id = ?1").bind(v.employeeId).first<{ division_id: number; name: string }>();
  if (!e) return c.json({ error: "Employee not found." }, 404);
  if (!canEditModule(user, MODULE, e.division_id)) return c.json({ error: "You cannot change attendance in this division." }, 403);
  const locked = await lockedRun(db, e.division_id, v.month);
  if (locked) return c.json({ error: `The salary run ${locked.number ?? ""} for ${monthLabel(v.month)} is submitted or approved. Recall or cancel it before changing attendance.`.replace("  ", " ") }, 409);
  await db.batch([
    db
      .prepare(
        `INSERT INTO attendance (division_id, employee_id, month, days_worked, overtime_hours_centi, overtime_holiday_hours_centi, absence_days, leave_days, created_by, updated_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)
         ON CONFLICT (employee_id, month) DO UPDATE SET division_id = ?1, days_worked = ?4, overtime_hours_centi = ?5, overtime_holiday_hours_centi = ?6,
           absence_days = ?7, leave_days = ?8, updated_by = ?9, updated_at = (unixepoch() * 1000)`,
      )
      .bind(e.division_id, v.employeeId, v.month, v.daysWorked, v.overtimeHours, v.overtimeHolidayHours, v.absenceDays, v.leaveDays, user.id),
    auditStatement(db, { userId: user.id, divisionId: e.division_id, entityType: "employee", entityId: v.employeeId, action: "update", summary: `Attendance ${monthLabel(v.month)}: ${v.daysWorked} days, ${v.overtimeHours / 100} + ${v.overtimeHolidayHours / 100} overtime hours, ${v.absenceDays} absent` }),
  ]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Salary runs
// ---------------------------------------------------------------------------

interface RunRow {
  id: number;
  division_id: number;
  number: string | null;
  month: string;
  status: string;
  bank_account_id: number | null;
  payment_date: string | null;
  total_net: number;
  submitted_by: number | null;
}

people.get("/salary-runs", async (c) => {
  const q = pageQuery.extend({ divisionId: z.coerce.number().int().optional(), view: z.string().optional(), sort: z.string().optional(), dir: z.enum(["asc", "desc"]).default("desc") }).safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const w = new Where();
  if (p.divisionId) w.add((n) => `r.division_id = ${n(p.divisionId)}`);
  const hidden = hiddenDivisions(c.get("user"));
  if (hidden.length) w.raw(`r.division_id NOT IN (${hidden.join(",")})`);
  if (p.view === "to_pay") w.raw("r.status = 'approved'");
  else if (p.view === "pending") w.raw("r.status = 'submitted'");
  else if (p.view === "drafts") w.raw("r.status IN ('draft','rejected')");
  else w.raw("r.status <> 'cancelled'");
  const SORT: Record<string, string> = { month: "r.month", totalNet: "r.total_net", number: "r.number_year DESC, r.number_seq", divisionName: "divisionName", employees: "employees", totalGross: "r.total_gross", totalDeductions: "r.total_deductions", paymentDate: "r.payment_date", status: "r.status" };
  return c.json(
    await pagedList(c.env.DB, {
      select: `r.id, r.number, r.month, r.status, r.total_gross AS totalGross, r.total_deductions AS totalDeductions, r.total_net AS totalNet, r.payment_date AS paymentDate,
               d.name AS divisionName, (SELECT COUNT(*) FROM salary_run_lines l WHERE l.salary_run_id = r.id) AS employees`,
      from: `FROM salary_runs r JOIN divisions d ON d.id = r.division_id ${w.sql}`,
      params: w.params,
      orderBy: `${(p.sort && SORT[p.sort]) || "r.month"} ${p.dir === "asc" ? "ASC" : "DESC"}, r.id DESC`,
      page: p.page,
      pageSize: p.pageSize,
    }),
  );
});

/**
 * Statements that (re)build the lines of a draft run from employees and attendance.
 * One INSERT … SELECT FROM json_each(?) for all lines: D1 allows few statements and bound values per request.
 */
async function buildLines(db: D1Database, runId: number, divisionId: number, month: string, userId: number) {
  const [emps, rules] = await Promise.all([
    db
      .prepare(
        `SELECT e.id, e.basic_salary AS basicSalary, e.housing_allowance AS housingAllowance, e.transport_allowance AS transportAllowance, e.other_allowance AS otherAllowance,
                e.overtime_rate AS overtimeRate, a.id AS attId, a.days_worked AS daysWorked, a.overtime_hours_centi AS overtimeHoursCenti,
                a.overtime_holiday_hours_centi AS overtimeHolidayHoursCenti, a.absence_days AS absenceDays
         FROM employees e LEFT JOIN attendance a ON a.employee_id = e.id AND a.month = ?2
         WHERE e.division_id = ?1 AND e.status IN ('active','on_leave') ORDER BY e.name LIMIT 1000`,
      )
      .bind(divisionId, month)
      .all<{ id: number; basicSalary: number; housingAllowance: number; transportAllowance: number; otherAllowance: number; overtimeRate: number; attId: number | null; daysWorked: number; overtimeHoursCenti: number; overtimeHolidayHoursCenti: number; absenceDays: number }>(),
    salaryRules(db),
  ]);
  const lines = emps.results.map((e) => {
    const att = e.attId ? e : null;
    const l = calculateSalary(e, att, rules);
    return { e: e.id, ...l, d: att?.daysWorked ?? 0, a: att?.absenceDays ?? 0, o: att?.overtimeHoursCenti ?? 0, h: att?.overtimeHolidayHoursCenti ?? 0, has: att ? 1 : 0 };
  });
  return {
    count: lines.length,
    statements: [
      db.prepare("DELETE FROM salary_run_lines WHERE salary_run_id = ?1").bind(runId),
      db
        .prepare(
          `INSERT INTO salary_run_lines (salary_run_id, employee_id, basic, allowances, overtime, deductions, net, days_worked, absence_days, overtime_hours_centi, overtime_holiday_hours_centi, has_attendance, created_by, updated_by)
           SELECT ?1, json_extract(value, '$.e'), json_extract(value, '$.basic'), json_extract(value, '$.allowances'), json_extract(value, '$.overtime'), json_extract(value, '$.deductions'),
                  json_extract(value, '$.net'), json_extract(value, '$.d'), json_extract(value, '$.a'), json_extract(value, '$.o'), json_extract(value, '$.h'), json_extract(value, '$.has'), ?3, ?3
           FROM json_each(?2)`,
        )
        .bind(runId, JSON.stringify(lines), userId),
      totalsStatement(db, runId),
    ],
  };
}

function totalsStatement(db: D1Database, runId: number) {
  return db
    .prepare(
      `UPDATE salary_runs SET
         total_gross = COALESCE((SELECT SUM(basic + allowances + overtime) FROM salary_run_lines WHERE salary_run_id = ?1), 0),
         total_deductions = COALESCE((SELECT SUM(deductions) FROM salary_run_lines WHERE salary_run_id = ?1), 0),
         total_net = COALESCE((SELECT SUM(net) FROM salary_run_lines WHERE salary_run_id = ?1), 0),
         updated_at = ?2
       WHERE id = ?1`,
    )
    .bind(runId, Date.now());
}

people.post("/salary-runs", async (c) => {
  const b = z.object({ divisionId: z.number().int().positive(), month: MONTH }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const { divisionId, month } = b.data;
  const user = c.get("user");
  if (!canEditModule(user, MODULE, divisionId)) return c.json({ error: "You cannot prepare salaries in this division." }, 403);
  const db = c.env.DB;
  const old = await db.prepare("SELECT id FROM salary_runs WHERE division_id = ?1 AND month = ?2 AND status <> 'cancelled'").bind(divisionId, month).first<{ id: number }>();
  if (old) return c.json({ error: `There is already a salary run for ${monthLabel(month)}. Open it, or cancel it first.`, id: old.id }, 409);
  const run = await db.prepare("INSERT INTO salary_runs (division_id, month, status, created_by, updated_by) VALUES (?1, ?2, 'draft', ?3, ?3) RETURNING id").bind(divisionId, month, user.id).first<{ id: number }>();
  const { count, statements } = await buildLines(db, run!.id, divisionId, month, user.id);
  await db.batch([...statements, auditStatement(db, { userId: user.id, divisionId, entityType: "salary_run", entityId: run!.id, action: "create", summary: `Prepared salaries for ${monthLabel(month)}: ${count} employees` })]);
  return c.json({ id: run!.id }, 201);
});

people.get("/salary-runs/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const user = c.get("user");
  const [r, lines, approvals, activity] = await db.batch([
    db.prepare(
      `SELECT r.*, d.name AS division_name, b.bank_name, b.account_name, us.name AS submitted_by_name, ua.name AS approved_by_name
       FROM salary_runs r JOIN divisions d ON d.id = r.division_id LEFT JOIN bank_accounts b ON b.id = r.bank_account_id
       LEFT JOIN users us ON us.id = r.submitted_by LEFT JOIN users ua ON ua.id = r.approved_by WHERE r.id = ?1`,
    ).bind(id),
    db.prepare(
      `SELECT l.id, l.employee_id AS employeeId, e.employee_number AS employeeNumber, e.name, e.job_title AS jobTitle, e.bank_name AS bankName, e.iban,
              l.basic, l.allowances, l.overtime, l.deductions, l.net, l.days_worked AS daysWorked, l.absence_days AS absenceDays,
              l.overtime_hours_centi AS overtimeHours, l.overtime_holiday_hours_centi AS overtimeHolidayHours, l.has_attendance AS hasAttendance, l.notes
       FROM salary_run_lines l JOIN employees e ON e.id = l.employee_id WHERE l.salary_run_id = ?1 ORDER BY e.name`,
    ).bind(id),
    db.prepare("SELECT a.id, a.action, a.comment, a.created_at AS at, u.name AS userName FROM approval_actions a LEFT JOIN users u ON u.id = a.user_id WHERE a.doc_type = 'salary_run' AND a.doc_id = ?1 ORDER BY a.id DESC").bind(id),
    db.prepare("SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'salary_run' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30").bind(id),
  ]);
  const run = r?.results?.[0] as RunRow | undefined;
  if (!run || !canViewModule(user, MODULE, run.division_id)) return c.json({ error: "Salary run not found." }, 404);
  return c.json({ run, lines: lines?.results ?? [], approvals: approvals?.results ?? [], activity: activity?.results ?? [], canEdit: canEditModule(user, MODULE, run.division_id), canApprove: canApprove(user, run.division_id) });
});

/** Adjust one line of a draft run: overtime, deductions (advances, fines…) and a note. */
people.put("/salary-runs/:id{[0-9]+}/lines/:lineId{[0-9]+}", async (c) => {
  const b = z
    .object({ overtime: z.number().int().min(0).max(1e11), deductions: z.number().int().min(0).max(1e11), notes: z.string().trim().max(300).nullable().optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const id = Number(c.req.param("id"));
  const lineId = Number(c.req.param("lineId"));
  const user = c.get("user");
  const db = c.env.DB;
  const run = await db.prepare("SELECT * FROM salary_runs WHERE id = ?1").bind(id).first<RunRow>();
  if (!run) return c.json({ error: "Salary run not found." }, 404);
  if (!canEditModule(user, MODULE, run.division_id)) return c.json({ error: "You cannot change this salary run." }, 403);
  if (!["draft", "rejected"].includes(run.status)) return c.json({ error: "Only draft salary runs can be changed." }, 409);
  const line = await db.prepare("SELECT l.basic, l.allowances, e.name FROM salary_run_lines l JOIN employees e ON e.id = l.employee_id WHERE l.id = ?1 AND l.salary_run_id = ?2").bind(lineId, id).first<{ basic: number; allowances: number; name: string }>();
  if (!line) return c.json({ error: "Line not found." }, 404);
  const net = line.basic + line.allowances + b.data.overtime - b.data.deductions;
  if (net < 0) return c.json({ error: "Deductions cannot be more than the pay." }, 400);
  await db.batch([
    db.prepare("UPDATE salary_run_lines SET overtime = ?1, deductions = ?2, net = ?3, notes = ?4, updated_at = ?5, updated_by = ?6 WHERE id = ?7").bind(b.data.overtime, b.data.deductions, net, b.data.notes ?? null, Date.now(), user.id, lineId),
    totalsStatement(db, id),
    auditStatement(db, { userId: user.id, divisionId: run.division_id, entityType: "salary_run", entityId: id, action: "update", summary: `${line.name}: overtime ${formatMoney(b.data.overtime)}, deductions ${formatMoney(b.data.deductions)}${b.data.notes ? ` (${b.data.notes})` : ""}` }),
  ]);
  return c.json({ ok: true });
});

const actionSchema = z.object({
  action: z.enum(["recalculate", "submit", "approve", "approve_now", "reject", "recall", "pay", "cancel"]),
  comment: z.string().trim().max(1000).nullable().optional(),
  bankAccountId: z.number().int().positive().optional(),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

people.post("/salary-runs/:id{[0-9]+}/action", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = actionSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const { action, comment } = b.data;
  const db = c.env.DB;
  const r = await db.prepare("SELECT * FROM salary_runs WHERE id = ?1").bind(id).first<RunRow>();
  if (!r) return c.json({ error: "Salary run not found." }, 404);
  const div = r.division_id;
  const editor = canEditModule(user, MODULE, div);
  const approver = canApprove(user, div);
  const now = Date.now();
  const link = `/salary-runs/${id}`;
  const label = r.number ?? `Draft #${id}`;
  const what = `Salaries ${monthLabel(r.month)}`;
  const stmts: D1PreparedStatement[] = [];
  let summary = "";
  switch (action) {
    case "recalculate": {
      if (!editor || !["draft", "rejected"].includes(r.status)) throw new DocError(409, "Only draft salary runs can be recalculated.");
      const built = await buildLines(db, id, div, r.month, user.id);
      stmts.push(...built.statements);
      summary = `Recalculated from employees and attendance: ${built.count} employees`;
      break;
    }
    case "submit": {
      if (!editor) throw new DocError(403, "You cannot submit this salary run.");
      if (!["draft", "rejected"].includes(r.status)) throw new DocError(409, "Only drafts can be submitted.");
      stmts.push(
        db.prepare("UPDATE salary_runs SET status = 'submitted', submitted_at = ?1, submitted_by = ?2, rejection_comment = NULL, updated_at = ?1 WHERE id = ?3").bind(now, user.id, id),
        notifyApproversStatement(db, { divisionId: div, title: `${what} to approve`, body: `${user.name ?? user.email}: QAR ${formatMoney(r.total_net)}`, docType: "salary_run", docId: id, link, exceptUserId: user.id }),
      );
      summary = "Submitted for approval";
      break;
    }
    case "approve":
    case "approve_now": {
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can approve.");
      if (action === "approve" && r.status !== "submitted") throw new DocError(409, "Only submitted salary runs can be approved.");
      if (action === "approve_now" && !["draft", "rejected", "submitted"].includes(r.status)) throw new DocError(409, "This salary run is already decided.");
      const n = r.number ? null : await allocateNumber(db, div, "salary_run", Number(r.month.slice(0, 4)));
      const number = r.number ?? n!.number;
      if (action === "approve_now" && r.status !== "submitted") stmts.push(approvalActionStatement(db, { divisionId: div, docType: "salary_run", docId: id, action: "submit", userId: user.id }));
      stmts.push(
        db
          .prepare(
            `UPDATE salary_runs SET status = 'approved', number = ?1, number_year = COALESCE(?2, number_year), number_seq = COALESCE(?3, number_seq),
               approved_at = ?4, approved_by = ?5, submitted_at = COALESCE(submitted_at, ?4), submitted_by = COALESCE(submitted_by, ?5), updated_at = ?4 WHERE id = ?6`,
          )
          .bind(number, n?.year ?? null, n?.seq ?? null, now, user.id, id),
        closeRequestsStatement(db, "salary_run", id),
        notifyUserStatement(db, { userId: r.submitted_by, divisionId: div, kind: "approved", title: `${what} approved (${number})`, body: `QAR ${formatMoney(r.total_net)}`, docType: "salary_run", docId: id, link, exceptUserId: user.id }),
      );
      summary = "Approved";
      break;
    }
    case "reject":
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can reject.");
      if (r.status !== "submitted") throw new DocError(409, "Only submitted salary runs can be rejected.");
      if (!comment) throw new DocError(400, "Write why the salary run is rejected.");
      stmts.push(
        db.prepare("UPDATE salary_runs SET status = 'rejected', rejection_comment = ?1, updated_at = ?2 WHERE id = ?3").bind(comment, now, id),
        closeRequestsStatement(db, "salary_run", id),
        notifyUserStatement(db, { userId: r.submitted_by, divisionId: div, kind: "rejected", title: `${what} rejected`, body: comment, docType: "salary_run", docId: id, link, exceptUserId: user.id }),
      );
      summary = `Rejected: ${comment}`;
      break;
    case "recall":
      if (!editor || r.status !== "submitted") throw new DocError(409, "Only submitted salary runs can be recalled.");
      stmts.push(db.prepare("UPDATE salary_runs SET status = 'draft', updated_at = ?1 WHERE id = ?2").bind(now, id), closeRequestsStatement(db, "salary_run", id));
      summary = "Recalled";
      break;
    case "pay": {
      if (!(editor || approver)) throw new DocError(403, "You cannot pay this salary run.");
      if (r.status !== "approved") throw new DocError(409, "Only approved salary runs can be paid.");
      const date = b.data.paymentDate ?? todayInQatar();
      const acc = await db.prepare("SELECT division_id, currency, status, bank_name, account_name FROM bank_accounts WHERE id = ?1").bind(b.data.bankAccountId ?? 0).first<{ division_id: number; currency: string; status: string; bank_name: string; account_name: string }>();
      if (!acc || acc.status !== "active") throw new DocError(400, "Choose the bank account the salaries are paid from.");
      if (acc.division_id !== div) throw new DocError(400, "The account belongs to another division.");
      if (acc.currency !== "QAR") throw new DocError(400, "Salaries are paid in QAR: choose a QAR account.");
      stmts.push(
        db.prepare("UPDATE salary_runs SET status = 'paid', bank_account_id = ?1, payment_date = ?2, updated_at = ?3, updated_by = ?4 WHERE id = ?5").bind(b.data.bankAccountId, date, now, user.id, id),
        db
          .prepare(
            `INSERT INTO bank_transactions (division_id, bank_account_id, txn_date, amount, source_type, source_id, description, reference, created_by, updated_by)
             VALUES (?1, ?2, ?3, ?4, 'salary', ?5, ?6, ?7, ?8, ?8)`,
          )
          .bind(div, b.data.bankAccountId, date, -r.total_net, id, `${what} · ${label}`, label, user.id),
      );
      summary = `Paid from ${acc.bank_name} · ${acc.account_name} on ${date}`;
      break;
    }
    case "cancel":
      if (r.status === "cancelled") throw new DocError(409, "Already cancelled.");
      if (["approved", "paid"].includes(r.status) ? !approver : !editor) throw new DocError(403, "Only an approver can cancel an approved salary run.");
      stmts.push(
        db.prepare("UPDATE salary_runs SET status = 'cancelled', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id),
        db.prepare("UPDATE bank_transactions SET status = 'cancelled', updated_at = ?1 WHERE source_type = 'salary' AND source_id = ?2").bind(now, id),
        closeRequestsStatement(db, "salary_run", id),
      );
      summary = r.status === "paid" ? "Cancelled: the payment is crossed out of the bank account" : "Cancelled";
      break;
  }
  if (["submit", "approve", "approve_now", "reject", "recall"].includes(action)) {
    stmts.push(approvalActionStatement(db, { divisionId: div, docType: "salary_run", docId: id, action: action === "approve_now" ? "approve" : action, userId: user.id, comment }));
  }
  stmts.push(auditStatement(db, { userId: user.id, divisionId: div, entityType: "salary_run", entityId: id, action: action === "approve_now" ? "approve" : action, summary }));
  await db.batch(stmts);
  return c.json({ ok: true });
});
