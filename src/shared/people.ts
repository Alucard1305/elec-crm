/**
 * People (SPEC §6): employees, monthly attendance, salary runs. Letters' rich-text cleaner lives here too.
 * Pure functions shared by the Worker and the app, so the rules are tested once.
 */
import type { FieldDef } from "./entities";

export const EMPLOYEE_STATUSES = [
  { value: "active", label: "Active" },
  { value: "on_leave", label: "On leave" },
  { value: "terminated", label: "Terminated" },
];

export const EMPLOYEE_FIELDS: FieldDef[] = [
  { key: "employeeNumber", col: "employee_number", label: "Employee number", kind: "code", required: true, max: 20, pattern: "^[A-Za-z0-9._/-]{1,20}$", patternMessage: "Letters, numbers, dots and dashes only", aliases: ["employee no", "emp no", "emp number", "staff no", "id", "code", "employee code", "badge", "matricola"] },
  { key: "name", col: "name", label: "Name", kind: "text", required: true, max: 150, wide: true, aliases: ["employee", "employee name", "full name", "nome"] },
  { key: "divisionId", col: "division_id", label: "Division", kind: "ref", ref: "division", required: true },
  { key: "jobTitle", col: "job_title", label: "Job title", kind: "text", max: 100, aliases: ["designation", "position", "profession", "role", "mansione"] },
  { key: "nationality", col: "nationality", label: "Nationality", kind: "text", max: 60, aliases: ["country", "nazionalità"] },
  { key: "phone", col: "phone", label: "Phone", kind: "phone", max: 40, aliases: ["mobile", "tel"] },
  { key: "qid", col: "qid", label: "QID", kind: "text", max: 20, aliases: ["qid no", "qatar id", "id number", "rp", "residence permit"] },
  { key: "qidExpiry", col: "qid_expiry", label: "QID expiry", kind: "date", aliases: ["qid expiry date", "rp expiry"] },
  { key: "passportNumber", col: "passport_number", label: "Passport number", kind: "text", max: 30, aliases: ["passport", "passport no"] },
  { key: "passportExpiry", col: "passport_expiry", label: "Passport expiry", kind: "date", aliases: ["passport expiry date"] },
  { key: "joiningDate", col: "joining_date", label: "Joining date", kind: "date", aliases: ["joining", "date of joining", "doj", "start date", "data assunzione"] },
  { key: "status", col: "status", label: "Status", kind: "select", options: EMPLOYEE_STATUSES, default: "active" },
  { key: "basicSalary", col: "basic_salary", label: "Basic salary", kind: "money", required: true, default: 0, aliases: ["basic", "basic pay", "salary", "stipendio base"] },
  // Dad #1287: one "Allowance" (was Housing); Other allowances left the form (migration 0034 added them here).
  { key: "housingAllowance", col: "housing_allowance", label: "Allowance", kind: "money", default: 0, aliases: ["housing", "housing allowance", "accommodation", "hra", "allowance", "allowances", "other", "other allowance", "food"] },
  { key: "transportAllowance", col: "transport_allowance", label: "Transport allowance", kind: "money", default: 0, aliases: ["transport", "transportation"] },
  { key: "overtimeRate", col: "overtime_rate", label: "Overtime pay per hour (optional)", kind: "money", default: 0, hint: "Leave 0 to use the rule in Admin (basic ÷ 30 ÷ 8 × 125%).", aliases: ["ot rate", "overtime rate"] },
  { key: "bankName", col: "bank_name", label: "Bank", kind: "text", max: 80, aliases: ["bank", "bank name"] },
  { key: "iban", col: "iban", label: "IBAN", kind: "text", max: 40, pattern: "^[A-Za-z0-9 ]{0,40}$", patternMessage: "Letters and numbers only", aliases: ["iban", "account", "account number", "iban no"] },
];

/**
 * Attendance rows for one month. Hours travel like money (× 100), so "12.5" hours = 1250, which is how
 * attendance stores them (overtime_hours_centi).
 */
export const ATTENDANCE_FIELDS: FieldDef[] = [
  { key: "employeeNumber", col: "", label: "Employee number", kind: "text", required: true, max: 20, aliases: ["employee no", "emp no", "emp number", "staff no", "id", "code", "employee code", "badge"] },
  { key: "month", col: "", label: "Month (e.g. 11/2026)", kind: "text", required: true, max: 20, aliases: ["month", "period", "mese", "payroll month"] },
  { key: "daysWorked", col: "days_worked", label: "Days worked", kind: "qty", default: 0, aliases: ["days", "working days", "days present", "present", "giorni"] },
  { key: "overtimeHours", col: "overtime_hours_centi", label: "Overtime hours", kind: "money", default: 0, aliases: ["ot", "ot hours", "overtime", "overtime hrs", "straordinari"] },
  { key: "overtimeHolidayHours", col: "overtime_holiday_hours_centi", label: "Overtime hours on Fridays / holidays", kind: "money", default: 0, aliases: ["friday ot", "holiday ot", "fri ot", "ot friday", "ot holiday"] },
  { key: "absenceDays", col: "absence_days", label: "Absent days (unpaid)", kind: "qty", default: 0, aliases: ["absent", "absence", "absences", "absent days", "unpaid days", "assenze"] },
  { key: "leaveDays", col: "leave_days", label: "Leave days (paid)", kind: "qty", default: 0, aliases: ["leave", "annual leave", "sick leave", "ferie"] },
];

/** "2026-11", "11/2026", "11-2026", "Nov 2026", "November-26", an Excel date or "2026-11-30" → "2026-11". */
export function parseMonth(input: unknown): string | null {
  if (input instanceof Date && !Number.isNaN(input.getTime())) return `${input.getUTCFullYear()}-${String(input.getUTCMonth() + 1).padStart(2, "0")}`;
  if (typeof input !== "string" && typeof input !== "number") return null;
  const s = String(input).trim().toLowerCase();
  const ok = (y: number, m: number) => (y >= 2000 && y <= 2999 && m >= 1 && m <= 12 ? `${y}-${String(m).padStart(2, "0")}` : null);
  let m = /^(\d{4})[-/.](\d{1,2})(?:[-/.]\d{1,2})?$/.exec(s);
  if (m) return ok(Number(m[1]), Number(m[2]));
  m = /^(?:\d{1,2}[-/.])?(\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
  if (m) return ok(Number(m[2]!.length === 2 ? `20${m[2]}` : m[2]), Number(m[1]));
  m = /^([a-z]{3,9})[\s\-/.']*(\d{2}|\d{4})$/.exec(s);
  if (m) {
    const idx = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m[1]!.slice(0, 3));
    if (idx >= 0) return ok(Number(m[2]!.length === 2 ? `20${m[2]}` : m[2]), idx + 1);
  }
  return null;
}

export function monthLabel(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, 1)).toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

/** Salary rules, editable in Admin (settings key "salary_rules"). Percentages in basis points (12500 = 125%). */
export interface SalaryRules {
  daysPerMonth: number;
  hoursPerDay: number;
  overtimeBp: number;
  holidayOvertimeBp: number;
}

export const DEFAULT_SALARY_RULES: SalaryRules = { daysPerMonth: 30, hoursPerDay: 8, overtimeBp: 12500, holidayOvertimeBp: 15000 };

export interface SalaryEmployee {
  basicSalary: number;
  housingAllowance: number;
  transportAllowance: number;
  otherAllowance: number;
  overtimeRate: number;
}

export interface SalaryAttendance {
  daysWorked: number;
  overtimeHoursCenti: number;
  overtimeHolidayHoursCenti: number;
  absenceDays: number;
}

export interface SalaryLine {
  basic: number;
  allowances: number;
  overtime: number;
  deductions: number;
  net: number;
}

/**
 * One employee's pay for a month, in minor units (SPEC §6 People):
 * basic + allowances + overtime − absence deductions.
 * - Overtime: hourly basic (basic ÷ days ÷ hours) × 125% per hour, × 150% on Fridays / holidays (Qatar Labour Law
 *   art. 74). An employee's own overtime rate replaces the normal-hour pay; holidays then pay it × 150/125.
 * - Absent (unpaid) days cost one day of basic pay each (basic ÷ days). Paid leave costs nothing.
 * - Allowances are paid in full. Net never goes below zero.
 * - No attendance for the month = full basic and allowances, no overtime.
 */
export function calculateSalary(e: SalaryEmployee, a: SalaryAttendance | null, r: SalaryRules = DEFAULT_SALARY_RULES): SalaryLine {
  const basic = e.basicSalary;
  const allowances = e.housingAllowance + e.transportAllowance + e.otherAllowance;
  let overtime = 0;
  let deductions = 0;
  if (a) {
    const hourly = basic / r.daysPerMonth / r.hoursPerDay;
    const normalRate = e.overtimeRate > 0 ? e.overtimeRate : (hourly * r.overtimeBp) / 10000;
    const holidayRate = e.overtimeRate > 0 ? (e.overtimeRate * r.holidayOvertimeBp) / r.overtimeBp : (hourly * r.holidayOvertimeBp) / 10000;
    overtime = Math.round((normalRate * a.overtimeHoursCenti) / 100 + (holidayRate * a.overtimeHolidayHoursCenti) / 100);
    deductions = Math.min(basic, Math.round((basic / r.daysPerMonth) * a.absenceDays));
  }
  const net = Math.max(0, basic + allowances + overtime - deductions);
  return { basic, allowances, overtime, deductions, net };
}

const ALLOWED_TAGS = new Set(["p", "br", "b", "strong", "i", "em", "u", "ul", "ol", "li", "h3", "div"]);

/**
 * Keeps only simple formatting tags (bold, italic, underline, lists, paragraphs) and drops every attribute,
 * script and style. Letters are stored with this, so nothing a user pastes can run in the app.
 */
export function sanitizeLetterHtml(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|iframe|object|embed|template|svg|math)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<(script|style|iframe|object|embed|template|svg|math)\b[^>]*>/gi, "")
    .replace(/<(\/?)([a-z][a-z0-9]*)\b[^<>]*>/gi, (_m, close: string, tag: string) => {
      const t = tag.toLowerCase();
      if (!ALLOWED_TAGS.has(t)) return "";
      if (t === "br") return "<br>";
      return `<${close}${t === "div" ? "p" : t}>`;
    })
    // Anything left that is not one of the clean tags above is text.
    .replace(/<(?!\/?(?:p|br|b|strong|i|em|u|ul|ol|li|h3)>)/g, "&lt;")
    .trim();
}

/** Template placeholders for letters: {client}, {contact}, {project}, {date}, {company}. Unknown ones stay. */
export function fillLetter(text: string, v: Record<string, string>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k]! : m));
}
