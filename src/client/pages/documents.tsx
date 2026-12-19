import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Ban,
  Check,
  ClipboardList,
  Mail,
  Copy,
  FileSpreadsheet,
  FileDown,
  FilePen,
  FileQuestion,
  FileText,
  GitCompare,
  History,
  PackageCheck,
  Pencil,
  Plus,
  Receipt,
  Send,
  ShoppingCart,
  Truck,
  Undo2,
  Wallet,
  X,
} from "lucide-react";
import type { ActivityItem } from "@shared/types";
import {
  APPROVED_STATUSES,
  DOC_HEADER_FIELDS,
  EDITABLE_STATUSES,
  INVOICE_TYPES,
  PARTY,
  SALES_DOCS,
  computeTotals,
  docLabel,
  marginBp,
  type SalesDocType,
} from "@shared/documents";
import {
  formatAppDate,
  formatAppDateTime,
  formatMoney,
  formatPercent,
  formatQty,
  parseMoney,
  tidyMoney,
  parseQty,
  todayInQatar,
} from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { permissionFor, useSession } from "@/lib/session";
import { CostSheetModal } from "./estimate-cost-sheet";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { MoneyCell, moneyTotals } from "@/components/list/money-cell";
import { StatusPill, statusLabel } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { ErrorState, Spinner } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { DetailsSection, RecordLayout } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { PathBar } from "@/components/record/path-bar";
import {
  EntityFields,
  ErrorBox,
  fromFormValues,
  toFormValues,
  type RefOption,
} from "@/components/record/entity-form";
import { ClientPicker, ProjectPicker } from "@/components/record/client-picker";
import {
  LineGrid,
  emptyLine,
  liveCost,
  liveTotal,
  parsePercent,
  toApiLines,
  toEditLine,
  type ApiLine,
  type EditLine,
} from "@/components/doc/line-grid";
import { loadChunk } from "@/lib/chunk";
import { AttachmentsCard } from "@/components/record/attachments";
import { ProjectFormDialog } from "./projects";

export const DOC_ICONS: Record<SalesDocType, ReactNode> = {
  estimate: <FileText />,
  client_po: <ClipboardList />,
  invoice: <Receipt />,
  delivery_note: <Truck />,
  rfq: <FileQuestion />,
  supplier_po: <ShoppingCart />,
};

export const invoiceTypeLabel = (v: string) => INVOICE_TYPES.find((t) => t.value === v)?.label ?? v;

// ---------------------------------------------------------------------------
// List pages
// ---------------------------------------------------------------------------

interface DocListRow {
  id: number;
  number: string | null;
  revision: number;
  status: string;
  docDate: string;
  currency: string;
  total: number;
  subject: string | null;
  clientId: number;
  clientCode: string;
  clientName: string;
  projectId: number | null;
  projectCode: string | null;
  projectName: string | null;
  divisionName: string;
  validUntil?: string | null;
  ageDays?: number;
  type?: string;
  dueDate?: string | null;
  balance?: number;
  paymentStatus?: string | null;
  daysOverdue?: number;
  clientPoNumber?: string;
  deliveredAt?: string | null;
  replyDueDate?: string | null;
  replyReceivedDate?: string | null;
  receiptStatus?: string;
}

const money = (r: DocListRow, v: number | undefined) => (v === undefined ? "" : `${r.currency === "QAR" ? "" : r.currency + " "}${formatMoney(v)}`);

/** List rows call the party (client or supplier) "client…". */
function columnsFor(type: SalesDocType): ListColumn<DocListRow>[] {
  const cfg = SALES_DOCS[type];
  const P = PARTY[cfg.party];
  const cols: ListColumn<DocListRow>[] = [
    {
      accessorKey: "number",
      header: "Number",
      cell: ({ row }) => (
        <Link to={`${cfg.path}/${row.original.id}`} className="font-medium whitespace-nowrap text-info hover:underline">
          {docLabel(row.original)}
        </Link>
      ),
      exportValue: (r) => docLabel(r),
    },
    { accessorKey: "docDate", header: "Date", cell: ({ getValue }) => formatAppDate(getValue<string>()) },
    {
      id: "clientName",
      accessorKey: "clientName",
      header: P.label,
      cell: ({ row }) => (
        <Link
          to={`${P.path}/${row.original.clientId}`}
          className="hover:underline"
          onClick={(e) => e.stopPropagation()}
        >
          {row.original.clientName}
        </Link>
      ),
      exportValue: (r) => `${r.clientCode} ${r.clientName}`,
    },
    {
      id: "project",
      accessorKey: "projectCode",
      header: "Project name",
      cell: ({ row }) => (row.original.projectCode ? `${row.original.projectCode} - ${row.original.projectName}` : "—"),
      exportValue: (r) => (r.projectCode ? `${r.projectCode} - ${r.projectName}` : ""),
    },
    { id: "division", accessorKey: "divisionName", header: "Division" },
  ];
  if (type === "client_po")
    cols.splice(1, 0, {
      accessorKey: "clientPoNumber",
      header: "Client's PO no.",
    });
  if (type === "invoice")
    cols.push({
      accessorKey: "type",
      header: "Type",
      cell: ({ getValue }) => invoiceTypeLabel(getValue<string>()),
    });
  if (type === "delivery_note")
    cols.push({
      accessorKey: "deliveredAt",
      header: "Delivered",
      cell: ({ getValue }) => formatAppDate(getValue<string>()),
    });
  if (type === "rfq") {
    cols.push(
      {
        accessorKey: "replyDueDate",
        header: "Reply by",
        cell: ({ getValue }) => formatAppDate(getValue<string>()) || "—",
      },
      {
        accessorKey: "replyReceivedDate",
        header: "Replied",
        cell: ({ getValue }) => formatAppDate(getValue<string>()) || "—",
      },
    );
  }
  if (cfg.prices)
    cols.push({
      accessorKey: "total",
      header: "Total",
      numeric: true,
      cell: ({ row }) => money(row.original, row.original.total),
      exportValue: (r) => r.total / 100,
      // Estimates: QAR shown on every line and a Total row at the bottom (Dad #984).
      ...(type === "estimate" && {
        cell: ({ row }: { row: { original: DocListRow } }) => <MoneyCell currency={row.original.currency} amount={row.original.total} />,
        total: (rows: DocListRow[]) => moneyTotals(rows, (r) => r.total, (r) => r.currency),
      }),
    });
  if (type === "invoice") {
    cols.push(
      { accessorKey: "dueDate", header: "Due", cell: ({ row }) => (row.original.dueDate ? `${formatAppDate(row.original.dueDate)}${row.original.daysOverdue ? ` (${row.original.daysOverdue} d late)` : ""}` : "—") },
      { accessorKey: "balance", header: "Balance", numeric: true, cell: ({ row }) => (row.original.status === "approved" ? money(row.original, row.original.balance) : "—"), exportValue: (r) => (r.balance ?? 0) / 100 },
    );
  }
  if (type === "estimate") cols.push({ accessorKey: "ageDays", header: "Age", cell: ({ getValue }) => `${getValue<number>()} d` });
  cols.push({
    accessorKey: "status",
    header: "Status",
    cell: ({ row }) => (
      <span className="flex gap-1">
        <StatusPill status={row.original.status} />
        {row.original.paymentStatus && (
          <StatusPill status={row.original.paymentStatus} />
        )}
        {row.original.status === "approved" && row.original.receiptStatus && (
          <StatusPill status={row.original.receiptStatus} />
        )}
      </span>
    ),
  });
  return cols;
}

const VIEWS: Record<SalesDocType, { key: string; label: string; params: Record<string, string> }[]> = {
  estimate: [
    { key: "open", label: "Uncompleted estimates", params: { view: "open" } },
    { key: "all", label: "All estimates", params: {} },
    { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
    { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
    { key: "sent", label: "Sent", params: { status: "sent" } },
    { key: "accepted", label: "Accepted", params: { status: "accepted" } },
    { key: "lost", label: "Lost", params: { status: "lost" } },
  ],
  client_po: [
    { key: "active", label: "All client POs", params: { view: "active" } },
    { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
    { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
  ],
  invoice: [
    { key: "unpaid", label: "Unpaid invoices", params: { view: "unpaid" } },
    { key: "overdue", label: "Overdue", params: { view: "overdue" } },
    { key: "all", label: "All invoices", params: { view: "active" } },
    { key: "paid", label: "Paid", params: { view: "paid" } },
    { key: "retention", label: "Retention held", params: { view: "retention" } },
    { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
    { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
  ],
  delivery_note: [
    { key: "active", label: "All delivery notes", params: { view: "active" } },
    { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
    { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
  ],
  rfq: [
    { key: "active", label: "All RFQs", params: { view: "active" } },
    {
      key: "awaiting",
      label: "Waiting for the supplier",
      params: { view: "awaiting_reply" },
    },
    { key: "replied", label: "Replied", params: { view: "replied" } },
    {
      key: "pending",
      label: "Waiting for approval",
      params: { view: "pending" },
    },
    { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
  ],
  supplier_po: [
    { key: "active", label: "All supplier POs", params: { view: "active" } },
    {
      key: "receive",
      label: "Goods to receive",
      params: { view: "to_receive" },
    },
    {
      key: "pending",
      label: "Waiting for approval",
      params: { view: "pending" },
    },
    { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
  ],
};

export function DocListPage({ type }: { type: SalesDocType }) {
  const cfg = SALES_DOCS[type];
  const { user, division } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const canEdit = permissionFor(user, division, cfg.module) === "edit";
  const columns = useMemo(() => columnsFor(type), [type]);
  return (
    <DataTable<DocListRow>
      key={type}
      title={cfg.plural}
      icon={DOC_ICONS[type]}
      endpoint={`/docs/${type}`}
      queryKey={`docs-${type}`}
      columns={columns}
      views={VIEWS[type]}
      extraParams={{
        divisionId: division?.id,
        clientId: params.get("clientId") ?? undefined,
        supplierId: params.get("supplierId") ?? undefined,
        projectId: params.get("projectId") ?? undefined,
      }}
      rowHref={(r) => `${cfg.path}/${r.id}`}
      actions={
        canEdit &&
        type !== "delivery_note" && (
          <Button variant="neutral" onClick={() => navigate(`${cfg.path}/new`)} data-testid={`new-${type}`}>
            <Plus /> New {cfg.label.toLowerCase()}
          </Button>
        )
      }
      mobileTitle={(r) => `${docLabel(r)} · ${r.clientName}`}
      mobileSubtitle={(r) => (
        <span className="flex flex-wrap items-center gap-2">
          {formatAppDate(r.docDate)} {cfg.prices && `· ${money(r, r.total)}`} <StatusPill status={r.status} />
          {r.paymentStatus && <StatusPill status={r.paymentStatus} />}
        </span>
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Editor (new / edit draft)
// ---------------------------------------------------------------------------

interface DocDetail {
  doc: Record<string, unknown> & {
    id: number;
    number: string | null;
    revision: number;
    status: string;
    division_id: number;
    client_id: number;
    project_id: number;
    currency: string;
    total: number;
    subtotal: number;
    discount_amount: number;
    vat_bp: number;
    vat_amount: number;
    is_latest_revision: number;
    client_code: string;
    client_name: string;
    project_code: string | null;
    project_name: string | null;
    division_name: string;
    rejection_comment: string | null;
  };
  lines: (ApiLine & {
    id: number;
    lineTotal: number;
    position?: number;
    quotedUnitPrice?: number | null;
    quotedLeadTime?: string | null;
    receivedQtyMilli?: number;
  })[];
  revisions: {
    id: number;
    revision: number;
    status: string;
    total: number;
    number: string | null;
    docDate: string;
    approvedAt: number | null;
    isLatest: number;
  }[];
  approvals: {
    id: number;
    action: string;
    comment: string | null;
    at: number;
    userName: string | null;
    docId: number;
  }[];
  activity: ActivityItem[];
  related: Record<string, Record<string, unknown>[]>;
  canEdit: boolean;
  canApprove: boolean;
}

interface ProjectOption {
  id: number;
  code: string;
  description: string;
  divisionId: number;
  contactId: number | null;
  status: string;
}

type FormValues = Record<string, string | boolean>;

const pctText = (bp: unknown) => (bp ? String(Number(bp) / 100) : "");

export function DocEditorPage({ type }: { type: SalesDocType }) {
  const { id } = useParams();
  const [params] = useSearchParams();
  const isNew = !id;
  const prefillQs = params.toString();
  const detail = useQuery({ queryKey: ["doc", type, id], queryFn: () => api<DocDetail>(`/docs/${type}/${id}`), enabled: !isNew });
  const prefill = useQuery({ queryKey: ["doc-prefill", type, prefillQs], queryFn: () => api<Record<string, unknown>>(`/docs/${type}/prefill?${prefillQs}`), enabled: isNew, staleTime: Infinity, gcTime: 0 });
  const q = isNew ? prefill : detail;
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This document could not be loaded."} onRetry={() => q.refetch()} />;
  if (isNew) return <DocEditor type={type} initial={prefill.data!} />;
  const d = detail.data!;
  return (
    <DocEditor
      type={type}
      id={d.doc.id}
      initial={docEditorInitial(d)}
      title={`Edit ${SALES_DOCS[type].label.toLowerCase()} ${docLabel(d.doc)}`}
      locked={!EDITABLE_STATUSES.includes(d.doc.status)}
    />
  );
}

const docEditorInitial = (d: DocDetail): Record<string, unknown> => ({
  ...d.doc,
  clientLabel: `${d.doc.client_code} · ${d.doc.client_name}`,
  projectLabel: d.doc.project_code ? `${d.doc.project_code} - ${d.doc.project_name}` : "",
  lines: d.lines,
  discountAmount: d.doc.discount_amount,
  vatBp: d.doc.vat_bp,
  retentionBp: d.doc.retention_bp,
});

/** A draft's record page: the editor in place of the details, Save once something changed (Dad #1010). Cancel starts it again. */
function InlineDocEditor({ type, d }: { type: SalesDocType; d: DocDetail }) {
  const [round, setRound] = useState(0);
  return <DocEditor key={`${round}-${String(d.doc.updated_at ?? "")}`} type={type} id={d.doc.id} initial={docEditorInitial(d)} title="Details" inline onCancel={() => setRound((r) => r + 1)} />;
}

function DocEditor({ type, id, initial, title, locked, inline, onCancel }: { type: SalesDocType; id?: number; initial: Record<string, unknown>; title?: string; locked?: boolean; inline?: boolean; onCancel?: () => void }) {
  const cfg = SALES_DOCS[type];
  const { divisions, division } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  // Urban Capital (Dad #848/#850/#852): no division choice, always Urban Capital; the client is the tenant.
  const uc = division?.slug === "urban-capital";
  const fields = DOC_HEADER_FIELDS[type]
    .filter((f) => f.key !== "estimateId" && !(uc && f.key === "divisionId"))
    .map((f) => (uc && f.key === "clientId" ? { ...f, label: "Tenant" } : f))
    .map((f) => (type === "estimate" && f.key === "projectId" ? { ...f, label: "Project name" } : f)) // Dad #1077
    // Rent invoices are issued from Rentals (#842), not typed here; an existing one keeps its true type.
    .map((f) => (type === "invoice" && f.key === "type" && initial.type !== "rent" ? { ...f, options: f.options?.filter((o) => o.value !== "rent") } : f));
  const [values, setValues] = useState<FormValues>(() => {
    const v = toFormValues(DOC_HEADER_FIELDS[type], initial);
    // Inside one division a new document belongs to it (Dad #908/#913: UC and Carlen invoices came out as EQ Technical).
    return division && !v.divisionId ? { ...v, divisionId: String(division.id) } : v;
  });
  const [lines, setLines] = useState<EditLine[]>(() => {
    const l = (initial.lines as ApiLine[] | undefined) ?? [];
    return l.length ? l.map(toEditLine) : cfg.linesTable ? [emptyLine()] : [];
  });
  const [discount, setDiscount] = useState(() => (initial.discountAmount ? formatMoney(Number(initial.discountAmount)) : ""));
  const [vat, setVat] = useState(() => pctText(initial.vatBp));
  const [retention, setRetention] = useState(() => pctText(initial.retentionBp));
  // Inline: Save shows once anything differs from how the draft opened (a saved draft reopens with a new key).
  const current = JSON.stringify([values, lines, discount, vat, retention]);
  const [opened] = useState(current);
  const dirty = current !== opened;
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [newProject, setNewProject] = useState(false);
  const links = (initial.links as Record<string, number> | undefined) ?? {};
  const supplierDoc = cfg.party === "supplier";
  const clientId = supplierDoc ? "" : String(values.clientId ?? "");
  const supplierId = supplierDoc ? String(values.supplierId ?? "") : "";

  const projects = useQuery({
    queryKey: ["client-projects", clientId],
    queryFn: () => api<ProjectOption[]>(`/docs/_/client-projects/${clientId}`),
    enabled: !!clientId,
  });
  const contacts = useQuery({
    queryKey: ["client-contacts", clientId],
    queryFn: () => api<RefOption[]>(`/projects/client-contacts/${clientId}`),
    enabled: !!clientId,
  });
  const supplierOptions = useQuery({
    queryKey: ["supplier-options"],
    queryFn: () => api<RefOption[]>("/suppliers/options"),
    enabled: supplierDoc,
  });
  const supplierContacts = useQuery({
    queryKey: ["supplier-contacts", supplierId],
    queryFn: () => api<RefOption[]>(`/suppliers/${supplierId}/contact-options`),
    enabled: !!supplierId,
  });

  const change = (key: string, v: string | boolean) =>
    setValues((old) => {
      const next = { ...old, [key]: v };
      if (key === "clientId") {
        next.projectId = "";
        next.contactId = "";
      }
      if (key === "supplierId") next.supplierContactId = "";
      if (key === "projectId") {
        const p = projects.data?.find((x) => String(x.id) === v);
        if (p) {
          next.divisionId = String(p.divisionId);
          if (p.contactId && !next.contactId) next.contactId = String(p.contactId);
        }
      }
      return next;
    });

  // Live totals (the Worker computes them again when saving).
  const live = computeTotals({
    lines: lines.map((l) => ({ qtyMilli: 1000, unitPrice: liveTotal(l), discountBp: 0, description: "", unit: "" })),
    discountAmount: cfg.discount ? (parseMoney(discount || "0") ?? 0) : 0,
    vatBp: cfg.discount ? (parsePercent(vat) ?? 0) : 0,
    retentionBp: cfg.retention ? (parsePercent(retention) ?? 0) : 0,
  });
  const cost = lines.reduce((s, l) => s + liveCost(l), 0);
  const currency = String(values.currency || "QAR");

  const save = async () => {
    setError(null);
    let json: Record<string, unknown>;
    try {
      json = fromFormValues(DOC_HEADER_FIELDS[type], values);
      json.lines = cfg.linesTable ? toApiLines(lines) : [];
      const disc = parseMoney(discount || "0");
      if (disc === null || disc < 0) throw new Error("The discount must be an amount, e.g. 500.00.");
      const vatBp = parsePercent(vat);
      if (vatBp === null) throw new Error("VAT must be a percentage, e.g. 5.");
      const retBp = parsePercent(retention);
      if (retBp === null) throw new Error("Retention must be a percentage, e.g. 10.");
      json.discountAmount = cfg.discount ? disc : 0;
      json.vatBp = cfg.discount ? vatBp : 0;
      json.retentionBp = cfg.retention ? retBp : 0;
      if (cfg.linesTable && !(json.lines as unknown[]).length) throw new Error("Add at least one line.");
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    const missing = fields.find((f) => f.required && (json[f.key] === null || json[f.key] === undefined));
    if (missing) {
      setError(`Choose or enter the ${missing.label.toLowerCase()}.`);
      return;
    }
    setSaving(true);
    try {
      if (id) {
        await api(`/docs/${type}/${id}`, { method: "PUT", json });
        await qc.invalidateQueries({ queryKey: ["doc", type] });
        if (!inline) navigate(`${cfg.path}/${id}`);
      } else {
        const r = await api<{ id: number }>(`/docs/${type}`, { method: "POST", json: { ...json, links } });
        navigate(`${cfg.path}/${r.id}`);
      }
      await qc.invalidateQueries({ queryKey: [`docs-${type}`] });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Saving failed. Try again.");
    } finally {
      setSaving(false);
    }
  };

  if (locked) {
    return <ErrorState message="This document is approved or waiting for approval, so it cannot be edited. Open it and use “New revision”." />;
  }

  const projectLabel = (p: ProjectOption) => `${p.code} - ${p.description}`;
  return (
    <div className={inline ? "space-y-3" : "mx-auto max-w-6xl space-y-3 pb-20"}>
      <Card>
        <CardHeader icon={DOC_ICONS[type]} title={title ?? `New ${cfg.label.toLowerCase()}`} />
        {typeof initial.sourceLabel === "string" && <p className="px-4 pb-2 text-sm text-muted">From {initial.sourceLabel}.</p>}
        <div className="px-4 pb-4">
          <EntityFields
            fields={fields}
            values={values}
            onChange={change}
            idPrefix="doc"
            // Short fields three per row, so more of the document fits on one screen (Dad #1019).
            // Estimate: Project (3rd) spans two rows so Payment terms and Delivery sit under Division and Client (Dad #1047).
            gridClassName={`lg:grid-cols-3 lg:[&>[data-wide]]:col-span-3${type === "estimate" && !uc ? " lg:[&>:nth-child(3)]:row-span-2" : ""}`}
            refOptions={{
              // Dad #1134: with one company selected, its documents can only be in that company (or stay where they were).
              divisionId: divisions.filter((d) => !division || d.id === division.id || String(d.id) === String(values.divisionId)).map((d) => ({ value: d.id, label: d.name })),
              contactId: contacts.data ?? [],
              supplierId: supplierOptions.data ?? [],
              supplierContactId: supplierContacts.data ?? [],
            }}
            // No note under Project on an estimate: its box shows the name on two lines instead (Dad #1077).
            hints={type === "estimate" ? {} : { projectId: "Every document belongs to a project (e.g. 10357-4 - AMC VENDOME 2026)." }}
            disabled={{ clientId: !!id && Number(initial.revision) > 0 }}
            custom={{
              clientId: (value, set) => (
                <ClientPicker
                  id="doc-clientId"
                  value={value}
                  initialLabel={initial.clientLabel as string | undefined}
                  disabled={!!id && Number(initial.revision) > 0}
                  onChange={(v) => set(v)}
                />
              ),
              projectId: (value, set) =>
                supplierDoc ? (
                  <ProjectPicker
                    id="doc-projectId"
                    value={value}
                    initialLabel={initial.projectLabel as string | undefined}
                    onChange={(v, row) => {
                      set(v);
                      if (row) change("divisionId", String(row.divisionId));
                    }}
                  />
                ) : (
                  <div className="flex gap-2">
                    {/* Estimate: the chosen name wraps onto two lines; the real select sits invisible on top (Dad #1077). */}
                    <div className={type === "estimate" ? "group relative min-w-0 flex-1" : "contents"}>
                    {type === "estimate" && (
                      <div aria-hidden className={`line-clamp-2 min-h-14 w-full rounded border border-line bg-white px-2.5 py-1.5 pe-7 text-sm group-focus-within:border-info group-focus-within:ring-1 group-focus-within:ring-info ${clientId ? "text-ink" : "bg-canvas text-muted"}`}>
                        {(() => {
                          const p = projects.data?.find((x) => String(x.id) === value);
                          return p ? projectLabel(p) : clientId ? "Choose…" : uc ? "Choose the tenant first" : "Choose the client first";
                        })()}
                      </div>
                    )}
                    <Select
                      className={type === "estimate" ? "absolute inset-0 h-full cursor-pointer opacity-0 focus-visible:outline-none!" : undefined}
                      value={value}
                      onChange={(e) => set(e.target.value)}
                      disabled={!clientId}
                      data-testid="doc-projectId"
                      id="doc-projectId"
                    >
                      <option value="">
                        {clientId ? "Choose…" : uc ? "Choose the tenant first" : "Choose the client first"}
                      </option>
                      {projects.data?.filter((p) => !division || p.divisionId === division.id || String(p.id) === value).map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {projectLabel(p)}
                          {p.status === "completed" ? " (completed)" : ""}
                        </option>
                      ))}
                    </Select>
                    </div>
                    <Button
                      type="button"
                      disabled={!clientId}
                      onClick={() => setNewProject(true)}
                      title="New project for this client"
                    >
                      <Plus />
                    </Button>
                  </div>
                ),
            }}
          />
        </div>
      </Card>

      {cfg.linesTable && (
        <Card>
          <CardHeader title={cfg.prices ? "Lines" : "Items delivered"} />
          <div className="px-4 pb-4">
            <LineGrid lines={lines} onChange={setLines} prices={cfg.prices} currency={currency} />
          </div>
        </Card>
      )}

      {cfg.prices && cfg.linesTable && (
        <Card>
          <div className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between">
            {cfg.lineCost ? (
              <div className="rounded bg-[#fffbea] px-3 py-2 text-sm">
                <p className="text-xs font-medium text-ink-2">Internal (never printed)</p>
                <p>
                  Cost {formatMoney(cost)} · Margin {formatMoney(live.net - cost)}
                  {marginBp(live.net, cost) !== null && ` (${formatPercent(marginBp(live.net, cost))})`}
                </p>
              </div>
            ) : (
              <span />
            )}
            <dl className="grid w-full grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5 sm:w-96">
              <dt className="text-muted">Subtotal</dt>
              <dd className="text-end tabular-nums">{formatMoney(live.subtotal)}</dd>
              <dt>
                <label htmlFor="doc-discount" className="text-muted">
                  Discount ({currency})
                </label>
              </dt>
              <dd>
                <Input id="doc-discount" value={discount} onChange={(e) => setDiscount(e.target.value)} onBlur={(e) => setDiscount(tidyMoney(e.target.value))} placeholder="0.00" inputMode="decimal" className="w-36 text-end" />
              </dd>
              {cfg.retention && (
                <>
                  <dt>
                    <label htmlFor="doc-retention" className="text-muted">
                      Retention % {live.retentionAmount ? `(−${formatMoney(live.retentionAmount)})` : ""}
                    </label>
                  </dt>
                  <dd>
                    <Input id="doc-retention" value={retention} onChange={(e) => setRetention(e.target.value)} placeholder="0" inputMode="decimal" className="w-36 text-end" />
                  </dd>
                </>
              )}
              <dt>
                <label htmlFor="doc-vat" className="text-muted">
                  VAT % {live.vatAmount ? `(+${formatMoney(live.vatAmount)})` : ""}
                </label>
              </dt>
              <dd>
                <Input id="doc-vat" value={vat} onChange={(e) => setVat(e.target.value)} placeholder="0" inputMode="decimal" className="w-36 text-end" />
              </dd>
              <dt className="border-t border-line pt-1.5 font-semibold">TOTAL {currency}</dt>
              <dd className="border-t border-line pt-1.5 text-end text-lg font-semibold tabular-nums" data-testid="doc-total">
                {formatMoney(live.total)}
              </dd>
            </dl>
          </div>
        </Card>
      )}

      {(!inline || dirty || error) && (
        <div className="sticky bottom-0 z-20 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-[var(--radius-card)] sm:border">
          <div className="me-auto min-w-0 flex-1">
            <ErrorBox message={error} />
          </div>
          <Button onClick={() => (inline ? onCancel?.() : navigate(-1))}>Cancel</Button>
          <Button variant="brand" onClick={save} disabled={saving} data-testid="doc-save">
            {saving ? "Saving…" : "Save draft"}
          </Button>
        </div>
      )}

      {newProject && (
        <ProjectFormDialog
          preset={{ clientId: Number(clientId), clientLabel: (initial.clientLabel as string) ?? "", divisionId: Number(values.divisionId) || null }}
          onClose={() => setNewProject(false)}
          onCreated={async (pid) => {
            await qc.invalidateQueries({ queryKey: ["client-projects", clientId] });
            await projects.refetch();
            setValues((v) => ({ ...v, projectId: String(pid) }));
          }}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record page
// ---------------------------------------------------------------------------

const STAGES: Record<SalesDocType, { key: string; label: string }[]> = {
  estimate: [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
    { key: "sent", label: "Sent" },
    { key: "accepted", label: "Accepted" },
  ],
  client_po: [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
  ],
  invoice: [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
    { key: "partially_paid", label: "Partially paid" },
    { key: "paid", label: "Paid" },
  ],
  delivery_note: [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
  ],
  rfq: [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
    { key: "replied", label: "Replied" },
  ],
  supplier_po: [
    { key: "draft", label: "Draft" },
    { key: "submitted", label: "Submitted" },
    { key: "approved", label: "Approved" },
    { key: "partially_received", label: "Partially received" },
    { key: "received", label: "Received" },
  ],
};

function ActionDialog({ title, label, required, onConfirm, onClose, variant = "brand", noComment }: { title: string; label: string; required?: boolean; onConfirm: (comment: string) => Promise<void>; onClose: () => void; variant?: "brand" | "danger"; noComment?: boolean }) {
  const [comment, setComment] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={title}
      footer={
        <>
          {/* "Back", not "Cancel", beside "Cancel document" / "Delete" (Dad #1279). */}
          <Button onClick={onClose}>Back</Button>
          <Button
            variant={variant}
            disabled={busy || (required && !comment.trim())}
            data-testid="action-confirm"
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await onConfirm(comment);
                onClose();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {label}
          </Button>
        </>
      }
    >
      {!noComment && (
        <Field label={required ? "Reason" : "Comment (optional)"} htmlFor="action-comment" required={required}>
          <Textarea id="action-comment" value={comment} onChange={(e) => setComment(e.target.value)} autoFocus data-testid="action-comment" />
        </Field>
      )}
      <div className="mt-3">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

/** Choose invoice type (and % for advance / progress) before creating an invoice from an estimate or PO. */
function InvoiceFromDialog({ source, sourceId, onClose }: { source: SalesDocType; sourceId: number; onClose: () => void }) {
  const navigate = useNavigate();
  const [kind, setKind] = useState("final");
  const [pct, setPct] = useState("");
  const bp = parsePercent(pct);
  const needsPct = kind === "advance" || kind === "progress";
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title="Create invoice"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="brand"
            data-testid="invoice-from-go"
            disabled={needsPct && (!bp || bp > 10000)}
            onClick={() => navigate(`/invoices/new?source=${source}&sourceId=${sourceId}&invoiceType=${kind}${needsPct ? `&percentBp=${bp}` : ""}`)}
          >
            Continue
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Invoice type" htmlFor="inv-type">
          <Select id="inv-type" value={kind} onChange={(e) => setKind(e.target.value)} data-testid="invoice-from-type">
            {INVOICE_TYPES.filter((t) => t.value !== "amc" && t.value !== "rent").map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </Select>
        </Field>
        {needsPct && (
          <Field label="Percentage to invoice" htmlFor="inv-pct" required hint="e.g. 30 for a 30% advance">
            <Input id="inv-pct" value={pct} onChange={(e) => setPct(e.target.value)} inputMode="decimal" placeholder="30" autoFocus data-testid="invoice-from-pct" />
          </Field>
        )}
      </FormGrid>
      <p className="mt-3 text-sm text-muted">
        {kind === "final" ? "All lines are copied. Advance and progress invoices already issued are deducted automatically." : "One line with the percentage of the order value is created. You can change it before saving."}
      </p>
    </Modal>
  );
}

/** The supplier's answer to an RFQ: price and lead time per line. */
function RfqReplyDialog({
  doc,
  lines,
  onClose,
  onDone,
}: {
  doc: DocDetail["doc"];
  lines: DocDetail["lines"];
  onClose: () => void;
  onDone: () => void;
}) {
  const [date, setDate] = useState(
    String(doc.reply_received_date ?? todayInQatar()),
  );
  const [ref, setRef] = useState(String(doc.reply_reference ?? ""));
  const [prices, setPrices] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      lines.map((l) => [
        l.id,
        l.quotedUnitPrice === null || l.quotedUnitPrice === undefined
          ? ""
          : formatMoney(Number(l.quotedUnitPrice)),
      ]),
    ),
  );
  const [lead, setLead] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      lines.map((l) => [l.id, String(l.quotedLeadTime ?? "")]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(null);
    const out = [];
    for (const l of lines) {
      const t = prices[l.id]?.trim() ?? "";
      const v = t ? parseMoney(t) : null;
      if (t && (v === null || v < 0))
        return setError(
          `Line ${l.position ?? ""}: the price must be an amount, e.g. 950.00.`,
        );
      out.push({
        id: l.id,
        quotedUnitPrice: v,
        quotedLeadTime: lead[l.id]?.trim() || null,
      });
    }
    setBusy(true);
    try {
      await api(`/docs/rfq/${doc.id}/reply`, {
        method: "POST",
        json: {
          replyReceivedDate: date,
          replyReference: ref.trim() || null,
          lines: out,
        },
      });
      onDone();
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
      title="Supplier's reply"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="brand"
            onClick={() => void save()}
            disabled={busy}
            data-testid="reply-save"
          >
            Save reply
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Reply date" htmlFor="rp-date" required>
          <Input
            id="rp-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Supplier's offer number" htmlFor="rp-ref">
          <Input
            id="rp-ref"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
          />
        </Field>
      </FormGrid>
      <table className="mt-3 w-full text-sm">
        <thead className="text-xs text-ink-2">
          <tr>
            <th className="py-1 text-start">Item</th>
            <th className="py-1 text-end">Qty</th>
            <th className="py-1 text-end">Unit price {doc.currency}</th>
            <th className="py-1 text-start ps-2">Lead time</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l, i) => (
            <tr key={l.id} className="border-t border-line-soft">
              <td className="py-1 pe-2">
                {l.code ? <span className="font-medium">{l.code} </span> : null}
                {l.description.split("\n")[0]}
              </td>
              <td className="py-1 text-end tabular-nums">
                {formatQty(l.qtyMilli)}
              </td>
              <td className="py-1 ps-2">
                <Input
                  value={prices[l.id] ?? ""}
                  onChange={(e) =>
                    setPrices({ ...prices, [l.id]: e.target.value })
                  }
                  onBlur={(e) => setPrices({ ...prices, [l.id]: tidyMoney(e.target.value) })}
                  inputMode="decimal"
                  placeholder="no offer"
                  className="w-28 text-end"
                  aria-label={`Price line ${i + 1}`}
                  data-testid={`reply-price-${i}`}
                />
              </td>
              <td className="py-1 ps-2">
                <Input
                  value={lead[l.id] ?? ""}
                  onChange={(e) => setLead({ ...lead, [l.id]: e.target.value })}
                  placeholder="e.g. 2 weeks"
                  className="w-28"
                  aria-label={`Lead time line ${i + 1}`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-xs text-muted">
        Leave the price empty for items the supplier did not quote. The
        supplier's offer can be attached under Files.
      </p>
      <ErrorBox message={error} />
    </Modal>
  );
}

/** Goods arriving on a supplier PO: quantity per line (partial deliveries allowed); products go into stock. */
function ReceiveGoodsDialog({
  docId,
  lines,
  onClose,
  onDone,
}: {
  docId: number;
  lines: DocDetail["lines"];
  onClose: () => void;
  onDone: () => void;
}) {
  const open = lines.filter(
    (l) => l.qtyMilli - Number(l.receivedQtyMilli ?? 0) > 0,
  );
  const [date, setDate] = useState(todayInQatar());
  const [by, setBy] = useState("");
  const [qty, setQty] = useState<Record<number, string>>(() =>
    Object.fromEntries(
      open.map((l) => [
        l.id,
        formatQty(l.qtyMilli - Number(l.receivedQtyMilli ?? 0)),
      ]),
    ),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setError(null);
    const out = [];
    for (const l of open) {
      const t = qty[l.id]?.trim() ?? "";
      const v = t ? parseQty(t) : 0;
      if (v === null || v < 0)
        return setError("Quantities must be numbers, e.g. 2 or 2.5.");
      out.push({ id: l.id, qtyMilli: v });
    }
    setBusy(true);
    try {
      await api(`/docs/supplier_po/${docId}/receive`, {
        method: "POST",
        json: { receiptDate: date, receivedBy: by.trim() || null, lines: out },
      });
      onDone();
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
      title="Receive goods"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="brand"
            onClick={() => void save()}
            disabled={busy}
            data-testid="receive-save"
          >
            Receive
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Date received" htmlFor="gr-date" required>
          <Input
            id="gr-date"
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
          />
        </Field>
        <Field label="Received by" htmlFor="gr-by">
          <Input
            id="gr-by"
            value={by}
            onChange={(e) => setBy(e.target.value)}
          />
        </Field>
      </FormGrid>
      <table className="mt-3 w-full text-sm">
        <thead className="text-xs text-ink-2">
          <tr>
            <th className="py-1 text-start">Item</th>
            <th className="py-1 text-end">Still to receive</th>
            <th className="py-1 text-end">Received now</th>
          </tr>
        </thead>
        <tbody>
          {open.map((l, i) => (
            <tr key={l.id} className="border-t border-line-soft">
              <td className="py-1 pe-2">
                {l.code ? <span className="font-medium">{l.code} </span> : null}
                {l.description.split("\n")[0]}
                {!l.productId && (
                  <span className="block text-xs text-muted">
                    Not a product: no stock change
                  </span>
                )}
              </td>
              <td className="py-1 text-end tabular-nums">
                {formatQty(l.qtyMilli - Number(l.receivedQtyMilli ?? 0))}{" "}
                {l.unit}
              </td>
              <td className="py-1 ps-2 text-end">
                <Input
                  value={qty[l.id] ?? ""}
                  onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })}
                  inputMode="decimal"
                  className="ms-auto w-24 text-end"
                  aria-label={`Quantity received line ${i + 1}`}
                  data-testid={`receive-qty-${i}`}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <ErrorBox message={error} />
    </Modal>
  );
}

function RevisionCompare({
  type,
  a,
  b,
  onClose,
}: {
  type: SalesDocType;
  a: number;
  b: number;
  onClose: () => void;
}) {
  const qa = useQuery({
    queryKey: ["doc", type, String(a)],
    queryFn: () => api<DocDetail>(`/docs/${type}/${a}`),
  });
  const qb = useQuery({
    queryKey: ["doc", type, String(b)],
    queryFn: () => api<DocDetail>(`/docs/${type}/${b}`),
  });
  const cols = [qa.data, qb.data];
  const key = (l: ApiLine) => `${l.code ?? ""}|${l.description}`;
  return (
    <Modal open onOpenChange={(v) => !v && onClose()} title="Compare revisions">
      {!qa.data || !qb.data ? (
        <Spinner />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          {cols.map((d, i) => {
            const other = cols[1 - i]!;
            const otherLines = new Map(other.lines.map((l) => [key(l), l]));
            return (
              <div key={d!.doc.id} className="min-w-0">
                <p className="font-semibold">
                  REV. {d!.doc.revision} · <StatusPill status={d!.doc.status} />
                </p>
                <p className="text-sm text-muted">
                  {formatAppDate(d!.doc.doc_date as string)} · Total {d!.doc.currency} {formatMoney(d!.doc.total)}
                </p>
                <ul className="mt-2 divide-y divide-line-soft text-sm">
                  {d!.lines.map((l) => {
                    const o = otherLines.get(key(l));
                    const changed = !o || o.qtyMilli !== l.qtyMilli || o.unitPrice !== l.unitPrice || o.discountBp !== l.discountBp;
                    return (
                      <li key={l.id} className={`py-1.5 ${changed ? "bg-[#fff4cc]" : ""}`}>
                        <span className="font-medium">{l.code}</span> {l.description.split("\n")[0]}
                        <span className="block text-xs text-muted">
                          {formatQty(l.qtyMilli)} {l.unit} × {formatMoney(l.unitPrice)} = {formatMoney(l.lineTotal)}
                          {!o && " · not in the other revision"}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}

/** On-screen preview of the PDF (SPEC §7 "Document preview"), with download and a secure share link. */
interface EmailDraft {
  contacts: { id: number; title: string | null; name: string; email: string }[];
  to: string[];
  from: string | null;
  subject: string;
  body: string;
  canSend: boolean;
}

/** A file as base64 (no data: prefix), for the JSON email request. */
const blobBase64 = (b: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => fail(r.error);
    r.readAsDataURL(b);
  });

const splitAddresses = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);

/** Send by email: recipients from the client's contacts, template text, secure link added on send. */
export function EmailDialog({ type, docId, onClose, onSent }: { type: SalesDocType | "letter"; docId: number; onClose: () => void; onSent: () => void }) {
  const q = useQuery({ queryKey: ["email-draft", type, docId], queryFn: () => api<EmailDraft>(`/docs/${type}/${docId}/email-draft`), staleTime: 0 });
  const [to, setTo] = useState<string | null>(null);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState<string | null>(null);
  const [body, setBody] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const draft = q.data;
  const toValue = to ?? draft?.to.join(", ") ?? "";
  const toggle = (addr: string) => {
    const list = splitAddresses(toValue);
    setTo((list.includes(addr) ? list.filter((x) => x !== addr) : [...list, addr]).join(", "));
  };
  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      // The PDF goes with the email as a file (Dad #594): attached when sent from here, downloaded for the email app.
      const pdf = type === "letter" ? await (await loadChunk(() => import("@/pdf/letter"))).openLetterPdf(docId) : await (await loadChunk(() => import("@/pdf/open"))).openDocumentPdf(type, docId);
      const attachment = draft?.canSend ? { fileName: pdf.fileName, base64: await blobBase64(await (await fetch(pdf.url)).blob()) } : undefined;
      const r = await api<{ status: string; url: string; mailto: string | null }>(`/docs/${type}/${docId}/email`, {
        method: "POST",
        json: { to: splitAddresses(toValue), cc: splitAddresses(cc), subject: subject ?? draft?.subject ?? "", body: body ?? draft?.body ?? "", attachment },
      });
      onSent();
      if (r.mailto) {
        const a = document.createElement("a");
        a.href = pdf.url;
        a.download = pdf.fileName;
        a.click();
        window.location.href = r.mailto;
        setDone(`Your email app opened with the message ready. The PDF (${pdf.fileName}) is in your Downloads: drag it into the email, then press Send there.`);
      } else setDone(r.status === "sent" ? "Email sent with the PDF attached." : "The email could not be sent. It is noted on this document.");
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
      title="Send by email"
      footer={
        done ? (
          <Button variant="brand" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button onClick={onClose}>Cancel</Button>
            <Button variant="brand" onClick={() => void send()} disabled={busy || !draft || !toValue.trim()} data-testid="email-send">
              <Send /> {draft?.canSend ? "Send" : "Open in my email app"}
            </Button>
          </>
        )
      }
    >
      {q.isLoading ? (
        <Spinner />
      ) : q.isError || !draft ? (
        <ErrorBox message={(q.error as Error | null)?.message ?? "The email could not be prepared."} />
      ) : done ? (
        <p data-testid="email-done">{done}</p>
      ) : (
        <div className="space-y-3">
          {draft.contacts.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {draft.contacts.map((c) => {
                const on = splitAddresses(toValue).includes(c.email);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggle(c.email)}
                    aria-pressed={on}
                    className={`rounded-full border px-3 py-1 text-sm ${on ? "border-[var(--div-primary)] bg-[var(--div-primary)] text-[var(--div-on-primary)]" : "border-line hover:bg-hover"}`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          )}
          <Field label="To" htmlFor="em-to" required hint="Separate addresses with a comma.">
            <Input id="em-to" value={toValue} onChange={(e) => setTo(e.target.value)} data-testid="email-to" />
          </Field>
          <Field label="Cc" htmlFor="em-cc">
            <Input id="em-cc" value={cc} onChange={(e) => setCc(e.target.value)} />
          </Field>
          <Field label="Subject" htmlFor="em-subject" required>
            <Input id="em-subject" value={subject ?? draft.subject} onChange={(e) => setSubject(e.target.value)} />
          </Field>
          <Field label="Message" htmlFor="em-body" hint={draft.canSend ? "The PDF is attached. Lines with {link} are left out." : "{link} becomes the secure link to the PDF, valid 60 days."}>
            <Textarea id="em-body" rows={11} value={body ?? draft.body} onChange={(e) => setBody(e.target.value)} />
          </Field>
          {!draft.canSend && (
            <p className="rounded bg-canvas px-3 py-2 text-sm text-muted">
              Direct sending is not set up yet, so the message opens in your own email app and the PDF is downloaded for you to attach. The secure link is also inside, and the email is noted on this document.
            </p>
          )}
          <ErrorBox message={error} />
        </div>
      )}
    </Modal>
  );
}

export function PdfPreview({ url, fileName, shareable, type, docId, onClose }: { url: string; fileName: string; shareable: boolean; type: SalesDocType | "letter"; docId: number; onClose: () => void }) {
  const [link, setLink] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const share = async () => {
    setMsg(null);
    try {
      const r = await api<{ url: string; expiresAt: number }>(`/links`, { method: "POST", json: { docType: type, docId } });
      setLink(r.url);
      try {
        await navigator.clipboard.writeText(r.url);
        setMsg(`Link copied. It works until ${formatAppDate(r.expiresAt)}.`);
      } catch {
        setMsg(`Link valid until ${formatAppDate(r.expiresAt)}.`);
      }
    } catch (e) {
      setMsg((e as Error).message);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={fileName}
      footer={
        <>
          {shareable && (
            <Button onClick={() => void share()} data-testid="pdf-share">
              <Copy /> Copy secure link
            </Button>
          )}
          <Button asChild variant="brand">
            <a href={url} download={fileName} data-testid="pdf-download">
              <FileDown /> Download PDF
            </a>
          </Button>
        </>
      }
    >
      {msg && (
        <p className="mb-2 text-sm" role="status">
          {msg} {link && <span className="break-all text-muted">{link}</span>}
        </p>
      )}
      <iframe src={url} title={fileName} className="h-[70vh] w-full rounded border border-line" data-testid="pdf-frame" />
    </Modal>
  );
}

export function DocRecordPage({ type }: { type: SalesDocType }) {
  const cfg = SALES_DOCS[type];
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [dialog, setDialog] = useState<null | { action: string; title: string; label: string; required?: boolean; destructive?: boolean }>(null);
  const [invoiceFrom, setInvoiceFrom] = useState(false);
  const [compare, setCompare] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfView, setPdfView] = useState<{ url: string; fileName: string } | null>(null);
  const [emailing, setEmailing] = useState(false);
  const [replying, setReplying] = useState(false);
  const [receiving, setReceiving] = useState(false);
  const [costSheet, setCostSheet] = useState(false);
  const { user: me } = useSession();
  const q = useQuery({
    queryKey: ["doc", type, id],
    queryFn: () => api<DocDetail>(`/docs/${type}/${id}`),
  });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This document could not be loaded."} onRetry={() => q.refetch()} />;
  const data = q.data;
  const d = data.doc;
  const label = docLabel(d);
  const approved = APPROVED_STATUSES.includes(d.status);
  const latest = !!d.is_latest_revision;
  const editable = EDITABLE_STATUSES.includes(d.status) && data.canEdit;

  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["doc", type] });
    await qc.invalidateQueries({ queryKey: [`docs-${type}`] });
    await qc.invalidateQueries({ queryKey: ["notifications-count"] });
    await qc.invalidateQueries({ queryKey: ["approvals"] });
  };
  const act = async (action: string, comment?: string) => {
    await api(`/docs/${type}/${d.id}/action`, { method: "POST", json: { action, comment: comment || null } });
    await refresh();
  };
  const quick = async (action: string) => {
    setBusy(true);
    setError(null);
    try {
      await act(action);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const revise = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: number }>(`/docs/${type}/${d.id}/revise`, { method: "POST" });
      await refresh();
      navigate(`${cfg.path}/${r.id}/edit`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const openPdf = async () => {
    setPdfBusy(true);
    setError(null);
    try {
      const { openDocumentPdf } = await loadChunk(() => import("@/pdf/open"));
      setPdfView(await openDocumentPdf(type, d.id));
    } catch (e) {
      setError((e as Error).message || "The PDF could not be made.");
    } finally {
      setPdfBusy(false);
    }
  };

  const P = PARTY[cfg.party];
  const payStatus =
    d.status !== "approved"
      ? d.status
      : type === "invoice"
        ? Number(d.balance) <= 0
          ? "paid"
          : Number(d.amount_paid) > 0
            ? "partially_paid"
            : "approved"
        : type === "rfq" && d.reply_received_date
          ? "replied"
          : type === "supplier_po" && d.receipt_status !== "not_received"
            ? String(d.receipt_status)
            : d.status;
  const offPath = ["rejected", "cancelled", "lost"].includes(d.status)
    ? { label: statusLabel(d.status) }
    : undefined;
  const actions: ReactNode[] = [];
  const btn = (key: string, node: ReactNode, onClick: () => void, variant: "brand" | "neutral" | "danger" = "neutral") =>
    actions.push(
      <Button key={key} variant={variant} onClick={onClick} disabled={busy} data-testid={`doc-${key}`}>
        {node}
      </Button>,
    );
  if (editable) {
    btn("submit", <><Send /> Submit for approval</>, () => void quick("submit"), data.canApprove ? "neutral" : "brand");
    if (data.canApprove) btn("approve-now", <><Check /> Approve now</>, () => void quick("approve_now"), "brand");
  }
  if (d.status === "submitted") {
    if (data.canApprove) {
      btn("approve", <><Check /> Approve</>, () => setDialog({ action: "approve", title: `Approve ${label}?`, label: "Approve" }), "brand");
      btn("reject", <><X /> Reject</>, () => setDialog({ action: "reject", title: `Reject ${label}`, label: "Reject", required: true, destructive: true }), "danger");
    }
    if (data.canEdit) btn("recall", <><Undo2 /> Recall</>, () => void quick("recall"));
  }
  if (type !== "client_po" && (approved || d.status === "submitted" || EDITABLE_STATUSES.includes(d.status))) {
    btn("pdf", <><FileDown /> {pdfBusy ? "Preparing…" : "PDF"}</>, () => void openPdf());
  }
  if (approved && latest) btn("email", <><Mail /> Email</>, () => setEmailing(true));
  if (approved && latest && data.canEdit) {
    if (type === "estimate") {
      if (d.status === "approved") btn("mark-sent", <><Send /> Mark as sent</>, () => void quick("mark_sent"));
      if (d.status !== "accepted" && d.status !== "lost") {
        btn("record-po", <><ClipboardList /> Record client PO</>, () => navigate(`/client-pos/new?source=estimate&sourceId=${d.id}`), "brand");
        btn("lose", <>Lost</>, () => setDialog({ action: "lose", title: `Mark ${label} as lost`, label: "Mark as lost", required: true, destructive: true }));
      }
      if (d.status === "lost" || d.status === "accepted")
        btn("reopen", <>Reopen</>, () => void quick("reopen"));
      btn(
        "invoice",
        <>
          <Receipt /> Create invoice
        </>,
        () => setInvoiceFrom(true),
      );
      btn(
        "rfq",
        <>
          <FileQuestion /> Ask a supplier (RFQ)
        </>,
        () => navigate(`/rfqs/new?source=estimate&sourceId=${d.id}`),
      );
    }
    if (type === "rfq") {
      btn(
        "reply",
        <>
          <Pencil />{" "}
          {d.reply_received_date ? "Change the reply" : "Record reply"}
        </>,
        () => setReplying(true),
        d.reply_received_date ? "neutral" : "brand",
      );
      if (d.reply_received_date)
        btn(
          "make-po",
          <>
            <ShoppingCart /> Create supplier PO
          </>,
          () => navigate(`/supplier-pos/new?source=rfq&sourceId=${d.id}`),
          "brand",
        );
    }
    if (type === "supplier_po" && d.status === "approved") {
      if (d.receipt_status !== "received")
        btn(
          "receive",
          <>
            <PackageCheck /> Receive goods
          </>,
          () => setReceiving(true),
          "brand",
        );
      btn(
        "expense",
        <>
          <Wallet /> Record payment / expense
        </>,
        () => navigate(`/expenses/new?supplierPoId=${d.id}`),
      );
    }
    if (type === "client_po") {
      btn("invoice", <><Receipt /> Create invoice</>, () => setInvoiceFrom(true), "brand");
      btn("dn", <><Truck /> Delivery note</>, () => navigate(`/delivery-notes/new?source=client_po&sourceId=${d.id}`));
    }
    if (type === "invoice") {
      if (Number(d.balance) > 0) btn("payment", <><Wallet /> Record payment</>, () => navigate(`/payments/new?clientId=${d.client_id}&invoiceId=${d.id}`), "brand");
      btn("dn", <><Truck /> Delivery note</>, () => navigate(`/delivery-notes/new?source=invoice&sourceId=${d.id}`));
    }
    btn("revise", <><FilePen /> New revision</>, () => void revise());
  }
  if (latest && d.status !== "cancelled" && (data.canEdit || data.canApprove) && (!approved || data.canApprove)) {
    // Dad #1279: a draft that never had a number is deleted for good; numbered documents are cancelled (kept, number used). Both in red.
    if (EDITABLE_STATUSES.includes(d.status) && !d.number && !Number(d.revision) && data.canEdit) {
      // Dad #1557: just the red word DELETE, like the lists' row delete.
      actions.push(
        <Button key="delete" variant="link" className="font-semibold text-danger" disabled={busy} data-testid="doc-delete" onClick={() => setDialog({ action: "delete", title: `Delete ${label}? This cannot be undone.`, label: "Delete", destructive: true })}>
          DELETE
        </Button>,
      );
    } else btn("cancel", <span className="inline-flex items-center gap-1 text-danger"><Ban /> Cancel</span>, () => setDialog({ action: "cancel", title: `Cancel ${label}?`, label: "Cancel document", destructive: true }));
  }
  if (type !== "delivery_note" && data.canEdit) {
    btn("copy", <><Copy /> Copy</>, () => navigate(`${cfg.path}/new?copyOf=${d.id}`));
  }
  // Dad #1372, #1465: Cost sheet button on a second line, under Copy; Super Admin only.
  if (type === "estimate" && me?.isSuperAdmin) {
    actions.push(<div key="cost-break" className="hidden basis-full sm:block" />);
    actions.push(
      <Button key="cost-sheet" className="sm:ms-auto" onClick={() => setCostSheet(true)} data-testid="doc-cost-sheet">
        <FileSpreadsheet /> Cost sheet
      </Button>,
    );
  }

  const lines = data.lines;
  const cost = lines.reduce((s, l) => s + Math.round((l.qtyMilli * (l.unitCost ?? 0)) / 1000), 0);
  const net = d.subtotal - d.discount_amount;
  const contact = d.contact_name ? `${d.contact_title ?? ""} ${d.contact_name}`.trim() : null;
  const cur = d.currency;
  const rel = data.related;
  const docLink = (path: string, r: Record<string, unknown>, extra?: ReactNode) => (
    <Link to={`${path}/${r.id}`} className="flex items-center justify-between gap-2 hover:underline">
      <span>
        <span className="font-medium text-info">{docLabel(r as { number: string | null; revision: number; id: number })}</span>
        {extra}
      </span>
      <StatusPill status={String(r.status)} />
    </Link>
  );

  return (
    <RecordLayout
      stack={editable && Boolean(cfg.linesTable)}
      header={
        <HighlightsPanel
          icon={DOC_ICONS[type]}
          objectLabel={`${cfg.label} · ${d.division_name}${latest ? "" : " · old revision"}`}
          title={<span data-testid="doc-title">{`${cfg.label} ${label}`}</span>}
          actions={<>{actions}</>}
          fields={[
            {
              label: P.label,
              value: (
                <Link
                  to={`${P.path}/${d.party_id}`}
                  className="text-info hover:underline"
                >{`${d.client_code} · ${d.client_name}`}</Link>
              ),
            },
            {
              label: "Project",
              value: d.project_code ? (
                <Link
                  to={`/projects/${d.project_id}`}
                  className="text-info hover:underline"
                >{`${d.project_code} - ${d.project_name}`}</Link>
              ) : null,
            },
            { label: "Date", value: formatAppDate(d.doc_date as string) },
            ...(cfg.prices ? [{ label: "Total", value: <span className="font-semibold">{`${cur} ${formatMoney(d.total)}`}</span> }] : []),
            ...(type === "invoice" && d.status === "approved" ? [{ label: "Balance", value: <span className={Number(d.balance) > 0 ? "font-semibold text-danger" : "text-success"}>{`${cur} ${formatMoney(Number(d.balance))}`}</span> }] : []),
            { label: "Status", value: <StatusPill status={d.status} /> },
          ]}
        />
      }
      path={<PathBar stages={STAGES[type]} current={payStatus} offPath={offPath} />}
      main={
        <>
          {error && <ErrorBox message={error} />}
          {d.status === "rejected" && d.rejection_comment && (
            <p role="status" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2">
              <strong>Rejected by {String(d.rejected_by_name ?? "approver")}:</strong> {d.rejection_comment}. Edit the draft and submit it again.
            </p>
          )}
          {d.status === "submitted" && (
            <p role="status" className="rounded border border-info/30 bg-[#d8e6fe] px-3 py-2">
              Waiting for approval (submitted by {String(d.submitted_by_name ?? "—")} on {formatAppDateTime(Number(d.submitted_at))}).
            </p>
          )}
          {!latest && (
            <p role="status" className="rounded border border-warning/30 bg-[#fbe3b6] px-3 py-2">
              This is an old revision, kept for reference.{" "}
              <Link className="text-info underline" to={`${cfg.path}/${data.revisions.find((r) => r.isLatest)?.id}`}>
                Open the latest revision
              </Link>
            </p>
          )}
          {/* Drafts open editable in place, no Edit button (Dad #1010). */}
          {editable && <InlineDocEditor type={type} d={data} />}
          {!editable && <DetailsSection
            fields={[
              { label: "Number", value: d.number ? `${d.number} · REV. ${d.revision}` : "Given at approval" },
              { label: "Division", value: d.division_name },
              { label: "Attention", value: contact },
              { label: "Currency", value: cur },
              { label: "Object", value: (d.subject as string) || (d.project_code ? `${d.project_code} - ${d.project_name}` : null), wide: true },
              ...(type === "estimate"
                ? [
                    { label: "Valid until", value: formatAppDate(d.valid_until as string) || null },
                    { label: "Delivery", value: d.delivery_terms as string },
                    ...(d.lost_reason ? [{ label: "Lost because", value: d.lost_reason as string, wide: true }] : []),
                  ]
                : []),
              ...(type === "client_po" ? [{ label: "Client's PO number", value: d.client_po_number as string }, { label: "Client's PO date", value: formatAppDate(d.client_po_date as string) || null }] : []),
              ...(type === "invoice"
                ? [
                    { label: "Invoice type", value: invoiceTypeLabel(String(d.type)) },
                    { label: "Due date", value: formatAppDate(d.due_date as string) || null },
                    { label: "Paid", value: `${cur} ${formatMoney(Number(d.amount_paid))}` },
                    { label: "Retention held", value: Number(d.retention_amount) ? `${cur} ${formatMoney(Number(d.retention_amount) - Number(d.retention_released))}` : null },
                  ]
                : []),
              ...(type === "rfq"
                ? [
                    {
                      label: "Reply by",
                      value: formatAppDate(d.reply_due_date as string) || null,
                    },
                    {
                      label: "Reply received",
                      value: d.reply_received_date
                        ? `${formatAppDate(d.reply_received_date as string)}${d.reply_reference ? ` · ref. ${d.reply_reference}` : ""}`
                        : "Not yet",
                    },
                  ]
                : []),
              ...(type === "supplier_po"
                ? [
                    { label: "Delivery", value: d.delivery_text as string },
                    { label: "Goods", value: d.goods_text as string },
                    { label: "Payment", value: d.payment_text as string },
                    ...(cur !== "QAR"
                      ? [
                          {
                            label: "Exchange rate",
                            value: `1 ${cur} = ${(Number(d.exchange_rate_micros) / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 6 })} QAR`,
                          },
                        ]
                      : []),
                    {
                      label: "Goods received",
                      value: <StatusPill status={String(d.receipt_status)} />,
                    },
                  ]
                : []),
              ...(type === "delivery_note"
                ? [
                    { label: "Delivery address", value: d.delivery_address as string, wide: true },
                    { label: "Delivered", value: formatAppDate(d.delivered_at as string) || null },
                    { label: "Received by", value: d.received_by_name as string },
                  ]
                : []),
              ...(cfg.prices && d.payment_terms ? [{ label: "Payment terms", value: d.payment_terms as string }] : []),
              { label: "Notes on the document", value: d.notes as string, wide: true },
              { label: "Internal notes", value: d.internal_notes as string, wide: true },
              { label: "Approved", value: d.approved_at ? `${formatAppDateTime(Number(d.approved_at))} by ${d.approved_by_name ?? "—"}` : null },
            ]}
          />}
          {/* The client's PO PDF and product photos take the main column (Dad #1061). */}
          {type === "client_po" && <AttachmentsCard entityType={type} entityId={d.id} title="Client's PO (PDF) and product photos" />}
          {cfg.linesTable && !editable && (
            <Card className="overflow-hidden">
              <CardHeader title={cfg.prices ? "Lines" : "Items delivered"} count={lines.length} />
              <div className="overflow-x-auto">
                <table className="w-full min-w-[40rem] text-sm" data-testid="doc-lines">
                  <thead className="bg-canvas text-xs text-ink-2">
                    <tr>
                      <th className="px-3 py-1.5 text-start">#</th>
                      <th className="px-3 py-1.5 text-start">Code</th>
                      <th className="px-3 py-1.5 text-start">Description</th>
                      <th className="px-3 py-1.5 text-start">Unit</th>
                      <th className="px-3 py-1.5 text-end">Qty</th>
                      {type === "supplier_po" && (
                        <th className="px-3 py-1.5 text-end">Received</th>
                      )}
                      {type === "rfq" && (
                        <>
                          <th className="px-3 py-1.5 text-end">Quoted {cur}</th>
                          <th className="px-3 py-1.5 text-start">Lead time</th>
                        </>
                      )}
                      {cfg.prices && (
                        <>
                          <th className="px-3 py-1.5 text-end">Unit {cur}</th>
                          <th className="px-3 py-1.5 text-end">Disc.</th>
                          <th className="px-3 py-1.5 text-end">Total {cur}</th>
                          {cfg.lineCost && (
                            <th className="bg-[#fffbea] px-3 py-1.5 text-end">
                              Margin
                            </th>
                          )}
                        </>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l, i) => {
                      const m = marginBp(l.lineTotal, Math.round((l.qtyMilli * l.unitCost) / 1000));
                      return (
                        <tr key={l.id} className="border-t border-line-soft align-top">
                          <td className="px-3 py-1.5 text-muted">{i + 1}</td>
                          <td className="px-3 py-1.5 whitespace-nowrap">{l.productId ? <Link className="text-info hover:underline" to={`/products/${l.productId}`}>{l.code}</Link> : l.code}</td>
                          <td className="px-3 py-1.5 whitespace-pre-line">{l.description}</td>
                          <td className="px-3 py-1.5">{l.unit}</td>
                          <td className="px-3 py-1.5 text-end tabular-nums">
                            {formatQty(l.qtyMilli)}
                          </td>
                          {type === "supplier_po" && (
                            <td className="px-3 py-1.5 text-end tabular-nums">
                              {formatQty(Number(l.receivedQtyMilli ?? 0))}
                            </td>
                          )}
                          {type === "rfq" && (
                            <>
                              <td className="px-3 py-1.5 text-end tabular-nums">
                                {l.quotedUnitPrice === null ||
                                l.quotedUnitPrice === undefined
                                  ? "—"
                                  : formatMoney(Number(l.quotedUnitPrice))}
                              </td>
                              <td className="px-3 py-1.5">
                                {l.quotedLeadTime ?? ""}
                              </td>
                            </>
                          )}
                          {cfg.prices && (
                            <>
                              <td className="px-3 py-1.5 text-end tabular-nums">
                                {formatMoney(l.unitPrice)}
                              </td>
                              <td className="px-3 py-1.5 text-end tabular-nums">
                                {l.discountBp
                                  ? formatPercent(l.discountBp)
                                  : ""}
                              </td>
                              <td className="px-3 py-1.5 text-end font-medium tabular-nums">
                                {formatMoney(l.lineTotal)}
                              </td>
                              {cfg.lineCost && (
                                <td className="bg-[#fffbea] px-3 py-1.5 text-end text-xs text-muted tabular-nums">
                                  {m === null ? "—" : formatPercent(m)}
                                </td>
                              )}
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {cfg.prices && (
                <div className="flex flex-col gap-3 border-t border-line p-4 sm:flex-row sm:justify-between">
                  {cfg.lineCost ? (
                    <p className="self-start rounded bg-[#fffbea] px-3 py-2 text-sm">
                      <span className="block text-xs font-medium text-ink-2">Internal (never printed)</span>
                      Cost {formatMoney(cost)} · Margin {formatMoney(net - cost)}
                      {marginBp(net, cost) !== null && ` (${formatPercent(marginBp(net, cost))})`}
                    </p>
                  ) : (
                    <span />
                  )}
                  <dl className="grid w-full grid-cols-[1fr_auto] gap-x-6 gap-y-1 sm:w-80">
                    <dt className="text-muted">Subtotal</dt>
                    <dd className="text-end tabular-nums">{formatMoney(d.subtotal)}</dd>
                    {d.discount_amount > 0 && (
                      <>
                        <dt className="text-muted">Discount</dt>
                        <dd className="text-end tabular-nums">−{formatMoney(d.discount_amount)}</dd>
                      </>
                    )}
                    {Number(d.retention_amount) > 0 && (
                      <>
                        <dt className="text-muted">Retention {formatPercent(Number(d.retention_bp))}</dt>
                        <dd className="text-end tabular-nums">−{formatMoney(Number(d.retention_amount))}</dd>
                      </>
                    )}
                    <dt className="text-muted">VAT {formatPercent(d.vat_bp)}</dt>
                    <dd className="text-end tabular-nums">{formatMoney(d.vat_amount)}</dd>
                    <dt className="border-t border-line pt-1 font-semibold">TOTAL {cur}</dt>
                    <dd className="border-t border-line pt-1 text-end text-lg font-semibold tabular-nums">{formatMoney(d.total)}</dd>
                  </dl>
                </div>
              )}
            </Card>
          )}
          <Card>
            <CardHeader icon={<Check />} title="Approval history" count={data.approvals.length} />
            {data.approvals.length === 0 ? (
              <p className="px-4 pb-4 text-muted">Not submitted yet.</p>
            ) : (
              <ul className="divide-y divide-line-soft px-4 pb-2">
                {data.approvals.map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <span className="font-medium">{statusLabel(a.action === "submit" ? "submitted" : a.action === "approve" ? "approved" : a.action === "reject" ? "rejected" : "recalled")}</span> by {a.userName ?? "—"} ·{" "}
                    <span className="text-muted">{formatAppDateTime(a.at)}</span>
                    {a.docId !== d.id && <span className="text-muted"> · REV. {data.revisions.find((r) => r.id === a.docId)?.revision}</span>}
                    {a.comment && <span className="block text-muted">“{a.comment}”</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <ActivityTimeline items={data.activity} />
          {dialog && (
            <ActionDialog
              title={dialog.title}
              label={dialog.label}
              required={dialog.required}
              variant={dialog.destructive ? "danger" : "brand"}
              noComment={dialog.action === "delete"}
              onConfirm={async (comment) => {
                if (dialog.action !== "delete") return act(dialog.action, comment);
                await api(`/docs/${type}/${d.id}/delete`, { method: "POST" });
                await qc.invalidateQueries({ queryKey: [`docs-${type}`] });
                navigate(cfg.path);
              }}
              onClose={() => setDialog(null)}
            />
          )}
          {emailing && (
            <EmailDialog
              type={type}
              docId={d.id}
              onClose={() => setEmailing(false)}
              onSent={() => void refresh()}
            />
          )}
          {invoiceFrom && (
            <InvoiceFromDialog
              source={type}
              sourceId={d.id}
              onClose={() => setInvoiceFrom(false)}
            />
          )}
          {replying && (
            <RfqReplyDialog
              doc={d}
              lines={lines}
              onClose={() => setReplying(false)}
              onDone={() => void refresh()}
            />
          )}
          {costSheet && <CostSheetModal estimateId={d.id} title={`${cfg.label} ${label}`} onClose={() => setCostSheet(false)} />}
          {receiving && (
            <ReceiveGoodsDialog
              docId={d.id}
              lines={lines}
              onClose={() => setReceiving(false)}
              onDone={() => void refresh()}
            />
          )}
          {pdfView && (
            <PdfPreview
              {...pdfView}
              shareable={approved && latest}
              type={type}
              docId={d.id}
              onClose={() => {
                URL.revokeObjectURL(pdfView.url);
                setPdfView(null);
              }}
            />
          )}
          {compare !== null && <RevisionCompare type={type} a={compare} b={d.id} onClose={() => setCompare(null)} />}
        </>
      }
      side={
        <>
          {type !== "client_po" && <AttachmentsCard
            entityType={type}
            entityId={d.id}
            title={
              type === "delivery_note"
                  ? "Signed copy and files"
                  : type === "rfq"
                    ? "Supplier's offer and files"
                    : type === "supplier_po"
                      ? "Signed PO, supplier invoice and files"
                      : "Files"
            }
          />}
          <RelatedList
            icon={<History />}
            title="Revisions"
            items={data.revisions}
            showAll
            getKey={(r) => r.id}
            renderItem={(r) => (
              <div className="flex items-center justify-between gap-2 text-sm">
                <Link to={`${cfg.path}/${r.id}`} className={r.id === d.id ? "font-semibold" : "text-info hover:underline"}>
                  REV. {r.revision}
                </Link>
                <span className="text-muted">{cfg.prices && formatMoney(r.total)}</span>
                <StatusPill status={r.status} />
                {r.id !== d.id && cfg.linesTable && (
                  <button className="text-info" onClick={() => setCompare(r.id)} aria-label={`Compare with REV. ${r.revision}`}>
                    <GitCompare className="size-4" />
                  </button>
                )}
              </div>
            )}
          />
          {rel.estimate?.length ? <RelatedList icon={<FileText />} title="Estimate" items={rel.estimate} getKey={(r) => Number(r.id)} renderItem={(r) => docLink("/estimates", r)} /> : null}
          {rel.clientPo?.length ? <RelatedList icon={<ClipboardList />} title="Client PO" items={rel.clientPo} getKey={(r) => Number(r.id)} renderItem={(r) => docLink("/client-pos", r, <span className="text-muted"> · {String(r.clientPoNumber)}</span>)} /> : null}
          {rel.invoice?.length ? <RelatedList icon={<Receipt />} title="Invoice" items={rel.invoice} getKey={(r) => Number(r.id)} renderItem={(r) => docLink("/invoices", r)} /> : null}
          {rel.clientPos && <RelatedList icon={<ClipboardList />} title="Client POs" items={rel.clientPos} getKey={(r) => Number(r.id)} renderItem={(r) => docLink("/client-pos", r, <span className="text-muted"> · {String(r.clientPoNumber)}</span>)} />}
          {rel.invoices && (
            <RelatedList
              icon={<Receipt />}
              title="Invoices"
              items={rel.invoices}
              showAll
              getKey={(r) => Number(r.id)}
              renderItem={(r) =>
                docLink(
                  "/invoices",
                  r,
                  <span className="text-muted">
                    {" "}
                    · {invoiceTypeLabel(String(r.type))} ·{" "}
                    {formatMoney(Number(r.total))}
                  </span>,
                )
              }
            />
          )}
          {rel.rfq?.length ? (
            <RelatedList
              icon={<FileQuestion />}
              title="RFQ"
              items={rel.rfq}
              getKey={(r) => Number(r.id)}
              renderItem={(r) => docLink("/rfqs", r)}
            />
          ) : null}
          {rel.supplierPos && (
            <RelatedList
              icon={<ShoppingCart />}
              title="Supplier POs"
              items={rel.supplierPos}
              getKey={(r) => Number(r.id)}
              renderItem={(r) =>
                docLink(
                  "/supplier-pos",
                  r,
                  <span className="text-muted">
                    {" "}
                    · {formatMoney(Number(r.total))}
                  </span>,
                )
              }
            />
          )}
          {rel.receipts && (
            <RelatedList
              icon={<PackageCheck />}
              title="Goods received"
              items={rel.receipts}
              showAll
              getKey={(r) => Number(r.id)}
              renderItem={(r) => (
                <span className="text-sm">
                  {formatAppDate(String(r.receiptDate))} · {String(r.lineCount)}{" "}
                  line(s){r.receivedBy ? ` · ${String(r.receivedBy)}` : ""}
                </span>
              )}
            />
          )}
          {rel.expenses && (
            <RelatedList
              icon={<Wallet />}
              title="Payments and expenses"
              items={rel.expenses}
              showAll
              getKey={(r) => Number(r.id)}
              renderItem={(r) => (
                <Link
                  to={`/expenses/${r.id}`}
                  className="flex items-center justify-between gap-2 hover:underline"
                >
                  <span className="text-info">
                    {String(r.number ?? `Draft #${r.id}`)}
                  </span>
                  <span className="tabular-nums">
                    {String(r.currency)} {formatMoney(Number(r.amount))}
                  </span>
                  <StatusPill status={String(r.status)} />
                </Link>
              )}
            />
          )}
          {rel.deliveryNotes && (
            <RelatedList
              icon={<Truck />}
              title="Delivery notes"
              items={rel.deliveryNotes}
              getKey={(r) => Number(r.id)}
              renderItem={(r) => docLink("/delivery-notes", r)}
            />
          )}
          {rel.payments && (
            <RelatedList
              icon={<Wallet />}
              title="Payments"
              items={rel.payments}
              showAll
              getKey={(r) => Number(r.id)}
              renderItem={(r) => (
                <Link to={`/payments/${r.paymentId}`} className="flex items-center justify-between gap-2 hover:underline">
                  <span>
                    <span className="text-info">{String(r.number ?? `Draft #${r.paymentId}`)}</span> · {formatAppDate(String(r.paymentDate))}
                  </span>
                  <span className="tabular-nums">{formatMoney(Number(r.amount))}</span>
                  <StatusPill status={String(r.chequeStatus === "pending" ? "pending" : r.status)} />
                </Link>
              )}
            />
          )}
        </>
      }
    />
  );
}

/** Related list of documents for a client or project page. */
export function DocRelatedList({
  type,
  filter,
  newHref,
}: {
  type: SalesDocType;
  filter: { clientId?: number; supplierId?: number; projectId?: number };
  newHref?: string;
}) {
  const cfg = SALES_DOCS[type];
  const { user, division } = useSession();
  const canEdit = permissionFor(user, division, cfg.module) === "edit";
  const navigate = useNavigate();
  const params = new URLSearchParams({
    pageSize: "10",
    view: "active",
    ...(division ? { divisionId: String(division.id) } : {}), // Dad #1134
    ...(filter.clientId ? { clientId: String(filter.clientId) } : {}),
    ...(filter.supplierId ? { supplierId: String(filter.supplierId) } : {}),
    ...(filter.projectId ? { projectId: String(filter.projectId) } : {}),
  });
  const q = useQuery({
    queryKey: [`docs-${type}`, "related", params.toString()],
    queryFn: () =>
      api<{
        rows: DocListRow[];
        total: number;
        sums: { total: number; balance?: number };
      }>(`/docs/${type}?${params}`),
  });
  const rows = q.data?.rows ?? [];
  const filterQs = filter.projectId
    ? `projectId=${filter.projectId}`
    : filter.supplierId
      ? `supplierId=${filter.supplierId}`
      : `clientId=${filter.clientId}`;
  return (
    <RelatedList
      icon={DOC_ICONS[type]}
      title={cfg.plural}
      items={rows}
      total={q.data?.total}
      getKey={(r) => r.id}
      viewAllHref={`${cfg.path}?${filterQs}`}
      emptyText={q.isLoading ? "Loading…" : `No ${cfg.plural.toLowerCase()} yet.`}
      actions={
        canEdit && newHref ? (
          <Button size="sm" onClick={() => navigate(newHref)} aria-label={`New ${cfg.label.toLowerCase()}`}>
            <Plus />
          </Button>
        ) : undefined
      }
      renderItem={(r) => (
        <Link to={`${cfg.path}/${r.id}`} className="block hover:underline">
          <span className="flex items-center justify-between gap-2">
            <span className="font-medium text-info">{docLabel(r)}</span>
            <span className="flex gap-1">
              <StatusPill status={r.status} />
              {r.paymentStatus && <StatusPill status={r.paymentStatus} />}
            </span>
          </span>
          <span className="flex justify-between gap-2 text-xs text-muted">
            <span className="truncate">
              {formatAppDate(r.docDate)}
              {r.projectCode && !filter.projectId ? ` · ${r.projectCode}` : ""}
              {r.clientPoNumber ? ` · ${r.clientPoNumber}` : ""}
            </span>
            {cfg.prices && (
              <span className="tabular-nums">
                {r.currency} {formatMoney(type === "invoice" && r.status === "approved" ? (r.balance ?? r.total) : r.total)}
                {type === "invoice" && r.status === "approved" ? " due" : ""}
              </span>
            )}
          </span>
        </Link>
      )}
      footer={
        cfg.prices && q.data && q.data.total > 0 ? (
          <p className="border-t border-line-soft px-4 py-2 text-end text-xs text-muted">
            Total {formatMoney(q.data.sums.total)}
            {type === "invoice" && q.data.sums.balance !== undefined ? ` · Balance due ${formatMoney(q.data.sums.balance)}` : ""}
          </p>
        ) : undefined
      }
    />
  );
}
