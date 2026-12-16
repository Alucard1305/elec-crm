import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, Coins, Lock, LockOpen, Plus, Send, Undo2, X } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { PAYMENT_METHODS } from "@shared/documents";
import { EXPENSE_FIELDS, EXPENSE_MONTHS, EXPENSE_PAYMENT } from "@shared/purchasing";
import { formatAppDate, formatAppDateTime, formatMoney, todayInQatar } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { permissionFor, useSession } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { StatusPill, statusLabel } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { ErrorState, Spinner } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { DetailsSection, RecordLayout } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { PathBar } from "@/components/record/path-bar";
import { EntityFields, ErrorBox, fromFormValues, toFormValues, type RefOption } from "@/components/record/entity-form";
import { ProjectPicker } from "@/components/record/client-picker";
import { AttachmentsCard } from "@/components/record/attachments";

interface ExpenseListRow {
  id: number;
  number: string | null;
  ceNumber: string | null;
  status: string;
  expenseDate: string;
  category: string;
  description: string;
  requestedBy: string | null;
  expenseType: string | null;
  location: string | null;
  amount: number;
  currency: string;
  method: string;
  chequeStatus: string | null;
  paymentStatus: string;
  isLocked: number;
  projectId: number;
  projectCode: string;
  projectName: string;
  supplierName: string | null;
  divisionName: string;
  bankName: string | null;
}

const expLabel = (r: { number: string | null; id: number }) => r.number ?? `Draft #${r.id}`;
const EXPENSE_TYPES = ["Running", "Asset", "Fixed"];
/** Shown on the expense form only; the division always comes from the project (DECISIONS #28). */
const DIVISION_FIELD = { key: "division", col: "", label: "Division", kind: "text" } as const;
/** Dad #1217: the CE number beside the Date, read-only: it is given by "Assign CE" on the list (Dad #1036). */
const CE_FIELD = { key: "ceNumber", col: "", label: "CE number", kind: "text" } as const;
const methodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;

const columns: ListColumn<ExpenseListRow>[] = [
  {
    // Dad #1002: the list shows the CE group number; the expense's own number stays on its page.
    accessorKey: "ceNumber",
    header: "CE number",
    cell: ({ row }) => (
      <Link to={`/expenses/${row.original.id}`} className="font-medium whitespace-nowrap text-info hover:underline">
        {row.original.ceNumber ?? "—"}
      </Link>
    ),
    exportValue: (r) => r.ceNumber ?? "",
  },
  { accessorKey: "expenseDate", header: "Date", cell: ({ getValue }) => formatAppDate(getValue<string>()) },
  { id: "project", accessorKey: "projectCode", header: "Project name", cell: ({ row }) => `${row.original.projectCode} - ${row.original.projectName}`, exportValue: (r) => `${r.projectCode} - ${r.projectName}` },
  { accessorKey: "category", header: "Category" },
  { accessorKey: "description", header: "Description" },
  { accessorKey: "requestedBy", header: "Requested by", cell: ({ getValue }) => getValue<string>() ?? "—" },
  { accessorKey: "expenseType", header: "Type", cell: ({ getValue }) => getValue<string>() ?? "—" },
  { accessorKey: "location", header: "Location", cell: ({ getValue }) => getValue<string>() ?? "—" },
  { accessorKey: "supplierName", header: "Supplier", cell: ({ getValue }) => getValue<string>() ?? "—" },
  { accessorKey: "method", header: "Paid by", cell: ({ row }) => `${methodLabel(row.original.method)}${row.original.bankName ? ` · ${row.original.bankName}` : ""}` },
  { accessorKey: "amount", header: "Amount", numeric: true, cell: ({ row }) => `${row.original.currency === "QAR" ? "" : row.original.currency + " "}${formatMoney(row.original.amount)}`, exportValue: (r) => r.amount / 100 },
  // Dad #1140: Pending / Paid, and whether the expense is locked.
  {
    accessorKey: "paymentStatus",
    header: "Payment",
    cell: ({ row }) => (
      <span className="flex gap-1">
        <StatusPill status={row.original.paymentStatus} />
        {row.original.isLocked ? <StatusPill status="locked" /> : null}
      </span>
    ),
    exportValue: (r) => `${r.paymentStatus}${r.isLocked ? " (locked)" : ""}`,
  },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => (
      <span className="flex gap-1">
        <StatusPill status={row.original.status} />
        {row.original.chequeStatus === "pending" && <StatusPill status="pending" />}
      </span>
    ),
  },
];

export function ExpensesListPage() {
  const { user, division } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const canEdit = permissionFor(user, division, "expenses") === "edit";
  return (
    <DataTable<ExpenseListRow>
      title="Cash Expenses"
      icon={<Coins />}
      endpoint="/expenses"
      queryKey="expenses"
      columns={columns}
      views={[
        { key: "all", label: "All cash expenses", params: {} },
        { key: "cheques", label: "Cheques not cleared", params: { view: "cheques" } },
        { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
        { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
      ]}
      extraParams={{ divisionId: division?.id, projectId: params.get("projectId") ?? undefined, supplierId: params.get("supplierId") ?? undefined }}
      rowHref={(r) => `/expenses/${r.id}`}
      bulkActions={canEdit ? (rows, clear) => <AssignCe rows={rows} done={clear} /> : undefined}
      actions={
        canEdit && (
          <Button variant="neutral" onClick={() => navigate("/expenses/new")} data-testid="new-expense">
            <Plus /> New cash expense
          </Button>
        )
      }
      mobileTitle={(r) => `${r.ceNumber ? `CE ${r.ceNumber}` : expLabel(r)} · ${r.projectCode}`}
      mobileSubtitle={(r) => (
        <span className="flex flex-wrap items-center gap-2">
          {formatAppDate(r.expenseDate)} · {r.currency} {formatMoney(r.amount)} <StatusPill status={r.status} />
        </span>
      )}
    />
  );
}

/** Dad #1036: the ticked expenses get the next CE number together (one transfer to the cash office). */
/** Dad #1255, #1266: the ticked expenses get a typed CE number (one group), then go to approval together. */
function AssignCe({ rows, done }: { rows: ExpenseListRow[]; done: () => void }) {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const open = rows.filter((r) => r.status !== "cancelled" && !r.isLocked);
  const drafts = rows.filter((r) => r.status === "draft" || r.status === "rejected");
  const run = async (work: () => Promise<string | null>) => {
    setSaving(true);
    try {
      const msg = await work(); // null: the user cancelled, keep the ticks
      if (msg) {
        alert(msg);
        done();
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : "Not saved");
    } finally {
      await qc.invalidateQueries({ queryKey: ["expenses"] });
      setSaving(false);
    }
  };
  const assign = () =>
    void run(async () => {
      const next = await api<{ ceNumber: string }>("/expenses/ce/next");
      const ce = prompt(`CE number for the ${open.length} ticked expenses (next free: ${next.ceNumber}):`)?.trim();
      if (!ce) return null;
      const r = await api<{ ceNumber: string; count: number }>("/expenses/ce", { method: "POST", json: { ids: open.map((x) => x.id), ceNumber: ce } });
      return `CE ${r.ceNumber} given to ${r.count} expenses.`;
    });
  const submit = () =>
    void run(async () => {
      if (!confirm(`Send the ${drafts.length} ticked draft expenses for approval? They cannot be changed after that.`)) return null;
      const failed: string[] = [];
      for (const r of drafts) {
        await api(`/expenses/${r.id}/action`, { method: "POST", json: { action: "submit" } }).catch((err: unknown) => failed.push(`${expLabel(r)}: ${err instanceof Error ? err.message : "not sent"}`));
      }
      return failed.length ? `Sent ${drafts.length - failed.length}; not sent:\n${failed.join("\n")}` : `${drafts.length} expenses sent for approval.`;
    });
  return (
    <>
      <Button variant="neutral" disabled={saving || open.length === 0} onClick={assign} data-testid="assign-ce">
        {saving ? "Saving…" : `CE number (${open.length})`}
      </Button>
      <Button variant="brand" disabled={saving || drafts.length === 0} onClick={submit} data-testid="submit-group">
        <Send /> {`Submit for approval (${drafts.length})`}
      </Button>
    </>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

interface BankRow {
  id: number;
  divisionId: number;
  kind: string;
  bankName: string;
  shortName: string | null;
  accountName: string;
  currency: string;
  status: string;
}

interface ExpenseDetail {
  expense: Record<string, unknown> & { id: number; number: string | null; status: string; division_id: number; amount: number; currency: string; method: string; cheque_status: string | null };
  approvals: { id: number; action: string; comment: string | null; at: number; userName: string | null }[];
  activity: ActivityItem[];
  canEdit: boolean;
  canApprove: boolean;
}

export function ExpenseEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const qs = params.toString();
  const detail = useQuery({ queryKey: ["expense", id], queryFn: () => api<ExpenseDetail>(`/expenses/${id}`), enabled: !!id });
  const prefill = useQuery({ queryKey: ["expense-prefill", qs], queryFn: () => api<Record<string, unknown>>(`/expenses/prefill?${qs}`), enabled: !id, staleTime: Infinity, gcTime: 0 });
  const q = id ? detail : prefill;
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This expense could not be loaded."} onRetry={() => q.refetch()} />;
  if (!id) return <ExpenseEditor initial={prefill.data!} />;
  const e = detail.data!.expense;
  if (!["draft", "rejected"].includes(e.status)) return <ErrorState message="Only draft expenses can be changed. Cancel an approved expense and record it again." />;
  return (
    <ExpenseEditor id={e.id} initial={editorInitial(e)} />
  );
}

/** inline: the record page's Details card, always editable; Save shows once something changed (Dad #1010). */
const editorInitial = (e: ExpenseDetail["expense"]) => ({ ...e, projectLabel: `${String(e.project_code)} - ${String(e.project_name)}`, supplierPoId: e.supplier_po_id, supplierPoLabel: e.supplier_po_number });

function ExpenseEditor({ id, initial, inline }: { id?: number; initial: Record<string, unknown>; inline?: boolean }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [values, setValues] = useState(() => {
    const v = toFormValues(EXPENSE_FIELDS, initial);
    // Dad #1140: a new expense starts in this month.
    if (!id && !v.expenseMonth) v.expenseMonth = EXPENSE_MONTHS[Number(todayInQatar().slice(5, 7)) - 1]!;
    return v;
  });
  const [divisionId, setDivisionId] = useState<number | null>(((initial.division_id ?? initial.divisionId) as number | undefined) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const banks = useQuery({ queryKey: ["banks", "all"], queryFn: () => api<{ rows: BankRow[] }>("/banks") });
  const suppliers = useQuery({ queryKey: ["supplier-options"], queryFn: () => api<RefOption[]>("/suppliers/options") });
  // Urban Capital (#490): a cost can name a unit of the property.
  const isUc = useSession().divisions.find((d) => d.id === divisionId)?.slug === "urban-capital";
  const units = useQuery({
    queryKey: ["rental-units", values.projectId],
    queryFn: () => api<{ id: number; code: string }[]>(`/rentals/units?projectId=${String(values.projectId)}`),
    enabled: isUc && !!values.projectId,
  });
  const supplierPoId = (initial.supplierPoId as number | null | undefined) ?? null;
  const method = String(values.method);
  const accounts = (banks.data?.rows ?? []).filter((b) => b.status === "active" && (!divisionId || b.divisionId === divisionId) && (method === "cash" ? b.kind === "cash" : b.kind !== "cash"));

  const change = (key: string, v: string | boolean) => {
    setDirty(true);
    setValues((old) => {
      const next = { ...old, [key]: v };
      if (key === "bankAccountId") {
        const acc = banks.data?.rows.find((b) => String(b.id) === v);
        if (acc) next.currency = acc.currency;
      }
      if (key === "method") next.bankAccountId = "";
      return next;
    });
  };

  const save = async () => {
    setError(null);
    let json: Record<string, unknown>;
    try {
      json = fromFormValues(EXPENSE_FIELDS, values);
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const missing = EXPENSE_FIELDS.find((f) => f.required && (json[f.key] === null || json[f.key] === undefined));
    if (missing) return setError(`Choose or enter the ${missing.label.toLowerCase()}.`);
    json.supplierPoId = supplierPoId;
    setSaving(true);
    try {
      if (id) {
        await api(`/expenses/${id}`, { method: "PUT", json });
        await qc.invalidateQueries({ queryKey: ["expense"] });
        if (inline) setDirty(false);
        else navigate(`/expenses/${id}`);
      } else {
        const r = await api<{ id: number }>("/expenses", { method: "POST", json });
        navigate(`/expenses/${r.id}`);
      }
      await qc.invalidateQueries({ queryKey: ["expenses"] });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Saving failed. Try again.");
    } finally {
      setSaving(false);
    }
  };

  const divisionName = useSession().divisions.find((d) => d.id === divisionId)?.name ?? "";
  const fields = EXPENSE_FIELDS.filter((f) => (method === "cheque" || (f.key !== "chequeNumber" && f.key !== "chequeDate")) && (isUc || f.key !== "ucUnitId"))
    // Dad #1140: the amount says its currency (QAR); Division shows beside Category, taken from the project (never typed).
    .map((f) => (f.key === "amount" ? { ...f, label: `Amount (${String(values.currency || "QAR")})` } : f))
    .flatMap((f) => (f.key === "category" ? [f, DIVISION_FIELD] : f.key === "expenseDate" ? [f, CE_FIELD] : [f]));
  return (
    <div className={inline ? "space-y-3" : "mx-auto max-w-6xl space-y-3 pb-20"}>
      <Card>
        <CardHeader icon={<Coins />} title={inline ? "Details" : id ? `Edit cash expense ${expLabel({ number: (initial.number as string | null) ?? null, id })}` : "New cash expense"} />
        {supplierPoId && <p className="px-4 pb-2 text-sm text-muted">Pays supplier PO {String(initial.supplierPoLabel ?? supplierPoId)}. It counts once in the project cost (the PO is already a cost).</p>}
        <div className="px-4 pb-4">
          <EntityFields
            fields={fields}
            values={values}
            onChange={change}
            idPrefix="exp"
            // Short fields three per row, so the whole expense fits on one screen (Dad #992, #1006).
            // Dad #1217: Date and CE number share one column (half width each).
            gridClassName="lg:grid-cols-6 lg:[&>*]:col-span-2 lg:[&>:has(#exp-expenseDate)]:col-span-1 lg:[&>:has(#exp-ceNumber)]:col-span-1 lg:[&>[data-wide]]:col-span-6"
            refOptions={{
              supplierId: suppliers.data ?? [],
              ucUnitId: (units.data ?? []).map((u) => ({ value: u.id, label: u.code })),
              bankAccountId: accounts.map((b) => ({ value: b.id, label: `${b.shortName ? `${b.shortName} · ` : ""}${b.bankName} · ${b.accountName} (${b.currency})` })),
            }}
            hints={{
              ...(divisionId ? {} : { bankAccountId: "Choose the project first: the account must be of the project's division." }),
              // Dad #873: what counts as ordinary or extraordinary maintenance.
              ...(isUc ? { category: "Maintenance: ordinary = small repairs (a light, a handle, the fridge); extraordinary = replacing a bed, a TV…" } : {}),
            }}
            custom={{
              division: () => <Input id="exp-division" value={divisionName} placeholder="From the project" disabled readOnly />,
              ceNumber: () => <Input id="exp-ceNumber" value={String(initial.ce_number ?? "")} placeholder="Not grouped yet" disabled readOnly data-testid="exp-ceNumber" />,
              // Dad #1140: Receipts as Yes / No.
              receiptToAuditors: (value) => (
                <div className="flex h-8 items-center gap-4" role="radiogroup" aria-label="Receipts (given to auditors)">
                  {[true, false].map((yes) => (
                    <label key={String(yes)} className="flex items-center gap-1.5">
                      <input type="radio" name="exp-receipts" checked={(value === "true") === yes} onChange={() => change("receiptToAuditors", yes)} className="size-4" data-testid={`exp-receipts-${yes ? "yes" : "no"}`} />
                      {yes ? "Yes" : "No"}
                    </label>
                  ))}
                </div>
              ),
              // Dad #1008: Running / Asset / Fixed; an older free-text type stays in the list.
              expenseType: (value, set) => (
                <Select id="exp-expenseType" value={value} onChange={(ev) => set(ev.target.value)}>
                  <option value="">—</option>
                  {EXPENSE_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                  {value && !EXPENSE_TYPES.includes(value) && <option value={value}>{value}</option>}
                </Select>
              ),
              projectId: (value, set) => (
                <ProjectPicker
                  id="exp-projectId"
                  value={value}
                  initialLabel={initial.projectLabel as string | undefined}
                  onChange={(v, row) => {
                    set(v);
                    change("ucUnitId", "");
                    setDivisionId(row?.divisionId ?? null);
                  }}
                />
              ),
            }}
          />
        </div>
      </Card>
      {(!inline || dirty) && (
      <div className="sticky bottom-0 z-20 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-[var(--radius-card)] sm:border">
        <div className="me-auto min-w-0 flex-1">
          <ErrorBox message={error} />
        </div>
        <Button
          onClick={() => {
            if (!inline) return navigate(-1);
            setValues(toFormValues(EXPENSE_FIELDS, initial));
            setDirty(false);
            setError(null);
          }}
        >
          Cancel
        </Button>
        <Button variant="brand" onClick={() => void save()} disabled={saving} data-testid="expense-save">
          {saving ? "Saving…" : "Save draft"}
        </Button>
      </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record page
// ---------------------------------------------------------------------------

export function ExpenseRecordPage() {
  const { id } = useParams();
  const { user } = useSession();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { action: string; title: string; required?: boolean }>(null);
  const [comment, setComment] = useState("");
  const q = useQuery({ queryKey: ["expense", id], queryFn: () => api<ExpenseDetail>(`/expenses/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This expense could not be loaded."} onRetry={() => q.refetch()} />;
  const { expense: e, approvals, activity, canEdit, canApprove } = q.data;
  const label = expLabel(e);
  // Dad #1140: Payment and Lock have their own calls, so they work on approved expenses too.
  const put = async (path: string, json: object) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/expenses/${e.id}/${path}`, { method: "PUT", json });
      await qc.invalidateQueries({ queryKey: ["expense"] });
      await qc.invalidateQueries({ queryKey: ["expenses"] });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const locked = Boolean(e.is_locked);
  const act = async (action: string, c?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/expenses/${e.id}/action`, { method: "POST", json: { action, comment: c || null } });
      await qc.invalidateQueries({ queryKey: ["expense"] });
      await qc.invalidateQueries({ queryKey: ["expenses"] });
      await qc.invalidateQueries({ queryKey: ["approvals"] });
      await qc.invalidateQueries({ queryKey: ["notifications-count"] });
      setDialog(null);
      setComment("");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const actions: ReactNode[] = [];
  const btn = (key: string, node: ReactNode, onClick: () => void, variant: "brand" | "neutral" | "danger" = "neutral") =>
    actions.push(
      <Button key={key} variant={variant} onClick={onClick} disabled={busy} data-testid={`expense-${key}`}>
        {node}
      </Button>,
    );
  const editable = ["draft", "rejected"].includes(e.status) && canEdit && !locked;
  if (locked) {
    if (user.isSuperAdmin) btn("unlock", <><LockOpen /> Unlock</>, () => void put("lock", { locked: false }));
  } else {
  if (editable) {
    btn("submit", <><Send /> Submit for approval</>, () => void act("submit"), canApprove ? "neutral" : "brand");
    if (canApprove) btn("approve-now", <><Check /> Approve now</>, () => void act("approve_now"), "brand");
  }
  if (e.status === "submitted") {
    if (canApprove) {
      btn("approve", <><Check /> Approve</>, () => void act("approve"), "brand");
      btn("reject", <><X /> Reject</>, () => setDialog({ action: "reject", title: `Reject ${label}`, required: true }), "danger");
    }
    if (canEdit) btn("recall", <><Undo2 /> Recall</>, () => void act("recall"));
  }
  if (e.status === "approved" && e.cheque_status === "pending" && (canEdit || canApprove)) btn("clear", <><Check /> Cheque cleared</>, () => void act("clear"), "brand");
  if (e.status !== "cancelled" && (e.status === "approved" ? canApprove : canEdit)) btn("cancel", <><Ban /> Cancel</>, () => setDialog({ action: "cancel", title: `Cancel ${label}?` }));
  // Dad #1270: the CE number is typed on the expense itself too, through the same rules as "CE number" on the list.
  if (e.status !== "cancelled" && canEdit) {
    btn("ce", <>CE number</>, () => {
      const ce = prompt("CE number (group of expenses):", String(e.ce_number ?? ""))?.trim();
      if (!ce) return;
      setBusy(true);
      setError(null);
      api("/expenses/ce", { method: "POST", json: { ids: [e.id], ceNumber: ce } })
        .then(() => Promise.all([qc.invalidateQueries({ queryKey: ["expense"] }), qc.invalidateQueries({ queryKey: ["expenses"] })]))
        .catch((err: Error) => setError(err.message))
        .finally(() => setBusy(false));
    });
  }
  if (e.status === "approved" && e.payment_status === "paid" && canEdit) btn("lock", <><Lock /> Lock</>, () => void put("lock", { locked: true }));
  }

  const offPath = ["rejected", "cancelled"].includes(e.status) ? { label: statusLabel(e.status) } : undefined;
  const money = `${e.currency} ${formatMoney(e.amount)}`;
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Coins />}
          objectLabel={`Cash Expense · ${String(e.division_name)}`}
          title={<span data-testid="expense-title">{`Cash Expense ${label}`}</span>}
          actions={<>{actions}</>}
          fields={[
            { label: "Project", value: <Link to={`/projects/${String(e.project_id)}`} className="text-info hover:underline">{`${String(e.project_code)} - ${String(e.project_name)}`}</Link> },
            ...(e.uc_unit_code ? [{ label: "Unit", value: String(e.uc_unit_code) }] : []),
            { label: "Date", value: formatAppDate(String(e.expense_date)) },
            { label: "Amount", value: <span className="font-semibold">{money}</span> },
            { label: "Payment", value: <span className="flex gap-1"><StatusPill status={String(e.payment_status)} />{locked && <StatusPill status="locked" />}</span> },
            ...(e.ce_number ? [{ label: "CE number", value: String(e.ce_number) }] : []),
            { label: "Status", value: <StatusPill status={e.status} /> },
          ]}
        />
      }
      path={
        <PathBar
          stages={[
            { key: "draft", label: "Draft" },
            { key: "submitted", label: "Submitted" },
            { key: "approved", label: "Approved" },
          ]}
          current={e.status}
          offPath={offPath}
        />
      }
      main={
        <>
          {error && <ErrorBox message={error} />}
          {e.status === "rejected" && e.rejection_comment ? (
            <p role="status" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2">
              <strong>Rejected:</strong> {String(e.rejection_comment)}. Edit the draft and submit it again.
            </p>
          ) : null}
          {editable ? (
            <ExpenseEditor key={String(e.updated_at ?? e.id)} id={e.id} initial={editorInitial(e)} inline />
          ) : (
          <DetailsSection
            fields={[
              { label: "CE number", value: (e.ce_number as string | null) ?? "Not grouped yet" },
              { label: "Number", value: e.number ?? "Given at approval" },
              { label: "Category", value: String(e.category) },
              { label: "Month", value: e.expense_month ? String(e.expense_month) : null },
              { label: "Activity", value: e.activity ? String(e.activity) : null },
              { label: "Division", value: String(e.division_name) },
              {
                label: "Payment",
                // Dad #1140: Pending / Paid can still change after approval, until the expense is locked.
                value:
                  canEdit && !locked && e.status !== "cancelled" ? (
                    <Select value={String(e.payment_status)} onChange={(ev) => void put("payment", { paymentStatus: ev.target.value })} disabled={busy} className="w-32" aria-label="Payment" data-testid="expense-payment">
                      {EXPENSE_PAYMENT.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </Select>
                  ) : (
                    <StatusPill status={String(e.payment_status)} />
                  ),
              },
              { label: "Locked", value: locked ? "Yes: no more changes" : "No" },
              { label: "Description / Vehicle plate #", value: String(e.description), wide: true },
              { label: "Description 2", value: e.description_2 ? String(e.description_2) : null, wide: true },
              { label: "Requested by", value: e.requested_by ? String(e.requested_by) : null },
              { label: "Type of expense", value: e.expense_type ? String(e.expense_type) : null },
              { label: "Location", value: e.location ? String(e.location) : null },
              { label: "Receipts (given to auditors)", value: e.receipt_to_auditors ? "Yes" : "No" },
              { label: "Supplier", value: e.supplier_id ? <Link to={`/suppliers/${String(e.supplier_id)}`} className="text-info hover:underline">{String(e.supplier_name)}</Link> : null },
              { label: "Supplier PO", value: e.supplier_po_id ? <Link to={`/supplier-pos/${String(e.supplier_po_id)}`} className="text-info hover:underline">{String(e.supplier_po_number ?? `Draft #${String(e.supplier_po_id)}`)}</Link> : null },
              { label: "Paid by", value: e.short_name ? `${methodLabel(e.method)} · ${String(e.short_name)}` : `${methodLabel(e.method)} · ${String(e.bank_name ?? "")} ${String(e.account_name ?? "")}`.trim() },
              ...(e.method === "cheque"
                ? [
                    { label: "Cheque", value: `${String(e.cheque_number)} of ${formatAppDate(String(e.cheque_date))}` },
                    { label: "Cheque status", value: e.cheque_status ? <StatusPill status={e.cheque_status} /> : "Issued at approval" },
                  ]
                : []),
              ...(e.currency !== "QAR" ? [{ label: "Exchange rate", value: `1 ${e.currency} = ${(Number(e.exchange_rate_micros) / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 6 })} QAR` }] : []),
              { label: "Approved", value: e.approved_at ? `${formatAppDateTime(Number(e.approved_at))} by ${String(e.approved_by_name ?? "—")}` : null },
            ]}
          />
          )}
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
              onOpenChange={(v) => !v && setDialog(null)}
              title={dialog.title}
              footer={
                <>
                  <Button onClick={() => setDialog(null)}>Back</Button>
                  <Button variant="danger" disabled={busy || (dialog.required && !comment.trim())} onClick={() => void act(dialog.action, comment)} data-testid="expense-confirm">
                    {dialog.action === "reject" ? "Reject" : "Cancel expense"}
                  </Button>
                </>
              }
            >
              <Field label={dialog.required ? "Reason" : "Comment"} htmlFor="exp-comment" required={dialog.required}>
                <Textarea id="exp-comment" rows={3} value={comment} onChange={(ev) => setComment(ev.target.value)} />
              </Field>
              {dialog.action === "cancel" && e.status === "approved" && <p className="mt-2 text-sm text-muted">The money goes back to the account (the bank entry is crossed out).</p>}
            </Modal>
          )}
        </>
      }
      side={<AttachmentsCard entityType="expense" entityId={e.id} title="Receipt and files" />}
    />
  );
}

/** Expenses of a project or supplier (related list). */
export function ExpensesRelated({ projectId, supplierId }: { projectId?: number; supplierId?: number }) {
  const navigate = useNavigate();
  const { division } = useSession();
  const params = new URLSearchParams({ pageSize: "10", ...(division ? { divisionId: String(division.id) } : {}), ...(projectId ? { projectId: String(projectId) } : {}), ...(supplierId ? { supplierId: String(supplierId) } : {}) });
  const q = useQuery({ queryKey: ["expenses", "related", params.toString()], queryFn: () => api<{ rows: ExpenseListRow[]; total: number; sums: { total: number } }>(`/expenses?${params}`) });
  const rows = q.data?.rows ?? [];
  return (
    <RelatedList
      icon={<Coins />}
      title="Expenses"
      items={rows}
      total={q.data?.total}
      getKey={(r) => r.id}
      viewAllHref={`/expenses?${projectId ? `projectId=${projectId}` : `supplierId=${supplierId}`}`}
      emptyText={q.isLoading ? "Loading…" : "No expenses yet."}
      actions={
        projectId ? (
          <Button size="sm" onClick={() => navigate(`/expenses/new?projectId=${projectId}`)} aria-label="New expense">
            <Plus />
          </Button>
        ) : undefined
      }
      renderItem={(r) => (
        <Link to={`/expenses/${r.id}`} className="block hover:underline">
          <span className="flex items-center justify-between gap-2">
            <span className="font-medium text-info">{expLabel(r)}</span>
            <StatusPill status={r.status} />
          </span>
          <span className="flex justify-between gap-2 text-xs text-muted">
            <span className="truncate">
              {formatAppDate(r.expenseDate)} · {r.category}
            </span>
            <span className="tabular-nums">
              {r.currency} {formatMoney(r.amount)}
            </span>
          </span>
        </Link>
      )}
      footer={q.data && q.data.total > 0 ? <p className="border-t border-line-soft px-4 py-2 text-end text-xs text-muted">Total QAR {formatMoney(q.data.sums.total)}</p> : undefined}
    />
  );
}
