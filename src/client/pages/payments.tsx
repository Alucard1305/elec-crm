import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, CircleCheck, CircleX, Pencil, Plus, Send, Undo2, Wallet, X } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { PAYMENT_METHODS, autoAllocate, docLabel } from "@shared/documents";
import { formatAppDate, formatAppDateTime, formatMoney, parseMoney, tidyMoney, todayInQatar } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { permissionFor, useSession } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { StatusPill, statusLabel } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { ErrorState, Spinner } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { DetailsSection, RecordLayout } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { PathBar } from "@/components/record/path-bar";
import { ErrorBox } from "@/components/record/entity-form";
import { ClientPicker } from "@/components/record/client-picker";
import { Modal } from "@/components/ui/modal";
import { AttachmentsCard } from "@/components/record/attachments";

/** Number, or "Draft #id" before approval ("#id" for imported payments without a number). */
const payLabel = (p: { id: number; number: string | null; status: string }) => p.number ?? (p.status === "approved" || p.status === "cancelled" ? `#${p.id}` : `Draft #${p.id}`);

const methodLabel = (m: string) => PAYMENT_METHODS.find((x) => x.value === m)?.label ?? m;

interface PaymentListRow {
  id: number;
  number: string | null;
  status: string;
  paymentDate: string;
  method: string;
  chequeNumber: string | null;
  chequeDate: string | null;
  chequeStatus: string | null;
  amount: number;
  currency: string;
  allocated: number;
  clientId: number;
  clientCode: string;
  clientName: string;
  divisionName: string;
  bankName: string;
}

const columns: ListColumn<PaymentListRow>[] = [
  {
    accessorKey: "number",
    header: "Number",
    cell: ({ row }) => (
      <Link to={`/payments/${row.original.id}`} className="font-medium text-info hover:underline">
        {payLabel(row.original)}
      </Link>
    ),
  },
  { accessorKey: "paymentDate", header: "Date", cell: ({ getValue }) => formatAppDate(getValue<string>()) },
  {
    accessorKey: "clientName",
    header: "Client",
    cell: ({ row }) => (
      <Link to={`/clients/${row.original.clientId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
        {row.original.clientName}
      </Link>
    ),
  },
  { id: "division", accessorKey: "divisionName", header: "Division" },
  {
    id: "method",
    accessorKey: "method",
    header: "Method",
    cell: ({ row }) => `${methodLabel(row.original.method)}${row.original.chequeNumber ? ` ${row.original.chequeNumber} · ${formatAppDate(row.original.chequeDate)}` : ""}`,
  },
  { id: "bank", accessorKey: "bankName", header: "Account" },
  { accessorKey: "amount", header: "Amount", numeric: true, cell: ({ row }) => `${row.original.currency === "QAR" ? "" : row.original.currency + " "}${formatMoney(row.original.amount)}`, exportValue: (r) => r.amount / 100 },
  {
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => (
      <span className="flex gap-1">
        <StatusPill status={row.original.status} />
        {row.original.method === "cheque" && row.original.chequeStatus && <StatusPill status={row.original.chequeStatus} />}
        {row.original.status === "approved" && row.original.allocated < row.original.amount && <StatusPill status="unallocated" />}
      </span>
    ),
  },
];

export function PaymentsListPage() {
  const { user, division } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const canEdit = permissionFor(user, division, "payments") === "edit";
  return (
    <DataTable<PaymentListRow>
      title="Payments received"
      icon={<Wallet />}
      endpoint="/payments"
      queryKey="payments"
      columns={columns}
      views={[
        { key: "all", label: "All payments", params: {} },
        { key: "cheques", label: "Pending cheques", params: { view: "cheques" } },
        { key: "unallocated", label: "Not fully allocated", params: { view: "unallocated" } },
        { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
        { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
      ]}
      extraParams={{ divisionId: division?.id, clientId: params.get("clientId") ?? undefined }}
      rowHref={(r) => `/payments/${r.id}`}
      actions={
        canEdit && (
          <Button variant="neutral" onClick={() => navigate("/payments/new")} data-testid="new-payment">
            <Plus /> Record payment
          </Button>
        )
      }
      mobileTitle={(r) => `${payLabel(r)} · ${r.clientName}`}
      mobileSubtitle={(r) => (
        <span className="flex flex-wrap items-center gap-2">
          {formatAppDate(r.paymentDate)} · {formatMoney(r.amount)} <StatusPill status={r.status} />
        </span>
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

interface OpenInvoice {
  id: number;
  number: string;
  revision: number;
  type: string;
  docDate: string;
  dueDate: string | null;
  currency: string;
  total: number;
  open: number;
  divisionId: number;
  projectCode: string | null;
  projectName: string | null;
}

interface BankRow {
  id: number;
  divisionId: number;
  divisionName: string;
  kind: string;
  bankName: string;
  accountName: string;
  currency: string;
  status: string;
  balance: number;
}

interface PaymentDetail {
  payment: Record<string, unknown> & {
    id: number;
    number: string | null;
    status: string;
    division_id: number;
    client_id: number;
    amount: number;
    currency: string;
    method: string;
    cheque_status: string | null;
    client_code: string;
    client_name: string;
  };
  allocations: { id: number; invoiceId: number; amount: number; number: string | null; revision: number; total: number; balance: number; docDate: string; currency: string }[];
  approvals: { id: number; action: string; comment: string | null; at: number; userName: string | null }[];
  activity: ActivityItem[];
  canEdit: boolean;
  canApprove: boolean;
}

export function PaymentEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const q = useQuery({ queryKey: ["payment", id], queryFn: () => api<PaymentDetail>(`/payments/${id}`), enabled: !!id });
  const presetClient = params.get("clientId");
  const presetInvoice = Number(params.get("invoiceId")) || null;
  const client = useQuery({
    queryKey: ["client-label", presetClient],
    queryFn: () => api<{ client: { code: string; name: string } }>(`/clients/${presetClient}`),
    enabled: !id && !!presetClient,
  });
  if (id && q.isLoading) return <Spinner />;
  if (id && (q.isError || !q.data)) return <ErrorState message="This payment could not be loaded." onRetry={() => q.refetch()} />;
  if (!id && presetClient && client.isLoading) return <Spinner />;
  return <PaymentEditor detail={q.data} presetClient={presetClient ? { id: presetClient, label: client.data ? `${client.data.client.code} · ${client.data.client.name}` : "" } : null} presetInvoice={presetInvoice} />;
}

function PaymentEditor({ detail, presetClient, presetInvoice }: { detail?: PaymentDetail; presetClient: { id: string; label: string } | null; presetInvoice: number | null }) {
  const { divisions, division } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const p = detail?.payment;
  const [clientId, setClientId] = useState<string>(p ? String(p.client_id) : (presetClient?.id ?? ""));
  const [divisionId, setDivisionId] = useState<string>(p ? String(p.division_id) : division && !division.isGroup ? String(division.id) : "");
  const [date, setDate] = useState<string>((p?.payment_date as string) ?? todayInQatar());
  const [method, setMethod] = useState<string>(p?.method ?? "transfer");
  const [bankId, setBankId] = useState<string>(p ? String(p.bank_account_id) : "");
  const [amount, setAmount] = useState<string>(p ? formatMoney(p.amount) : "");
  const [chequeNumber, setChequeNumber] = useState<string>((p?.cheque_number as string) ?? "");
  const [chequeDate, setChequeDate] = useState<string>((p?.cheque_date as string) ?? "");
  const [chequeBank, setChequeBank] = useState<string>((p?.cheque_bank as string) ?? "");
  const [reference, setReference] = useState<string>((p?.reference as string) ?? "");
  const [notes, setNotes] = useState<string>((p?.notes as string) ?? "");
  const [alloc, setAlloc] = useState<Record<number, string>>(() => Object.fromEntries((detail?.allocations ?? []).map((a) => [a.invoiceId, formatMoney(a.amount)])));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const invoices = useQuery({
    queryKey: ["open-invoices", clientId, p?.id],
    queryFn: () => api<OpenInvoice[]>(`/payments/open-invoices?clientId=${clientId}${p ? `&paymentId=${p.id}` : ""}`),
    enabled: !!clientId,
  });
  const banks = useQuery({ queryKey: ["banks", "all"], queryFn: () => api<{ rows: BankRow[] }>("/banks") });

  // Preset from an invoice page: its division and full balance.
  const [presetDone, setPresetDone] = useState(false);
  if (!presetDone && presetInvoice && invoices.data) {
    const inv = invoices.data.find((i) => i.id === presetInvoice);
    if (inv) {
      setDivisionId(String(inv.divisionId));
      setAlloc({ [inv.id]: formatMoney(inv.open) });
      if (!amount) setAmount(formatMoney(inv.open));
    }
    setPresetDone(true);
  }

  const divInvoices = (invoices.data ?? []).filter((i) => !divisionId || String(i.divisionId) === divisionId);
  const accounts = (banks.data?.rows ?? []).filter((b) => b.status === "active" && String(b.divisionId) === divisionId && (method === "cash" ? b.kind === "cash" : b.kind === "bank"));
  const amountMinor = parseMoney(amount || "0") ?? 0;
  const allocated = divInvoices.reduce((s, i) => s + (parseMoney(alloc[i.id] || "0") ?? 0), 0);

  const auto = () => {
    const r = autoAllocate(amountMinor, divInvoices.map((i) => ({ id: i.id, balance: i.open })));
    setAlloc(Object.fromEntries(r.allocations.map((a) => [a.invoiceId, formatMoney(a.amount)])));
  };

  const save = async () => {
    setError(null);
    const amt = parseMoney(amount);
    if (!clientId) return setError("Choose the client.");
    if (!divisionId) return setError("Choose the division.");
    if (amt === null || amt <= 0) return setError("Enter the amount received, e.g. 1,900.00.");
    if (!bankId) return setError(method === "cash" ? "Choose the cash account." : "Choose the bank account.");
    const allocations: { invoiceId: number; amount: number }[] = [];
    for (const inv of divInvoices) {
      const v = alloc[inv.id];
      if (!v?.trim()) continue;
      const a = parseMoney(v);
      if (a === null || a < 0) return setError(`Invoice ${inv.number}: enter an amount.`);
      if (a > 0) allocations.push({ invoiceId: inv.id, amount: a });
    }
    const json = {
      divisionId: Number(divisionId),
      clientId: Number(clientId),
      paymentDate: date,
      method,
      chequeNumber: method === "cheque" ? chequeNumber : null,
      chequeDate: method === "cheque" ? chequeDate || null : null,
      chequeBank: method === "cheque" ? chequeBank : null,
      amount: amt,
      bankAccountId: Number(bankId),
      reference: reference || null,
      notes: notes || null,
      allocations,
    };
    setSaving(true);
    try {
      if (p) {
        await api(`/payments/${p.id}`, { method: "PUT", json });
        await qc.invalidateQueries({ queryKey: ["payment", String(p.id)] });
        navigate(`/payments/${p.id}`);
      } else {
        const r = await api<{ id: number }>("/payments", { method: "POST", json });
        navigate(`/payments/${r.id}`);
      }
      await qc.invalidateQueries({ queryKey: ["payments"] });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Saving failed.");
    } finally {
      setSaving(false);
    }
  };

  if (p && !["draft", "rejected"].includes(p.status)) return <ErrorState message="Only draft payments can be changed." />;
  const bankAccounts = accounts;
  return (
    <div className="mx-auto max-w-5xl space-y-3 pb-20">
      <Card>
        <CardHeader icon={<Wallet />} title={p ? `Edit payment ${payLabel(p)}` : "Record payment received"} />
        <div className="px-4 pb-4">
          <FormGrid>
            <Field label="Client" htmlFor="pay-client" required>
              <ClientPicker
                id="pay-client"
                value={clientId}
                initialLabel={p ? `${p.client_code} · ${p.client_name}` : presetClient?.label}
                onChange={(v) => {
                  setClientId(v);
                  setAlloc({});
                }}
              />
            </Field>
            <Field label="Division" htmlFor="pay-division" required>
              <Select
                id="pay-division"
                value={divisionId}
                onChange={(e) => {
                  setDivisionId(e.target.value);
                  setBankId("");
                  setAlloc({});
                }}
                data-testid="pay-division"
              >
                <option value="">Choose…</option>
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date received" htmlFor="pay-date" required>
              <Input id="pay-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
            <Field label="Method" htmlFor="pay-method" required>
              <Select
                id="pay-method"
                value={method}
                onChange={(e) => {
                  setMethod(e.target.value);
                  setBankId("");
                }}
                data-testid="pay-method"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </Select>
            </Field>
            {method === "cheque" && (
              <>
                <Field label="Cheque number" htmlFor="pay-chq" required>
                  <Input id="pay-chq" value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} />
                </Field>
                <Field label="Cheque date" htmlFor="pay-chqdate" required hint="A future date = post-dated cheque. It reaches the bank balance when you mark it cleared.">
                  <Input id="pay-chqdate" type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} />
                </Field>
                <Field label="Drawn on bank" htmlFor="pay-chqbank">
                  <Input id="pay-chqbank" value={chequeBank} onChange={(e) => setChequeBank(e.target.value)} />
                </Field>
              </>
            )}
            <Field label={method === "cash" ? "Cash account" : "Paid into"} htmlFor="pay-bank" required>
              <Select id="pay-bank" value={bankId} onChange={(e) => setBankId(e.target.value)} disabled={!divisionId} data-testid="pay-bank">
                <option value="">{divisionId ? "Choose…" : "Choose the division first"}</option>
                {bankAccounts.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.bankName} · {b.accountName} ({b.currency})
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount received" htmlFor="pay-amount" required>
              <Input id="pay-amount" value={amount} onChange={(e) => setAmount(e.target.value)} onBlur={(e) => setAmount(tidyMoney(e.target.value))} inputMode="decimal" className="text-end" placeholder="0.00" data-testid="pay-amount" />
            </Field>
            <Field label="Reference" htmlFor="pay-ref" hint="Transfer reference, receipt number…">
              <Input id="pay-ref" value={reference} onChange={(e) => setReference(e.target.value)} />
            </Field>
            <Field label="Notes" htmlFor="pay-notes" wide>
              <Textarea id="pay-notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
            </Field>
          </FormGrid>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <CardHeader
          title="Pay these invoices"
          count={divInvoices.length}
          actions={
            <Button type="button" onClick={auto} disabled={!amountMinor || !divInvoices.length} data-testid="pay-auto">
              Oldest first
            </Button>
          }
        />
        {!clientId ? (
          <p className="px-4 pb-4 text-muted">Choose the client to see their open invoices.</p>
        ) : divInvoices.length === 0 ? (
          <p className="px-4 pb-4 text-muted">{invoices.isLoading ? "Loading…" : "No open invoices for this client in this division. The payment can still be recorded as an advance."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[38rem] text-sm">
              <thead className="bg-canvas text-xs text-ink-2">
                <tr>
                  <th className="px-3 py-1.5 text-start">Invoice</th>
                  <th className="px-3 py-1.5 text-start">Project</th>
                  <th className="px-3 py-1.5 text-start">Due</th>
                  <th className="px-3 py-1.5 text-end">Total</th>
                  <th className="px-3 py-1.5 text-end">Open</th>
                  <th className="w-40 px-3 py-1.5 text-end">Pay now</th>
                </tr>
              </thead>
              <tbody>
                {divInvoices.map((i) => (
                  <tr key={i.id} className="border-t border-line-soft">
                    <td className="px-3 py-1.5">
                      <Link to={`/invoices/${i.id}`} className="text-info hover:underline">
                        {docLabel(i)}
                      </Link>
                      <span className="block text-xs text-muted">{formatAppDate(i.docDate)}</span>
                    </td>
                    <td className="px-3 py-1.5">{i.projectCode ?? "—"}</td>
                    <td className="px-3 py-1.5">{formatAppDate(i.dueDate)}</td>
                    <td className="px-3 py-1.5 text-end tabular-nums">{formatMoney(i.total)}</td>
                    <td className="px-3 py-1.5 text-end tabular-nums">{formatMoney(i.open)}</td>
                    <td className="px-3 py-1.5">
                      <Input value={alloc[i.id] ?? ""} onChange={(e) => setAlloc((a) => ({ ...a, [i.id]: e.target.value }))} onBlur={(e) => setAlloc((a) => ({ ...a, [i.id]: tidyMoney(e.target.value) }))} inputMode="decimal" className="text-end" placeholder="0.00" aria-label={`Pay on invoice ${i.number}`} data-testid={`alloc-${i.id}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line font-medium">
                  <td colSpan={5} className="px-3 py-2 text-end">
                    Allocated {formatMoney(allocated)} of {formatMoney(amountMinor)}
                    {amountMinor - allocated > 0 && <span className="text-warning"> · {formatMoney(amountMinor - allocated)} not allocated (advance)</span>}
                    {allocated > amountMinor && <span className="text-danger"> · more than the payment</span>}
                  </td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>

      <div className="sticky bottom-0 z-20 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-[var(--radius-card)] sm:border">
        <div className="me-auto min-w-0 flex-1">
          <ErrorBox message={error} />
        </div>
        <Button onClick={() => navigate(-1)}>Cancel</Button>
        <Button variant="brand" onClick={save} disabled={saving} data-testid="pay-save">
          {saving ? "Saving…" : "Save draft"}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record page
// ---------------------------------------------------------------------------

export function PaymentRecordPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { action: string; title: string; required?: boolean }>(null);
  const [comment, setComment] = useState("");
  const q = useQuery({ queryKey: ["payment", id], queryFn: () => api<PaymentDetail>(`/payments/${id}`) });
  const allocTotal = useMemo(() => (q.data?.allocations ?? []).reduce((s, a) => s + a.amount, 0), [q.data]);
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="This payment could not be loaded." onRetry={() => q.refetch()} />;
  const { payment: p, allocations, approvals, activity, canEdit, canApprove } = q.data;
  const label = payLabel(p);
  const act = async (action: string, c?: string) => {
    setBusy(true);
    setError(null);
    try {
      await api(`/payments/${p.id}/action`, { method: "POST", json: { action, comment: c || null } });
      await qc.invalidateQueries({ queryKey: ["payment"] });
      await qc.invalidateQueries({ queryKey: ["payments"] });
      await qc.invalidateQueries({ queryKey: ["docs-invoice"] });
      await qc.invalidateQueries({ queryKey: ["doc", "invoice"] });
      await qc.invalidateQueries({ queryKey: ["notifications-count"] });
      setDialog(null);
      setComment("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const editable = ["draft", "rejected"].includes(p.status) && canEdit;
  const actions = [];
  if (editable) {
    actions.push(
      <Button key="e" onClick={() => navigate(`/payments/${p.id}/edit`)} data-testid="pay-edit">
        <Pencil /> Edit
      </Button>,
      <Button key="s" onClick={() => void act("submit")} disabled={busy} data-testid="pay-submit">
        <Send /> Submit for approval
      </Button>,
    );
    if (canApprove)
      actions.push(
        <Button key="a" variant="brand" onClick={() => void act("approve_now")} disabled={busy} data-testid="pay-approve-now">
          <Check /> Approve now
        </Button>,
      );
  }
  if (p.status === "submitted") {
    if (canApprove)
      actions.push(
        <Button key="ap" variant="brand" onClick={() => void act("approve")} disabled={busy} data-testid="pay-approve">
          <Check /> Approve
        </Button>,
        <Button key="rj" variant="danger" onClick={() => setDialog({ action: "reject", title: `Reject payment ${label}`, required: true })} disabled={busy}>
          <X /> Reject
        </Button>,
      );
    if (canEdit)
      actions.push(
        <Button key="rc" onClick={() => void act("recall")} disabled={busy}>
          <Undo2 /> Recall
        </Button>,
      );
  }
  if (p.status === "approved" && p.cheque_status === "pending" && (canEdit || canApprove)) {
    actions.push(
      <Button key="cl" variant="brand" onClick={() => void act("clear")} disabled={busy} data-testid="pay-clear">
        <CircleCheck /> Cheque cleared
      </Button>,
      <Button key="bo" variant="danger" onClick={() => setDialog({ action: "bounce", title: "Mark the cheque as bounced?" })} disabled={busy}>
        <CircleX /> Bounced
      </Button>,
    );
  }
  if (p.status !== "cancelled" && (p.status === "approved" ? canApprove : canEdit)) {
    actions.push(
      <Button key="ca" onClick={() => setDialog({ action: "cancel", title: `Cancel payment ${label}?` })} disabled={busy}>
        <Ban /> Cancel
      </Button>,
    );
  }
  const stages = [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
    ...(p.method === "cheque" ? [{ key: "cleared", label: "Cheque cleared" }] : []),
  ];
  const current = p.status === "approved" && p.method === "cheque" && p.cheque_status === "cleared" ? "cleared" : p.status;
  const offPath = p.status === "rejected" || p.status === "cancelled" ? { label: statusLabel(p.status) } : p.cheque_status === "bounced" ? { label: "Cheque bounced" } : undefined;
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Wallet />}
          objectLabel={`Payment received · ${p.division_name}`}
          title={<span data-testid="pay-title">{`Payment ${label}`}</span>}
          actions={<>{actions}</>}
          fields={[
            { label: "Client", value: <Link className="text-info hover:underline" to={`/clients/${p.client_id}`}>{`${p.client_code} · ${p.client_name}`}</Link> },
            { label: "Date", value: formatAppDate(p.payment_date as string) },
            { label: "Amount", value: <span className="font-semibold">{`${p.currency} ${formatMoney(p.amount)}`}</span> },
            { label: "Method", value: methodLabel(p.method) },
            { label: "Status", value: <StatusPill status={p.status} /> },
          ]}
        />
      }
      path={<PathBar stages={stages} current={current} offPath={offPath} />}
      main={
        <>
          <ErrorBox message={error} />
          {p.status === "rejected" && p.rejection_comment ? <p className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2">Rejected: {String(p.rejection_comment)}</p> : null}
          <DetailsSection
            fields={[
              { label: "Number", value: p.number ?? "Given at approval" },
              { label: "Division", value: p.division_name as string },
              { label: "Paid into", value: `${p.bank_name} · ${p.account_name}` },
              { label: "Method", value: methodLabel(p.method) },
              ...(p.method === "cheque"
                ? [
                    { label: "Cheque", value: `${p.cheque_number ?? ""} · ${formatAppDate(p.cheque_date as string)}${p.cheque_bank ? ` · ${p.cheque_bank}` : ""}` },
                    { label: "Cheque status", value: p.cheque_status ? <StatusPill status={p.cheque_status} /> : "—" },
                  ]
                : []),
              { label: "Reference", value: p.reference as string },
              { label: "Allocated to invoices", value: `${p.currency} ${formatMoney(allocTotal)}${allocTotal < p.amount ? ` · ${formatMoney(p.amount - allocTotal)} not allocated` : ""}` },
              { label: "Notes", value: p.notes as string, wide: true },
              { label: "Approved", value: p.approved_at ? `${formatAppDateTime(Number(p.approved_at))} by ${p.approved_by_name ?? "—"}` : null },
            ]}
          />
          <Card>
            <CardHeader icon={<Check />} title="Approval history" count={approvals.length} />
            <ul className="divide-y divide-line-soft px-4 pb-2">
              {approvals.map((a) => (
                <li key={a.id} className="py-2 text-sm">
                  <span className="font-medium">{statusLabel(a.action)}</span> by {a.userName ?? "—"} · <span className="text-muted">{formatAppDateTime(a.at)}</span>
                  {a.comment && <span className="block text-muted">“{a.comment}”</span>}
                </li>
              ))}
              {approvals.length === 0 && <li className="py-2 text-muted">Not submitted yet.</li>}
            </ul>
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
                  <Button variant="danger" disabled={busy || (dialog.required && !comment.trim())} onClick={() => void act(dialog.action, comment)} data-testid="action-confirm">
                    Confirm
                  </Button>
                </>
              }
            >
              <Field label={dialog.required ? "Reason" : "Comment (optional)"} htmlFor="pay-comment" required={dialog.required}>
                <Textarea id="pay-comment" value={comment} onChange={(e) => setComment(e.target.value)} />
              </Field>
              {dialog.action !== "reject" && <p className="mt-2 text-sm text-muted">The invoices this payment paid become open again.</p>}
            </Modal>
          )}
        </>
      }
      side={
        <>
        <AttachmentsCard entityType="payment" entityId={p.id} title="Cheque photo and files" />
        <RelatedList
          icon={<Wallet />}
          title="Invoices paid"
          items={allocations}
          showAll
          getKey={(a) => a.id}
          renderItem={(a) => (
            <Link to={`/invoices/${a.invoiceId}`} className="flex items-center justify-between gap-2 hover:underline">
              <span>
                <span className="text-info">{docLabel({ number: a.number, revision: a.revision, id: a.invoiceId })}</span>
                <span className="block text-xs text-muted">
                  {formatAppDate(a.docDate)} · balance {formatMoney(a.balance)}
                </span>
              </span>
              <span className="font-medium tabular-nums">{formatMoney(a.amount)}</span>
            </Link>
          )}
          emptyText="Not allocated to invoices (advance payment)."
        />
        </>
      }
    />
  );
}

/** Payments on a client or project record page. */
export function PaymentsRelated({ clientId, projectId }: { clientId?: number; projectId?: number }) {
  const { user, division } = useSession();
  const navigate = useNavigate();
  const canEdit = permissionFor(user, division, "payments") === "edit";
  const params = new URLSearchParams({ pageSize: "10", ...(division ? { divisionId: String(division.id) } : {}), ...(clientId ? { clientId: String(clientId) } : {}), ...(projectId ? { projectId: String(projectId) } : {}) });
  const q = useQuery({ queryKey: ["payments", "related", params.toString()], queryFn: () => api<{ rows: PaymentListRow[]; total: number }>(`/payments?${params}`) });
  const rows = q.data?.rows ?? [];
  return (
    <RelatedList
      icon={<Wallet />}
      title="Payments"
      items={rows}
      total={q.data?.total}
      getKey={(r) => r.id}
      viewAllHref={clientId ? `/payments?clientId=${clientId}` : "/payments"}
      emptyText={q.isLoading ? "Loading…" : "No payments yet."}
      actions={
        canEdit && clientId ? (
          <Button size="sm" onClick={() => navigate(`/payments/new?clientId=${clientId}`)} aria-label="Record payment">
            <Plus />
          </Button>
        ) : undefined
      }
      renderItem={(r) => (
        <Link to={`/payments/${r.id}`} className="block hover:underline">
          <span className="flex items-center justify-between gap-2">
            <span className="font-medium text-info">{payLabel(r)}</span>
            <span className="flex gap-1">
              <StatusPill status={r.status} />
              {r.method === "cheque" && r.chequeStatus === "pending" && <StatusPill status="pending" />}
            </span>
          </span>
          <span className="flex justify-between gap-2 text-xs text-muted">
            <span className="truncate">
              {formatAppDate(r.paymentDate)} · {methodLabel(r.method)}
            </span>
            <span className="num font-medium text-ink">{formatMoney(r.amount)}</span>
          </span>
        </Link>
      )}
    />
  );
}
