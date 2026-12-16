import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, CalendarClock, CalendarDays, Check, FileText, Pencil, Plus, RefreshCw, SkipForward, Undo2, Wrench } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { AMC_BILLING, AMC_FIELDS, AMC_FREQUENCIES } from "@shared/purchasing";
import { formatAppDate, formatMoney, formatQty, todayInQatar } from "@shared/format";
import { api, qs } from "@/lib/api";
import { permissionFor, useSession } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { RowDeleteCell } from "@/components/list/row-delete";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { DetailsSection, RecordLayout } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { EntityFormDialog, ErrorBox } from "@/components/record/entity-form";
import { ProjectPicker } from "@/components/record/client-picker";
import { AttachmentsCard } from "@/components/record/attachments";

interface AmcListRow {
  id: number;
  startDate: string;
  endDate: string;
  visitFrequency: string;
  visitsPerPeriod: number;
  billingBasis: string;
  valuePerUnit: number;
  currency: string;
  status: string;
  projectId: number;
  projectCode: string;
  projectName: string;
  clientId: number;
  clientName: string;
  divisionName: string;
  nextVisit: string | null;
  visitsDone: number;
  visitsTotal: number;
}

const freqLabel = (f: string) => AMC_FREQUENCIES.find((x) => x.value === f)?.label ?? f;
const billLabel = (b: string) => AMC_BILLING.find((x) => x.value === b)?.label ?? b;
const money = (currency: string, v: number) => `${currency === "QAR" ? "" : currency + " "}${formatMoney(v)}`;

const columns: ListColumn<AmcListRow>[] = [
  {
    id: "project",
    accessorKey: "projectCode",
    header: "Project name",
    cell: ({ row }) => (
      <Link to={`/amc/${row.original.id}`} className="font-medium text-info hover:underline">
        {row.original.projectCode} - {row.original.projectName}
      </Link>
    ),
    exportValue: (r) => `${r.projectCode} - ${r.projectName}`,
  },
  { accessorKey: "clientName", header: "Client" },
  { id: "term", accessorKey: "startDate", header: "Term", cell: ({ row }) => `${formatAppDate(row.original.startDate)} to ${formatAppDate(row.original.endDate)}`, exportValue: (r) => `${r.startDate} to ${r.endDate}` },
  { accessorKey: "visitFrequency", header: "Visits", cell: ({ row }) => `${row.original.visitsPerPeriod > 1 ? `${row.original.visitsPerPeriod} × ` : ""}${freqLabel(row.original.visitFrequency)}` },
  { accessorKey: "nextVisit", header: "Next visit", cell: ({ getValue }) => formatAppDate(getValue<string | null>()) || "—" },
  { id: "done", accessorKey: "visitsDone", header: "Done", cell: ({ row }) => `${row.original.visitsDone} of ${row.original.visitsTotal}` },
  { accessorKey: "valuePerUnit", header: "Value", numeric: true, cell: ({ row }) => `${money(row.original.currency, row.original.valuePerUnit)} / ${row.original.billingBasis === "per_visit" ? "visit" : "period"}`, exportValue: (r) => r.valuePerUnit / 100 },
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
];

/** Dad #1215: DELETE at the end of each row (Super Admins). The server refuses a contract with visits done, invoices or files. */
const deleteColumn: ListColumn<AmcListRow> = {
  id: "delete",
  header: "",
  cell: ({ row }) => (
    <RowDeleteCell
      path={`/amc/${row.original.id}`}
      queryKey="amc"
      title={`Delete the AMC contract of ${row.original.projectCode} - ${row.original.projectName}?`}
      note="The contract and its planned visits are deleted for good. A contract with visits done, invoices or files cannot be deleted."
      testId={`amc-delete-${row.original.id}`}
    />
  ),
  exportValue: () => "",
};

export function AmcListPage() {
  const { user, division } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const canEdit = permissionFor(user, division, "amc") === "edit";
  return (
    <>
      <DataTable<AmcListRow>
        title="AMC contracts"
        icon={<Wrench />}
        endpoint="/amc"
        queryKey="amc"
        columns={user.isSuperAdmin ? [...columns, deleteColumn] : columns}
        views={[
          { key: "open", label: "All contracts", params: {} },
          { key: "active", label: "Active", params: { view: "active" } },
          { key: "renewal", label: "Due for renewal", params: { view: "renewal" } },
          { key: "all", label: "Including cancelled", params: { view: "all" } },
        ]}
        extraParams={{ divisionId: division?.id, projectId: params.get("projectId") ?? undefined }}
        rowHref={(r) => `/amc/${r.id}`}
        actions={
          <>
            {/* Dad #1126: the year's visits month by month. */}
            <Button variant="neutral" onClick={() => navigate("/amc/calendar")} data-testid="amc-calendar-open">
              <CalendarDays /> Calendar
            </Button>
            {canEdit && (
              <Button variant="neutral" onClick={() => setAdding(true)} data-testid="new-amc">
                <Plus /> New AMC contract
              </Button>
            )}
          </>
        }
        mobileTitle={(r) => `${r.projectCode} - ${r.projectName}`}
        mobileSubtitle={(r) => (
          <span className="flex flex-wrap items-center gap-2">
            {formatAppDate(r.startDate)} to {formatAppDate(r.endDate)} <StatusPill status={r.status} />
          </span>
        )}
      />
      {adding && <AmcFormDialog onClose={() => setAdding(false)} />}
    </>
  );
}

type Contract = Record<string, unknown> & {
  id: number;
  status: string;
  division_id: number;
  project_id: number;
  start_date: string;
  end_date: string;
  billing_basis: string;
  value_per_unit: number;
  currency: string;
  visit_frequency: string;
  visits_per_period: number;
  project_code: string;
  project_name: string;
  client_id: number;
  client_name: string;
  division_name: string;
};

interface Visit {
  id: number;
  scheduledDate: string;
  doneDate: string | null;
  technician: string | null;
  reportNotes: string | null;
  status: string;
  periodNo: number;
  invoiceId: number | null;
  invoiceNumber: string | null;
  invoiceStatus: string | null;
}

interface AmcDetail {
  contract: Contract;
  visits: Visit[];
  invoices: { id: number; number: string | null; revision: number; status: string; docDate: string; total: number; currency: string }[];
  periods: { periodNo: number; label: string }[];
  activity: ActivityItem[];
  canEdit: boolean;
}

/** New contract (from the list or a project) or edit of an existing one. */
function AmcFormDialog({ contract, projectId, projectLabel, onClose }: { contract?: Contract; projectId?: number; projectLabel?: string; onClose: () => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <EntityFormDialog
      title={contract ? "Edit AMC contract" : "New AMC contract"}
      fields={AMC_FIELDS}
      initial={contract ?? (projectId ? { projectId } : null)}
      idPrefix="amc"
      // Dad #1213: Start date and End date half width, side by side on the first row next to Project.
      // Dad #1329: Visit frequency and Visits in each period half width under Project; Emergency visits under Start date;
      // Value per period / visit as wide as Start date. Only Project and Invoicing keep two columns.
      gridClassName="sm:grid-cols-4 sm:[&>*]:col-span-1 sm:[&>:has(:is(#amc-projectId,#amc-billingBasis))]:col-span-2 sm:[&>[data-wide]]:col-span-4"
      before={contract ? <p className="mb-2 text-sm text-muted">Visits not done, skipped or invoiced are planned again from the new terms.</p> : undefined}
      custom={{
        projectId: (value, set) => <ProjectPicker id="amc-projectId" value={value} initialLabel={contract ? `${contract.project_code} - ${contract.project_name}` : projectLabel} onChange={(v) => set(v)} />,
      }}
      onSubmit={async (json) => {
        if (contract) await api(`/amc/${contract.id}`, { method: "PUT", json });
        else {
          const r = await api<{ id: number }>("/amc", { method: "POST", json });
          navigate(`/amc/${r.id}`);
        }
        await qc.invalidateQueries({ queryKey: ["amc"] });
        await qc.invalidateQueries({ queryKey: ["amc-contract"] });
        onClose();
      }}
      onClose={onClose}
    />
  );
}

export function AmcRecordPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [visit, setVisit] = useState<Visit | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirm, setConfirm] = useState<null | "renew" | "cancel">(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["amc-contract", id], queryFn: () => api<AmcDetail>(`/amc/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This contract could not be loaded."} onRetry={() => q.refetch()} />;
  const { contract: a, visits, invoices, periods, activity, canEdit } = q.data;
  const perVisit = a.billing_basis === "per_visit";
  const open = a.status === "active" || a.status === "expired";

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["amc-contract"] });
      await qc.invalidateQueries({ queryKey: ["amc"] });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const invoice = () =>
    run(async () => {
      const r = await api<{ id: number }>(`/amc/${a.id}/invoice`, { method: "POST", json: perVisit ? { visitIds: [...selected] } : { periods: [...selected] } });
      setSelected(new Set());
      navigate(`/invoices/${r.id}`);
    });
  const toggle = (n: number) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });

  const actions: ReactNode[] = [];
  if (canEdit && a.status !== "cancelled" && a.status !== "renewed")
    actions.push(
      <Button key="edit" onClick={() => setEditing(true)} data-testid="amc-edit">
        <Pencil /> Edit
      </Button>,
    );
  if (canEdit && open)
    actions.push(
      <Button key="renew" variant="brand" onClick={() => setConfirm("renew")} disabled={busy} data-testid="amc-renew">
        <RefreshCw /> Renew
      </Button>,
      <Button key="cancel" onClick={() => setConfirm("cancel")} disabled={busy} data-testid="amc-cancel">
        <Ban /> Cancel
      </Button>,
    );

  // Per period: a period can be invoiced while none of its visits is invoiced yet.
  const periodInvoiced = (n: number) => visits.some((v) => v.periodNo === n && v.invoiceId);
  const visitsOf = (n: number) => visits.filter((v) => v.periodNo === n);
  const doneCount = visits.filter((v) => v.status === "done").length;

  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Wrench />}
          objectLabel={`AMC contract · ${a.division_name}`}
          title={<span data-testid="amc-title">{`AMC ${a.project_code} - ${a.project_name}`}</span>}
          actions={<>{actions}</>}
          fields={[
            { label: "Client", value: <Link to={`/clients/${a.client_id}`} className="text-info hover:underline">{a.client_name}</Link> },
            { label: "Term", value: `${formatAppDate(a.start_date)} to ${formatAppDate(a.end_date)}` },
            { label: "Value", value: `${a.currency} ${formatMoney(a.value_per_unit)} / ${perVisit ? "visit" : "period"}` },
            { label: "Status", value: <StatusPill status={a.status} /> },
          ]}
        />
      }
      main={
        <>
          {error && <ErrorBox message={error} />}
          <DetailsSection
            fields={[
              { label: "Project", value: <Link to={`/projects/${a.project_id}`} className="text-info hover:underline">{`${a.project_code} - ${a.project_name}`}</Link> },
              { label: "Visits", value: `${a.visits_per_period > 1 ? `${a.visits_per_period} in each period, ` : ""}${freqLabel(a.visit_frequency)}` },
              { label: "Emergency visits", value: a.emergency_visits == null ? null : formatQty(Number(a.emergency_visits)) },
              { label: "Invoicing", value: billLabel(a.billing_basis) },
              { label: "Renewal reminder", value: `${String(a.renewal_reminder_days)} days before the end` },
              { label: "Scope of work", value: (a.scope as string | null) ?? null, wide: true },
            ]}
          />
          <Card data-testid="amc-visits">
            <CardHeader
              icon={<CalendarClock />}
              title="Visits"
              count={visits.length}
              actions={
                canEdit &&
                selected.size > 0 && (
                  <Button size="sm" variant="brand" onClick={() => void invoice()} disabled={busy} data-testid="amc-invoice">
                    <FileText /> Invoice {selected.size} {perVisit ? "visit" : "period"}
                    {selected.size === 1 ? "" : "s"}
                  </Button>
                )
              }
            />
            <p className="px-4 pb-2 text-sm text-muted">
              {doneCount} of {visits.filter((v) => v.status !== "skipped").length} done.{" "}
              {canEdit && (perVisit ? "Tick done visits to invoice them." : "Tick periods to invoice them.")}
            </p>
            {visits.length === 0 ? (
              <p className="px-4 pb-4 text-muted">No visits planned. Edit the contract and save it to plan them.</p>
            ) : (
              <div className="overflow-x-auto px-4 pb-3">
                <table className="w-full text-sm">
                  <thead className="text-start text-xs text-muted">
                    <tr>
                      <th className="w-8" />
                      <th className="py-1 text-start">Planned</th>
                      <th className="text-start">Done</th>
                      <th className="text-start">Technician / report</th>
                      <th className="text-start">Status</th>
                      <th className="text-start">Invoice</th>
                      <th />
                    </tr>
                  </thead>
                  {periods.map((p) => (
                    <tbody key={p.periodNo} className="border-t border-line-soft">
                      {!perVisit && (
                        <tr className="bg-canvas">
                          <td className="py-1">
                            {canEdit && !periodInvoiced(p.periodNo) && (
                              <input type="checkbox" aria-label={`Invoice period ${p.label}`} checked={selected.has(p.periodNo)} onChange={() => toggle(p.periodNo)} data-testid={`amc-period-${p.periodNo}`} />
                            )}
                          </td>
                          <td colSpan={6} className="py-1 text-xs font-semibold text-ink-2">
                            Period {p.label}
                          </td>
                        </tr>
                      )}
                      {visitsOf(p.periodNo).map((v) => (
                        <tr key={v.id} className="border-t border-line-soft" data-testid="amc-visit-row">
                          <td className="py-1.5">
                            {perVisit && canEdit && v.status === "done" && !v.invoiceId && (
                              <input type="checkbox" aria-label={`Invoice visit of ${formatAppDate(v.doneDate)}`} checked={selected.has(v.id)} onChange={() => toggle(v.id)} />
                            )}
                          </td>
                          <td className={v.status === "scheduled" && v.scheduledDate < todayInQatar() ? "text-danger" : ""}>{formatAppDate(v.scheduledDate)}</td>
                          <td>{formatAppDate(v.doneDate) || "—"}</td>
                          <td className="max-w-64">
                            <span className="block truncate">{v.technician ?? ""}</span>
                            {v.reportNotes && <span className="block truncate text-xs text-muted">{v.reportNotes}</span>}
                          </td>
                          <td>
                            <StatusPill status={v.status} />
                          </td>
                          <td>
                            {v.invoiceId ? (
                              <Link to={`/invoices/${v.invoiceId}`} className="text-info hover:underline">
                                {v.invoiceNumber ?? `Draft #${v.invoiceId}`}
                              </Link>
                            ) : (
                              "—"
                            )}
                          </td>
                          <td className="text-end">
                            {canEdit && a.status !== "cancelled" && (
                              <Button size="sm" onClick={() => setVisit(v)} data-testid="amc-visit-open">
                                {v.status === "scheduled" ? "Record" : "Change"}
                              </Button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  ))}
                </table>
              </div>
            )}
          </Card>
          <ActivityTimeline items={activity} />
          {editing && <AmcFormDialog contract={a} onClose={() => setEditing(false)} />}
          {visit && <VisitDialog contractId={a.id} visit={visit} onClose={() => setVisit(null)} />}
          {confirm && (
            <Modal
              open
              onOpenChange={(v) => !v && setConfirm(null)}
              title={confirm === "renew" ? "Renew this contract?" : "Cancel this contract?"}
              footer={
                <>
                  <Button onClick={() => setConfirm(null)}>Back</Button>
                  <Button
                    variant={confirm === "renew" ? "brand" : "danger"}
                    disabled={busy}
                    data-testid="amc-confirm"
                    onClick={() =>
                      void run(async () => {
                        if (confirm === "renew") {
                          const r = await api<{ id: number }>(`/amc/${a.id}/renew`, { method: "POST" });
                          navigate(`/amc/${r.id}`);
                        } else await api(`/amc/${a.id}/cancel`, { method: "POST" });
                        setConfirm(null);
                      })
                    }
                  >
                    {confirm === "renew" ? "Renew" : "Cancel contract"}
                  </Button>
                </>
              }
            >
              <p>
                {confirm === "renew"
                  ? "A new contract starts the day after this one ends, for the same length, visits and value. Change the value after if needed."
                  : "Planned visits that are not invoiced are removed. Done visits and invoices stay."}
              </p>
            </Modal>
          )}
        </>
      }
      side={
        <>
          <RelatedList
            icon={<FileText />}
            title="Invoices"
            items={invoices}
            getKey={(r) => r.id}
            emptyText="No invoices yet."
            renderItem={(r) => (
              <Link to={`/invoices/${r.id}`} className="block hover:underline">
                <span className="flex items-center justify-between gap-2">
                  <span className="font-medium text-info">{r.number ? `${r.number}${r.revision ? ` R${r.revision}` : ""}` : `Draft #${r.id}`}</span>
                  <StatusPill status={r.status} />
                </span>
                <span className="flex justify-between gap-2 text-xs text-muted">
                  <span>{formatAppDate(r.docDate)}</span>
                  <span className="tabular-nums">{money(r.currency, r.total)}</span>
                </span>
              </Link>
            )}
          />
          <AttachmentsCard entityType="amc" entityId={a.id} />
        </>
      }
    />
  );
}

function VisitDialog({ contractId, visit, onClose }: { contractId: number; visit: Visit; onClose: () => void }) {
  const qc = useQueryClient();
  const [doneDate, setDoneDate] = useState(visit.doneDate ?? todayInQatar());
  const [technician, setTechnician] = useState(visit.technician ?? "");
  const [notes, setNotes] = useState(visit.reportNotes ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (action: "done" | "skip" | "reopen") => {
    setBusy(true);
    setError(null);
    try {
      await api(`/amc/${contractId}/visits/${visit.id}`, { method: "POST", json: { action, doneDate, technician: technician || null, reportNotes: notes || null } });
      await qc.invalidateQueries({ queryKey: ["amc-contract"] });
      await qc.invalidateQueries({ queryKey: ["amc"] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Visit planned ${formatAppDate(visit.scheduledDate)}`}
      footer={
        <>
          {visit.status !== "scheduled" && (
            <Button onClick={() => void send("reopen")} disabled={busy} data-testid="visit-reopen">
              <Undo2 /> Back to planned
            </Button>
          )}
          {visit.status === "scheduled" && !visit.invoiceId && (
            <Button onClick={() => void send("skip")} disabled={busy} data-testid="visit-skip">
              <SkipForward /> Skip
            </Button>
          )}
          <Button variant="brand" onClick={() => void send("done")} disabled={busy || !doneDate} data-testid="visit-done">
            <Check /> Done
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Date of the visit" htmlFor="visit-date" required>
          <Input id="visit-date" type="date" value={doneDate} onChange={(e) => setDoneDate(e.target.value)} />
        </Field>
        <Field label="Technician" htmlFor="visit-tech">
          <Input id="visit-tech" value={technician} maxLength={120} onChange={(e) => setTechnician(e.target.value)} />
        </Field>
        <Field label="Report notes" htmlFor="visit-notes">
          <Textarea id="visit-notes" rows={3} maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

/** AMC contracts of a project (related list on the project page). */
export function AmcRelated({ projectId, projectLabel }: { projectId: number; projectLabel: string }) {
  const { user, division } = useSession();
  const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ["amc", "related", projectId, division?.id], queryFn: () => api<{ rows: AmcListRow[]; total: number }>(`/amc${qs({ projectId, divisionId: division?.id, view: "all", pageSize: 10 })}`) });
  const canEdit = permissionFor(user, division, "amc") === "edit";
  return (
    <>
      <RelatedList
        icon={<Wrench />}
        title="AMC contracts"
        items={q.data?.rows ?? []}
        total={q.data?.total}
        getKey={(r) => r.id}
        viewAllHref={`/amc?projectId=${projectId}`}
        emptyText={q.isLoading ? "Loading…" : "No AMC contract."}
        actions={
          canEdit ? (
            <Button size="sm" onClick={() => setAdding(true)} aria-label="New AMC contract">
              <Plus />
            </Button>
          ) : undefined
        }
        renderItem={(r) => (
          <Link to={`/amc/${r.id}`} className="block hover:underline">
            <span className="flex items-center justify-between gap-2">
              <span className="font-medium text-info">
                {formatAppDate(r.startDate)} to {formatAppDate(r.endDate)}
              </span>
              <StatusPill status={r.status} />
            </span>
            <span className="block text-xs text-muted">
              {freqLabel(r.visitFrequency)} · {r.visitsDone} of {r.visitsTotal} visits done
            </span>
          </Link>
        )}
      />
      {adding && <AmcFormDialog projectId={projectId} projectLabel={projectLabel} onClose={() => setAdding(false)} />}
    </>
  );
}

interface Reminders {
  renewals: { id: number; endDate: string; projectCode: string; projectName: string; clientName: string; daysLeft: number }[];
  lateVisits: { contractId: number; scheduledDate: string; lateCount: number; projectCode: string; projectName: string; clientName: string }[];
}

/** Home dashboard: AMC contracts to renew and visits that are late. Hidden when there is nothing to do. */
export function AmcRemindersCard() {
  const { division } = useSession();
  const q = useQuery({ queryKey: ["amc", "reminders", division?.id], queryFn: () => api<Reminders>(`/amc/reminders${qs({ divisionId: division?.id })}`) });
  const r = q.data;
  if (!r || (r.renewals.length === 0 && r.lateVisits.length === 0)) return null;
  return (
    <Card data-testid="amc-reminders">
      <CardHeader
        icon={<Wrench />}
        title="AMC to follow up"
        count={r.renewals.length + r.lateVisits.length}
        actions={
          <Link to="/amc?view=renewal" className="text-sm text-info hover:underline">
            See all
          </Link>
        }
      />
      <ul className="divide-y divide-line-soft border-t border-line-soft px-4">
        {r.renewals.map((x) => (
          <li key={`r${x.id}`}>
            <Link to={`/amc/${x.id}`} className="flex items-center gap-3 py-2 hover:underline">
              <RefreshCw className="size-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-info">{x.projectCode}</span> · {x.clientName}
              </span>
              <span className={x.daysLeft < 0 ? "text-sm text-danger" : "text-sm text-muted"}>
                {x.daysLeft < 0 ? `Ended ${formatAppDate(x.endDate)}` : `Renew: ends in ${x.daysLeft} day${x.daysLeft === 1 ? "" : "s"}`}
              </span>
            </Link>
          </li>
        ))}
        {r.lateVisits.map((x) => (
          <li key={`v${x.contractId}`}>
            <Link to={`/amc/${x.contractId}`} className="flex items-center gap-3 py-2 hover:underline">
              <CalendarClock className="size-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-info">{x.projectCode}</span> · {x.clientName}
              </span>
              <span className="text-sm text-danger">
                {x.lateCount === 1 ? "1 visit late" : `${x.lateCount} visits late`} since {formatAppDate(x.scheduledDate)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const CAL_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

interface AmcCalendarRow {
  contractId: number;
  projectCode: string;
  projectName: string;
  clientName: string;
  visits: { id: number; date: string; status: string }[];
}

/** Dad #1126: Jan-Dec calendar of the AMC visits, one row per contract; each visit shows its date, coloured by status. */
export function AmcCalendarPage() {
  const { division } = useSession();
  const today = todayInQatar();
  const thisYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const q = useQuery({
    queryKey: ["amc-calendar", year, division?.id],
    queryFn: () => api<{ rows: AmcCalendarRow[] }>(`/amc/calendar${qs({ year, divisionId: division?.id })}`),
  });
  const rows = q.data?.rows ?? [];
  const tone = (v: { date: string; status: string }) =>
    v.status === "done" ? "bg-[#cdefc4] text-[#194e31]" : v.status === "skipped" ? "bg-[#ecebea] text-ink-2 line-through" : v.date < today ? "bg-[#fddde3] text-[#8e030f]" : "bg-[#d8e6fe] text-[#0b3a7a]";
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          icon={<CalendarDays />}
          title="AMC calendar"
          actions={
            <Select value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="w-28" aria-label="Year" data-testid="amc-cal-year">
              {[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          }
        />
        <p className="px-4 pb-3 text-xs text-muted">Blue: scheduled · Red: late · Green: done · Grey: skipped. Click a date to open the contract.</p>
      </Card>
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message={q.error.message} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<CalendarDays />} title={`No AMC visits in ${year}`} body="Visits of the AMC contracts show here, month by month." />
      ) : (
        <Card>
          <div className="max-h-[calc(100vh-14rem)] overflow-auto">
            <table className="w-full border-collapse text-[9pt]" data-testid="amc-calendar">
              <thead className="sticky top-0 z-20">
                <tr className="bg-canvas text-ink-2">
                  <th className="sticky start-0 z-10 min-w-64 border-b border-e border-line bg-canvas px-2 py-2 text-start">AMC contract</th>
                  {CAL_MONTHS.map((m) => (
                    <th key={m} className="min-w-16 border-b border-e border-line bg-canvas px-2 py-2 text-start">
                      {m}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.contractId} className="border-b border-line">
                    <td className="sticky start-0 z-10 max-w-80 border-e border-line bg-white px-2 py-1">
                      <Link to={`/amc/${r.contractId}`} className="line-clamp-2 text-info hover:underline">
                        {r.projectCode} - {r.projectName}
                      </Link>
                      <span className="text-muted">{r.clientName}</span>
                    </td>
                    {CAL_MONTHS.map((_, i) => (
                      <td key={i} className="border-e border-line px-1 py-1 align-top">
                        <div className="flex flex-wrap gap-1">
                          {r.visits
                            .filter((v) => Number(v.date.slice(5, 7)) === i + 1)
                            .map((v) => (
                              <Link key={v.id} to={`/amc/${r.contractId}`} className={`whitespace-nowrap rounded px-1.5 py-0.5 font-medium ${tone(v)}`} title={`${formatAppDate(v.date)} · ${v.status}`} data-testid={`amc-cal-visit-${v.id}`}>
                                {formatAppDate(v.date).slice(0, 6)}
                              </Link>
                            ))}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
