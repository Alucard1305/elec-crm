import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Banknote, CalendarDays, Check, FileSpreadsheet, IdCard, Pencil, Plus, RefreshCw, Send, Undo2, Upload, Users, Wallet, X } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { EMPLOYEE_FIELDS, EMPLOYEE_STATUSES, monthLabel } from "@shared/people";
import { formatAppDate, formatAppDateTime, formatMoney, parseMoney, todayInQatar } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { usePermission, useSession } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { StatusPill, statusLabel } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { DetailsSection, RecordLayout } from "@/components/record/details";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { PathBar } from "@/components/record/path-bar";
import { EntityFormDialog, ErrorBox } from "@/components/record/entity-form";
import { AttachmentsCard, PhotoBox } from "@/components/record/attachments";
import { loadChunk } from "@/lib/chunk";

/** "1250" (hours × 100) → "12.5" */
const hours = (centi: number | null | undefined) => (centi ? String(centi / 100) : "0");
const previousMonth = () => {
  const [y, m] = todayInQatar().split("-").map(Number);
  return m === 1 ? `${y! - 1}-12` : `${y}-${String(m! - 1).padStart(2, "0")}`;
};

// ---------------------------------------------------------------------------
// Employees
// ---------------------------------------------------------------------------

interface EmployeeListRow {
  id: number;
  employeeNumber: string;
  name: string;
  jobTitle: string | null;
  nationality: string | null;
  status: string;
  joiningDate: string | null;
  qidExpiry: string | null;
  passportExpiry: string | null;
  basicSalary: number;
  allowances: number;
  iban: string | null;
  divisionName: string;
}

const soon = (d: string | null) => !!d && d <= new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const expiry = (d: string | null) => (d ? <span className={soon(d) ? "font-medium text-danger" : undefined}>{formatAppDate(d)}</span> : "—");

const employeeColumns: ListColumn<EmployeeListRow>[] = [
  {
    accessorKey: "employeeNumber",
    header: "No.",
    cell: ({ row }) => (
      <Link to={`/employees/${row.original.id}`} className="font-medium text-info hover:underline">
        {row.original.employeeNumber}
      </Link>
    ),
  },
  { accessorKey: "name", header: "Name" },
  { accessorKey: "jobTitle", header: "Job title" },
  { accessorKey: "divisionName", header: "Division" },
  { accessorKey: "nationality", header: "Nationality" },
  { accessorKey: "joiningDate", header: "Joined", cell: ({ getValue }) => formatAppDate(getValue<string | null>()) },
  { accessorKey: "qidExpiry", header: "QID expiry", cell: ({ row }) => expiry(row.original.qidExpiry), exportValue: (r) => r.qidExpiry },
  { accessorKey: "basicSalary", header: "Basic", numeric: true, cell: ({ getValue }) => formatMoney(getValue<number>()), exportValue: (r) => r.basicSalary / 100 },
  { accessorKey: "allowances", header: "Allowances", numeric: true, cell: ({ getValue }) => formatMoney(getValue<number>()), exportValue: (r) => r.allowances / 100 },
  { accessorKey: "iban", header: "IBAN", cell: ({ getValue }) => getValue<string | null>() || <span className="text-danger">Missing</span> },
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
];

function EmployeeFormDialog({ employee, onClose, inline }: { employee?: Record<string, unknown> & { id: number }; onClose: () => void; inline?: boolean }) {
  const { divisions, division } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  return (
    <EntityFormDialog
      title={inline ? "Details" : employee ? `Edit ${String(employee.employee_number)} · ${String(employee.name)}` : "New employee"}
      inline={inline}
      // Dad #1238: Name first and two thirds wide beside the employee number; the short fields at half of the old width.
      gridClassName={
        "lg:grid-cols-6 lg:[&>*]:col-span-1 lg:[&>:has(#employee-name)]:order-first lg:[&>:has(#employee-name)]:col-span-4 " +
        "lg:[&>:has(:is(#employee-employeeNumber,#employee-jobTitle,#employee-nationality,#employee-photo))]:col-span-2"
      }
      // Dad #1320: the photo sits in the free space under Joining date (saved employees only: the file needs the record).
      fields={employee ? [...EMPLOYEE_FIELDS, { key: "photo", col: "", label: "Photo", kind: "text" }] : EMPLOYEE_FIELDS}
      custom={employee ? { photo: () => <PhotoBox id="employee-photo" entityType="employee_photo" entityId={employee.id} label={`Photo of ${String(employee.name)}`} /> } : undefined}
      // Dad #1238: Bank and IBAN off the form; hidden fields still save their stored values (the bank transfer file uses them).
      hide={(key) => key === "bankName" || key === "iban"}
      initial={employee ?? { division_id: division?.id ?? null }} // Dad #1257: employee number typed by the office, no automatic number
      idPrefix="employee"
      submitLabel={employee ? undefined : "Add employee"}
      refOptions={{ divisionId: divisions.map((d) => ({ value: d.id, label: d.name })) }}
      onSubmit={async (json) => {
        delete json.photo;
        if (employee) {
          await api(`/employees/${employee.id}`, { method: "PUT", json });
          await qc.invalidateQueries({ queryKey: ["employee", String(employee.id)] });
        } else {
          const r = await api<{ id: number }>("/employees", { method: "POST", json });
          navigate(`/employees/${r.id}`);
        }
        await qc.invalidateQueries({ queryKey: ["employees"] });
      }}
      onClose={onClose}
    />
  );
}

export function EmployeesListPage() {
  const { division } = useSession();
  const navigate = useNavigate();
  const canEdit = usePermission("employees") === "edit";
  const [creating, setCreating] = useState(false);
  return (
    <>
      {creating && <EmployeeFormDialog onClose={() => setCreating(false)} />}
      <DataTable<EmployeeListRow>
        title="Employees"
        icon={<Users />}
        endpoint="/employees"
        queryKey="employees"
        columns={employeeColumns}
        initialSort={[{ id: "name", desc: false }]}
        views={[
          { key: "active", label: "Current employees", params: {} },
          { key: "expiring", label: "QID / passport expiring in 60 days", params: { view: "expiring" } },
          { key: "no_iban", label: "Without IBAN", params: { view: "no_iban" } },
          { key: "terminated", label: "Terminated", params: { view: "terminated" } },
          { key: "all", label: "All employees", params: { view: "all" } },
        ]}
        extraParams={{ divisionId: division?.id }}
        rowHref={(r) => `/employees/${r.id}`}
        actions={
          <>
            <Button onClick={() => navigate("/employees/attendance")} data-testid="attendance-link">
              <CalendarDays /> Attendance
            </Button>
            <Button onClick={() => navigate("/salary-runs")} data-testid="salary-runs-link">
              <Wallet /> Salaries
            </Button>
            {canEdit && (
              <Button variant="neutral" onClick={() => setCreating(true)} data-testid="new-employee">
                <Plus /> New employee
              </Button>
            )}
          </>
        }
        mobileTitle={(r) => `${r.employeeNumber} · ${r.name}`}
        mobileSubtitle={(r) => (
          <span className="flex flex-wrap items-center gap-2">
            {r.jobTitle ?? r.divisionName} · QAR {formatMoney(r.basicSalary + r.allowances)} <StatusPill status={r.status} />
          </span>
        )}
      />
    </>
  );
}

interface EmployeeDetail {
  employee: Record<string, unknown> & { id: number; status: string };
  attendance: { month: string; daysWorked: number; overtimeHours: number; overtimeHolidayHours: number; absenceDays: number; leaveDays: number }[];
  salaries: { runId: number; number: string | null; month: string; status: string; basic: number; allowances: number; overtime: number; deductions: number; net: number }[];
  activity: ActivityItem[];
  canEdit: boolean;
}

export function EmployeeRecordPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ["employee", id], queryFn: () => api<EmployeeDetail>(`/employees/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This employee could not be loaded."} onRetry={() => q.refetch()} />;
  const { employee: e, attendance, salaries, activity, canEdit } = q.data;
  const money = (k: string) => formatMoney(Number(e[k] ?? 0));
  const gross = ["basic_salary", "housing_allowance", "transport_allowance", "other_allowance"].reduce((s, k) => s + Number(e[k] ?? 0), 0);
  const str = (k: string) => (e[k] ? String(e[k]) : null);
  return (
    <>
      <RecordLayout
        header={
          <HighlightsPanel
            icon={<IdCard />}
            objectLabel={`Employee · ${String(e.division_name)}`}
            title={<span data-testid="employee-title">{`${String(e.employee_number)} · ${String(e.name)}`}</span>}
            fields={[
              { label: "Job title", value: str("job_title") ?? "—" },
              { label: "Monthly pay", value: <span className="font-semibold">QAR {formatMoney(gross)}</span> },
              { label: "QID expiry", value: expiry(str("qid_expiry")) },
              { label: "Status", value: <StatusPill status={e.status} /> },
            ]}
          />
        }
        main={
          <>
            {/* Editors change the details in place, no Edit button (Dad #1010, as projects #977). */}
            {canEdit ? (
              <EmployeeFormDialog key={String(e.updated_at ?? e.id)} employee={e} inline onClose={() => {}} />
            ) : (
            <DetailsSection
              fields={[
                { label: "Nationality", value: str("nationality") },
                { label: "Phone", value: str("phone") },
                { label: "QID", value: str("qid") },
                { label: "Passport", value: str("passport_number") ? `${str("passport_number")} · expires ${formatAppDate(str("passport_expiry"))}` : null },
                { label: "Joined", value: formatAppDate(str("joining_date")) },
                { label: "Status", value: EMPLOYEE_STATUSES.find((s) => s.value === e.status)?.label },
                { label: "Basic salary", value: `QAR ${money("basic_salary")}` },
                { label: "Allowances", value: `Allowance ${money("housing_allowance")} · Transport ${money("transport_allowance")}` },
                { label: "Overtime per hour", value: Number(e.overtime_rate) ? `QAR ${money("overtime_rate")}` : "Rule in Admin (125% / 150% of hourly basic)" },
                { label: "Bank", value: [str("bank_name"), str("iban")].filter(Boolean).join(" · ") || <span className="text-danger">No IBAN: needed for the bank transfer file</span>, wide: true },
              ]}
            />
            )}
            <Card>
              <CardHeader icon={<CalendarDays />} title="Attendance" count={attendance.length} />
              {attendance.length === 0 ? (
                <p className="px-4 pb-4 text-muted">No attendance imported yet.</p>
              ) : (
                <SimpleTable
                  head={["Month", "Days", "Overtime h", "Fri/holiday h", "Absent", "Leave"]}
                  rows={attendance.map((a) => [monthLabel(a.month), a.daysWorked, hours(a.overtimeHours), hours(a.overtimeHolidayHours), a.absenceDays, a.leaveDays])}
                />
              )}
            </Card>
            <Card>
              <CardHeader icon={<Wallet />} title="Salaries" count={salaries.length} />
              {salaries.length === 0 ? (
                <p className="px-4 pb-4 text-muted">No salary runs yet.</p>
              ) : (
                <SimpleTable
                  head={["Month", "Run", "Gross", "Deductions", "Net", "Status"]}
                  rows={salaries.map((s) => [
                    monthLabel(s.month),
                    <Link key="l" to={`/salary-runs/${s.runId}`} className="text-info hover:underline">
                      {s.number ?? `Draft #${s.runId}`}
                    </Link>,
                    formatMoney(s.basic + s.allowances + s.overtime),
                    formatMoney(s.deductions),
                    <strong key="n">{formatMoney(s.net)}</strong>,
                    <StatusPill key="s" status={s.status} />,
                  ])}
                />
              )}
            </Card>
            <ActivityTimeline items={activity} />
          </>
        }
        side={
          <>
            <AttachmentsCard entityType="employee" entityId={e.id} title="QID, passport and contract" />
          </>
        }
      />
    </>
  );
}

/** Small read-only table; numbers in columns after the first two are right-aligned. */
function SimpleTable({ head, rows, numericFrom = 1 }: { head: string[]; rows: ReactNode[][]; numericFrom?: number }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
            {head.map((h, i) => (
              <th key={h} className={`h-8 px-3 font-semibold first:ps-4 ${i >= numericFrom ? "text-end" : "text-start"}`}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-line-soft">
              {r.map((c, j) => (
                <td key={j} className={`h-9 px-3 first:ps-4 ${j >= numericFrom ? "num text-end" : ""}`}>
                  {c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Attendance (one month, one division)
// ---------------------------------------------------------------------------

interface AttendanceRow {
  employeeId: number;
  employeeNumber: string;
  name: string;
  jobTitle: string | null;
  status: string;
  attendanceId: number | null;
  daysWorked: number | null;
  overtimeHours: number | null;
  overtimeHolidayHours: number | null;
  absenceDays: number | null;
  leaveDays: number | null;
}

function DivisionMonthPicker({ divisionId, setDivisionId, month, setMonth }: { divisionId: number | null; setDivisionId: (v: number) => void; month: string; setMonth: (v: string) => void }) {
  const { divisions } = useSession();
  return (
    <FormGrid className="px-4 pb-4">
      <Field label="Division" htmlFor="att-division" required>
        <Select id="att-division" value={divisionId ?? ""} onChange={(e) => setDivisionId(Number(e.target.value))} data-testid="att-division">
          <option value="" disabled>
            Choose…
          </option>
          {divisions.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Month" htmlFor="att-month" required>
        <Input id="att-month" type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} data-testid="att-month" />
      </Field>
    </FormGrid>
  );
}

export function AttendancePage() {
  const { division, user } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [divisionId, setDivisionId] = useState<number | null>(division?.id ?? null);
  const [month, setMonth] = useState(previousMonth);
  const [editing, setEditing] = useState<AttendanceRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: ["attendance", divisionId, month],
    queryFn: () => api<{ rows: AttendanceRow[]; run: { id: number; number: string | null; status: string } | null; canEdit: boolean }>(`/attendance?divisionId=${divisionId}&month=${month}`),
    enabled: !!divisionId,
  });
  const rows = q.data?.rows ?? [];
  const missing = rows.filter((r) => !r.attendanceId && r.status !== "terminated").length;
  const prepare = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: number }>("/salary-runs", { method: "POST", json: { divisionId, month } });
      await qc.invalidateQueries({ queryKey: ["salary-runs"] });
      navigate(`/salary-runs/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          icon={<CalendarDays />}
          title="Attendance"
          actions={
            <>
              {user.isSuperAdmin && (
                <Button onClick={() => navigate("/admin/import?target=attendance")} data-testid="att-import">
                  <Upload /> Import Excel sheet
                </Button>
              )}
              {q.data?.run ? (
                <Button variant="neutral" onClick={() => navigate(`/salary-runs/${q.data!.run!.id}`)}>
                  <Wallet /> Salary run {q.data.run.number ?? "(draft)"}
                </Button>
              ) : (
                q.data?.canEdit &&
                rows.length > 0 && (
                  <Button variant="brand" onClick={() => void prepare()} disabled={busy} data-testid="att-prepare">
                    <Wallet /> Prepare salaries
                  </Button>
                )
              )}
            </>
          }
        />
        <DivisionMonthPicker divisionId={divisionId} setDivisionId={setDivisionId} month={month} setMonth={setMonth} />
        {error && (
          <div className="px-4 pb-3">
            <ErrorBox message={error} />
          </div>
        )}
      </Card>
      {!divisionId ? (
        <EmptyState icon={<CalendarDays />} title="Choose a division" body="Attendance and salaries are per division." />
      ) : q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message={q.error.message} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<Users />} title="No employees in this division" body="Add employees or import them from Excel first." />
      ) : (
        <Card>
          <CardHeader icon={<Users />} title={monthLabel(month)} count={rows.length} />
          {missing > 0 && (
            <p className="px-4 pb-2 text-sm text-muted">
              {missing} employee{missing === 1 ? "" : "s"} without attendance for this month: they get full basic and allowances and no overtime.
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-4 text-start font-semibold">Employee</th>
                  <th className="px-3 text-end font-semibold">Days</th>
                  <th className="px-3 text-end font-semibold">Overtime h</th>
                  <th className="px-3 text-end font-semibold">Fri/holiday h</th>
                  <th className="px-3 text-end font-semibold">Absent</th>
                  <th className="px-3 text-end font-semibold">Leave</th>
                  <th className="px-3" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.employeeId} className="border-b border-line-soft">
                    <td className="h-10 px-4">
                      <Link to={`/employees/${r.employeeId}`} className="text-info hover:underline">
                        {r.employeeNumber} · {r.name}
                      </Link>
                    </td>
                    {r.attendanceId ? (
                      <>
                        <td className="num px-3 text-end">{r.daysWorked}</td>
                        <td className="num px-3 text-end">{hours(r.overtimeHours)}</td>
                        <td className="num px-3 text-end">{hours(r.overtimeHolidayHours)}</td>
                        <td className="num px-3 text-end">{r.absenceDays}</td>
                        <td className="num px-3 text-end">{r.leaveDays}</td>
                      </>
                    ) : (
                      <td colSpan={5} className="px-3 text-end text-muted">
                        Not entered
                      </td>
                    )}
                    <td className="px-3 text-end">
                      {q.data?.canEdit && (
                        <Button size="sm" onClick={() => setEditing(r)} aria-label={`Edit attendance of ${r.name}`} data-testid={`att-edit-${r.employeeNumber}`}>
                          <Pencil />
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {editing && <AttendanceDialog row={editing} month={month} onClose={() => setEditing(null)} />}
    </div>
  );
}

function AttendanceDialog({ row, month, onClose }: { row: AttendanceRow; month: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState({
    daysWorked: String(row.daysWorked ?? 0),
    overtimeHours: hours(row.overtimeHours),
    overtimeHolidayHours: hours(row.overtimeHolidayHours),
    absenceDays: String(row.absenceDays ?? 0),
    leaveDays: String(row.leaveDays ?? 0),
  });
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const days = ["daysWorked", "absenceDays", "leaveDays"].map((k) => Number(v[k as keyof typeof v]));
    const ot = [parseMoney(v.overtimeHours), parseMoney(v.overtimeHolidayHours)];
    if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 31)) return setError("Days must be whole numbers from 0 to 31.");
    if (ot.some((h) => h === null || h < 0)) return setError("Enter the overtime hours, e.g. 12.5");
    setSaving(true);
    try {
      await api("/attendance", { method: "PUT", json: { employeeId: row.employeeId, month, daysWorked: days[0], overtimeHours: ot[0], overtimeHolidayHours: ot[1], absenceDays: days[1], leaveDays: days[2] } });
      await qc.invalidateQueries({ queryKey: ["attendance"] });
      onClose();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Saving failed. Try again.");
      setSaving(false);
    }
  };
  const field = (key: keyof typeof v, label: string, hint?: string) => (
    <Field label={label} htmlFor={`att-${key}`} hint={hint}>
      <Input id={`att-${key}`} inputMode="decimal" value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} data-testid={`att-${key}`} />
    </Field>
  );
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${row.name} · ${monthLabel(month)}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} disabled={saving} data-testid="att-save">
            {saving ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <FormGrid>
        {field("daysWorked", "Days worked")}
        {field("absenceDays", "Absent days (unpaid)", "Each costs one day of basic pay.")}
        {field("overtimeHours", "Overtime hours", "Paid at 125% of the hourly basic.")}
        {field("overtimeHolidayHours", "Overtime on Fridays / holidays", "Paid at 150%.")}
        {field("leaveDays", "Leave days (paid)")}
      </FormGrid>
      <div className="mt-3">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Salary runs
// ---------------------------------------------------------------------------

interface RunListRow {
  id: number;
  number: string | null;
  month: string;
  status: string;
  totalGross: number;
  totalDeductions: number;
  totalNet: number;
  paymentDate: string | null;
  divisionName: string;
  employees: number;
}

const runLabel = (r: { number: string | null; id: number }) => r.number ?? `Draft #${r.id}`;

const runColumns: ListColumn<RunListRow>[] = [
  {
    accessorKey: "month",
    header: "Month",
    cell: ({ row }) => (
      <Link to={`/salary-runs/${row.original.id}`} className="font-medium text-info hover:underline">
        {monthLabel(row.original.month)}
      </Link>
    ),
    exportValue: (r) => r.month,
  },
  { accessorKey: "number", header: "Number", cell: ({ row }) => runLabel(row.original), exportValue: (r) => runLabel(r) },
  { accessorKey: "divisionName", header: "Division" },
  { accessorKey: "employees", header: "Employees", numeric: true },
  { accessorKey: "totalGross", header: "Gross", numeric: true, cell: ({ getValue }) => formatMoney(getValue<number>()), exportValue: (r) => r.totalGross / 100 },
  { accessorKey: "totalDeductions", header: "Deductions", numeric: true, cell: ({ getValue }) => formatMoney(getValue<number>()), exportValue: (r) => r.totalDeductions / 100 },
  { accessorKey: "totalNet", header: "Net to pay", numeric: true, cell: ({ getValue }) => <strong>{formatMoney(getValue<number>())}</strong>, exportValue: (r) => r.totalNet / 100 },
  { accessorKey: "paymentDate", header: "Paid on", cell: ({ getValue }) => formatAppDate(getValue<string | null>()) },
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
];

export function SalaryRunsListPage() {
  const { division } = useSession();
  const canEdit = usePermission("employees") === "edit";
  const [creating, setCreating] = useState(false);
  return (
    <>
      {creating && <NewRunDialog onClose={() => setCreating(false)} />}
      <DataTable<RunListRow>
        title="Salaries"
        icon={<Wallet />}
        endpoint="/salary-runs"
        queryKey="salary-runs"
        columns={runColumns}
        views={[
          { key: "all", label: "All salary runs", params: {} },
          { key: "to_pay", label: "Approved, not paid", params: { view: "to_pay" } },
          { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
          { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
        ]}
        extraParams={{ divisionId: division?.id }}
        rowHref={(r) => `/salary-runs/${r.id}`}
        actions={
          canEdit && (
            <Button variant="neutral" onClick={() => setCreating(true)} data-testid="new-salary-run">
              <Plus /> Prepare salaries
            </Button>
          )
        }
        mobileTitle={(r) => `${monthLabel(r.month)} · ${r.divisionName}`}
        mobileSubtitle={(r) => (
          <span className="flex flex-wrap items-center gap-2">
            {r.employees} employees · QAR {formatMoney(r.totalNet)} <StatusPill status={r.status} />
          </span>
        )}
      />
    </>
  );
}

function NewRunDialog({ onClose }: { onClose: () => void }) {
  const { division } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [divisionId, setDivisionId] = useState<number | null>(division?.id ?? null);
  const [month, setMonth] = useState(previousMonth);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const create = async () => {
    if (!divisionId) return setError("Choose the division.");
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: number }>("/salary-runs", { method: "POST", json: { divisionId, month } });
      await qc.invalidateQueries({ queryKey: ["salary-runs"] });
      navigate(`/salary-runs/${r.id}`);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Prepare salaries"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void create()} disabled={busy} data-testid="run-create">
            {busy ? "Calculating…" : "Calculate"}
          </Button>
        </>
      }
    >
      <p className="mb-3 text-muted">Every current employee of the division, with the month's attendance: basic + allowances + overtime − unpaid absences. You can adjust each line before approval.</p>
      <div className="-mx-4">
        <DivisionMonthPicker divisionId={divisionId} setDivisionId={setDivisionId} month={month} setMonth={setMonth} />
      </div>
      <ErrorBox message={error} />
    </Modal>
  );
}

interface RunLine {
  id: number;
  employeeId: number;
  employeeNumber: string;
  name: string;
  jobTitle: string | null;
  bankName: string | null;
  iban: string | null;
  basic: number;
  allowances: number;
  overtime: number;
  deductions: number;
  net: number;
  daysWorked: number;
  absenceDays: number;
  overtimeHours: number;
  overtimeHolidayHours: number;
  hasAttendance: number;
  notes: string | null;
}

interface RunDetail {
  run: Record<string, unknown> & { id: number; division_id: number; number: string | null; month: string; status: string; total_gross: number; total_deductions: number; total_net: number };
  lines: RunLine[];
  approvals: { id: number; action: string; comment: string | null; at: number; userName: string | null }[];
  activity: ActivityItem[];
  canEdit: boolean;
  canApprove: boolean;
}

/** Bank-transfer Excel file: one row per employee with IBAN and net pay. */
async function downloadBankFile(d: RunDetail) {
  const { default: writeXlsxFile } = await loadChunk(() => import("write-excel-file"));
  const ref = `SALARY ${monthLabel(d.run.month).toUpperCase()}`;
  const bold = { fontWeight: "bold" as const };
  const rows = [
    ["Employee no.", "Name", "Bank", "IBAN", "Amount", "Currency", "Reference"].map((value) => ({ value, ...bold })),
    ...d.lines
      .filter((l) => l.net > 0)
      .map((l) => [{ value: l.employeeNumber }, { value: l.name }, { value: l.bankName ?? "" }, { value: (l.iban ?? "").replace(/\s+/g, "") }, { value: l.net / 100, type: Number, format: "#,##0.00" }, { value: "QAR" }, { value: ref }]),
    [null, { value: "TOTAL", ...bold }, null, null, { value: d.run.total_net / 100, type: Number, format: "#,##0.00", ...bold }, null, null],
  ];
  await writeXlsxFile(rows, { fileName: `Salaries-${d.run.month}-${d.run.number ?? d.run.id}.xlsx`, columns: [{ width: 12 }, { width: 30 }, { width: 18 }, { width: 32 }, { width: 14 }, { width: 9 }, { width: 24 }] });
}

export function SalaryRunRecordPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { action: string; title: string; required?: boolean }>(null);
  const [comment, setComment] = useState("");
  const [paying, setPaying] = useState(false);
  const [line, setLine] = useState<RunLine | null>(null);
  const q = useQuery({ queryKey: ["salary-run", id], queryFn: () => api<RunDetail>(`/salary-runs/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This salary run could not be loaded."} onRetry={() => q.refetch()} />;
  const d = q.data;
  const { run: r, lines, approvals, activity, canEdit, canApprove } = d;
  const label = runLabel(r);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["salary-run"] });
    await qc.invalidateQueries({ queryKey: ["salary-runs"] });
    await qc.invalidateQueries({ queryKey: ["approvals"] });
    await qc.invalidateQueries({ queryKey: ["notifications-count"] });
    await qc.invalidateQueries({ queryKey: ["attendance"] });
  };
  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/salary-runs/${r.id}/action`, { method: "POST", json: { action, comment: comment.trim() || null, ...extra } });
      await refresh();
      setDialog(null);
      setComment("");
      setPaying(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const actions: ReactNode[] = [];
  const btn = (key: string, node: ReactNode, onClick: () => void, variant: "brand" | "neutral" | "danger" = "neutral") =>
    actions.push(
      <Button key={key} variant={variant} onClick={onClick} disabled={busy} data-testid={`run-${key}`}>
        {node}
      </Button>,
    );
  const draft = ["draft", "rejected"].includes(r.status);
  if (draft && canEdit) {
    btn("recalculate", <><RefreshCw /> Recalculate</>, () => void act("recalculate"));
    btn("submit", <><Send /> Submit for approval</>, () => void act("submit"), canApprove ? "neutral" : "brand");
    if (canApprove) btn("approve-now", <><Check /> Approve now</>, () => void act("approve_now"), "brand");
  }
  if (r.status === "submitted") {
    if (canApprove) {
      btn("approve", <><Check /> Approve</>, () => void act("approve"), "brand");
      btn("reject", <><X /> Reject</>, () => setDialog({ action: "reject", title: `Reject ${label}`, required: true }), "danger");
    }
    if (canEdit) btn("recall", <><Undo2 /> Recall</>, () => void act("recall"));
  }
  if (["approved", "paid"].includes(r.status)) btn("bank-file", <><FileSpreadsheet /> Bank transfer Excel</>, () => void downloadBankFile(d).catch((e: Error) => setError(e.message)));
  if (r.status === "approved" && (canEdit || canApprove)) btn("pay", <><Banknote /> Record payment</>, () => setPaying(true), "brand");
  if (r.status !== "cancelled" && (["approved", "paid"].includes(r.status) ? canApprove : canEdit)) btn("cancel", <><Ban /> Cancel</>, () => setDialog({ action: "cancel", title: `Cancel ${label}?` }));

  const noIban = r.status === "paid" ? 0 : lines.filter((l) => l.net > 0 && !l.iban).length;
  const noAtt = draft ? lines.filter((l) => !l.hasAttendance).length : 0;
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Wallet />}
          objectLabel={`Salaries · ${String(r.division_name)}`}
          title={<span data-testid="run-title">{`${monthLabel(r.month)} · ${label}`}</span>}
          actions={<>{actions}</>}
          fields={[
            { label: "Employees", value: lines.length },
            { label: "Gross", value: `QAR ${formatMoney(r.total_gross)}` },
            { label: "Net to pay", value: <span className="font-semibold" data-testid="run-net">QAR {formatMoney(r.total_net)}</span> },
            { label: "Status", value: <StatusPill status={r.status} /> },
          ]}
        />
      }
      path={
        <PathBar
          stages={[
            { key: "draft", label: "Draft" },
            { key: "submitted", label: "Submitted" },
            { key: "approved", label: "Approved" },
            { key: "paid", label: "Paid" },
          ]}
          current={r.status}
          offPath={["rejected", "cancelled"].includes(r.status) ? { label: statusLabel(r.status) } : undefined}
        />
      }
      main={
        <>
          {error && <ErrorBox message={error} />}
          {r.status === "rejected" && r.rejection_comment ? (
            <p role="status" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2">
              <strong>Rejected:</strong> {String(r.rejection_comment)}. Adjust and submit again.
            </p>
          ) : null}
          {(noIban > 0 || noAtt > 0) && (
            <p role="status" className="rounded border border-warning/40 bg-[#fbe3b6]/50 px-3 py-2 text-sm">
              {noAtt > 0 && <span className="block">{noAtt} employee{noAtt === 1 ? " has" : "s have"} no attendance for this month: full pay, no overtime. Import attendance, then Recalculate.</span>}
              {noIban > 0 && <span className="block">{noIban} employee{noIban === 1 ? " has" : "s have"} no IBAN: add it on the employee page before the bank transfer.</span>}
            </p>
          )}
          {r.status === "paid" && (
            <DetailsSection
              fields={[
                { label: "Paid on", value: formatAppDate(String(r.payment_date)) },
                { label: "From", value: `${String(r.bank_name ?? "")} · ${String(r.account_name ?? "")}` },
              ]}
            />
          )}
          <Card>
            <CardHeader icon={<Users />} title="Employees" count={lines.length} />
            {draft && canEdit && <p className="px-4 pb-2 text-sm text-muted">Click a line to change its overtime or deductions (advances, fines).</p>}
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                    <th className="h-8 px-4 text-start font-semibold">Employee</th>
                    <th className="px-3 text-end font-semibold">Days</th>
                    <th className="px-3 text-end font-semibold">Basic</th>
                    <th className="px-3 text-end font-semibold">Allowances</th>
                    <th className="px-3 text-end font-semibold">Overtime</th>
                    <th className="px-3 text-end font-semibold">Deductions</th>
                    <th className="px-3 text-end font-semibold">Net</th>
                  </tr>
                </thead>
                <tbody>
                  {lines.map((l) => (
                    <tr
                      key={l.id}
                      className={`border-b border-line-soft ${draft && canEdit ? "cursor-pointer hover:bg-hover" : ""}`}
                      onClick={draft && canEdit ? () => setLine(l) : undefined}
                      data-testid={`run-line-${l.employeeNumber}`}
                    >
                      <td className="h-10 px-4">
                        <span className="block">
                          {l.employeeNumber} · {l.name}
                        </span>
                        {(l.notes || !l.hasAttendance) && <span className="block text-xs text-muted">{l.notes ?? "No attendance"}</span>}
                      </td>
                      <td className="num px-3 text-end">{l.hasAttendance ? `${l.daysWorked}${l.absenceDays ? ` (−${l.absenceDays})` : ""}` : "—"}</td>
                      <td className="num px-3 text-end">{formatMoney(l.basic)}</td>
                      <td className="num px-3 text-end">{formatMoney(l.allowances)}</td>
                      <td className="num px-3 text-end" title={`${hours(l.overtimeHours)} h + ${hours(l.overtimeHolidayHours)} h Fri/holiday`}>
                        {formatMoney(l.overtime)}
                      </td>
                      <td className="num px-3 text-end">{l.deductions ? `−${formatMoney(l.deductions)}` : "0.00"}</td>
                      <td className="num px-3 text-end font-semibold">{formatMoney(l.net)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="bg-[#fafaf9] font-semibold">
                    <td className="h-10 px-4">Total</td>
                    <td />
                    <td className="num px-3 text-end">{formatMoney(lines.reduce((s, l) => s + l.basic, 0))}</td>
                    <td className="num px-3 text-end">{formatMoney(lines.reduce((s, l) => s + l.allowances, 0))}</td>
                    <td className="num px-3 text-end">{formatMoney(lines.reduce((s, l) => s + l.overtime, 0))}</td>
                    <td className="num px-3 text-end">{formatMoney(r.total_deductions)}</td>
                    <td className="num px-3 text-end">{formatMoney(r.total_net)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </Card>
          <Card>
            <CardHeader icon={<Check />} title="Approval history" count={approvals.length} />
            {approvals.length === 0 ? (
              <p className="px-4 pb-4 text-muted">Not submitted yet.</p>
            ) : (
              <ul className="divide-y divide-line-soft px-4 pb-2">
                {approvals.map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <span className="font-medium">{statusLabel(a.action === "submit" ? "submitted" : a.action === "approve" ? "approved" : a.action === "reject" ? "rejected" : "recalled")}</span> by {a.userName ?? "—"} ·{" "}
                    <span className="text-muted">{formatAppDateTime(a.at)}</span>
                    {a.comment && <span className="block text-muted">“{a.comment}”</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <ActivityTimeline items={activity} />
          {dialog && (
            <Modal
              open
              onOpenChange={(o) => !o && setDialog(null)}
              title={dialog.title}
              footer={
                <>
                  <Button onClick={() => setDialog(null)}>Back</Button>
                  <Button variant="danger" disabled={busy || (dialog.required && !comment.trim())} onClick={() => void act(dialog.action)} data-testid="run-confirm">
                    {dialog.action === "reject" ? "Reject" : "Cancel salary run"}
                  </Button>
                </>
              }
            >
              <Field label={dialog.required ? "Reason" : "Comment"} htmlFor="run-comment" required={dialog.required}>
                <Textarea id="run-comment" rows={3} value={comment} onChange={(ev) => setComment(ev.target.value)} />
              </Field>
              {dialog.action === "cancel" && r.status === "paid" && <p className="mt-2 text-sm text-muted">The payment is crossed out of the bank account. The month can then be prepared again.</p>}
            </Modal>
          )}
          {paying && <PayDialog divisionId={r.division_id} total={r.total_net} busy={busy} onPay={(bankAccountId, paymentDate) => void act("pay", { bankAccountId, paymentDate })} onClose={() => setPaying(false)} />}
          {line && <LineDialog runId={r.id} line={line} onClose={() => setLine(null)} onSaved={refresh} />}
        </>
      }
      side={<AttachmentsCard entityType="salary_run" entityId={r.id} title="Bank receipt and files" />}
    />
  );
}

function PayDialog({ divisionId, total, busy, onPay, onClose }: { divisionId: number; total: number; busy: boolean; onPay: (bankAccountId: number, date: string) => void; onClose: () => void }) {
  const banks = useQuery({ queryKey: ["banks", "all"], queryFn: () => api<{ rows: { id: number; divisionId: number; kind: string; bankName: string; accountName: string; currency: string; status: string }[] }>("/banks") });
  const accounts = (banks.data?.rows ?? []).filter((b) => b.status === "active" && b.divisionId === divisionId && b.currency === "QAR");
  const [account, setAccount] = useState("");
  const [date, setDate] = useState(todayInQatar);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Pay QAR ${formatMoney(total)}`}
      footer={
        <>
          <Button onClick={onClose}>Back</Button>
          <Button variant="brand" disabled={busy || !account} onClick={() => onPay(Number(account), date)} data-testid="pay-save">
            Record payment
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Paid from" htmlFor="pay-account" required>
          <Select id="pay-account" value={account} onChange={(e) => setAccount(e.target.value)} data-testid="pay-account">
            <option value="">Choose…</option>
            {accounts.map((b) => (
              <option key={b.id} value={b.id}>
                {b.bankName} · {b.accountName}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Payment date" htmlFor="pay-date" required>
          <Input id="pay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </FormGrid>
      <p className="mt-3 text-sm text-muted">One payment of the total leaves the account. Upload the bank's confirmation on this page.</p>
    </Modal>
  );
}

function LineDialog({ runId, line, onClose, onSaved }: { runId: number; line: RunLine; onClose: () => void; onSaved: () => Promise<void> }) {
  const [overtime, setOvertime] = useState(formatMoney(line.overtime));
  const [deductions, setDeductions] = useState(formatMoney(line.deductions));
  const [notes, setNotes] = useState(line.notes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const ot = parseMoney(overtime);
  const ded = parseMoney(deductions);
  const net = ot !== null && ded !== null ? line.basic + line.allowances + ot - ded : null;
  const save = async () => {
    if (ot === null || ded === null || ot < 0 || ded < 0) return setError("Enter amounts like 150.00");
    setSaving(true);
    try {
      await api(`/salary-runs/${runId}/lines/${line.id}`, { method: "PUT", json: { overtime: ot, deductions: ded, notes: notes.trim() || null } });
      await onSaved();
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${line.employeeNumber} · ${line.name}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} disabled={saving} data-testid="line-save">
            Save
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-muted">
        Basic {formatMoney(line.basic)} + allowances {formatMoney(line.allowances)}. Attendance: {line.hasAttendance ? `${line.daysWorked} days, ${hours(line.overtimeHours)} h overtime, ${hours(line.overtimeHolidayHours)} h Fri/holiday, ${line.absenceDays} absent` : "none for this month"}.
      </p>
      <FormGrid>
        <Field label="Overtime (QAR)" htmlFor="line-ot">
          <Input id="line-ot" inputMode="decimal" value={overtime} onChange={(e) => setOvertime(e.target.value)} data-testid="line-ot" />
        </Field>
        <Field label="Deductions (QAR)" htmlFor="line-ded" hint="Unpaid days, advances, fines.">
          <Input id="line-ded" inputMode="decimal" value={deductions} onChange={(e) => setDeductions(e.target.value)} data-testid="line-ded" />
        </Field>
        <Field label="Note" htmlFor="line-notes" wide>
          <Input id="line-notes" value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Advance of November" />
        </Field>
      </FormGrid>
      <p className="mt-3 font-semibold">Net: {net === null ? "—" : `QAR ${formatMoney(net)}`}</p>
      <div className="mt-2">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}
