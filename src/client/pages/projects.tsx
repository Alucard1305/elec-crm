import { useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, CalendarDays, FolderKanban, Plus } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { PROJECT_FIELDS, PROJECT_STATUSES, PROJECT_TYPES, TRACKER_DIVISIONS, splitProjectName } from "@shared/entities";
import { formatAppDate, formatCalendarMonth, formatMoney, todayInQatar } from "@shared/format";
import { api } from "@/lib/api";
import { t } from "@/lib/i18n";
import { useSession, usePermission, permissionFor } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { RowDeleteCell } from "@/components/list/row-delete";
import { MoneyCell, moneyTotals } from "@/components/list/money-cell";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Spinner, ErrorState } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { RecordLayout, DetailsSection } from "@/components/record/details";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { PathBar } from "@/components/record/path-bar";
import { EntityFormDialog, type RefOption } from "@/components/record/entity-form";
import { ClientPicker } from "@/components/record/client-picker";
import { Input } from "@/components/ui/form";
import { DocRelatedList } from "./documents";
import { AttachmentsCard } from "@/components/record/attachments";
import { PaymentsRelated } from "./payments";
import { ExpensesRelated } from "./expenses";
import { AmcRelated } from "./amc";
import { ProjectProfitCard } from "./reports";

export interface ProjectListRow {
  id: number;
  code: string;
  description: string;
  type: string;
  status: string;
  amount: number | null;
  currency: string;
  startDate: string | null;
  endDate: string | null;
  calendarMonth: string | null;
  updatedAt: number;
  clientId: number;
  clientCode: string;
  clientName: string;
  divisionName: string;
  divisionSlug: string;
  trackerDivision: string | null;
}

/** "1172-9 - Safety Valve": the project's one name everywhere (Dad #975, #979). The code is still stored for numbering and links. */
export const projectName = (p: { code: string; description: string }) => (p.description ? `${p.code} - ${p.description}` : p.code);

export const projectTypeLabel = (v: string) => PROJECT_TYPES.find((t) => t.value === v)?.label ?? v;

const columnsFor = (word: string): ListColumn<ProjectListRow>[] => [
  // Code and name are one "Project name" (Dad #975, #979); sorting still goes by code.
  {
    accessorKey: "code",
    header: `${word} name`,
    cell: ({ row }) => (
      <Link to={`/projects/${row.original.id}`} className="font-medium text-info hover:underline">
        {projectName(row.original)}
      </Link>
    ),
    exportValue: (r) => projectName(r),
  },
  {
    id: "client",
    accessorKey: "clientName",
    header: "Client",
    cell: ({ row }) => (
      <Link to={`/clients/${row.original.clientId}`} className="hover:underline" onClick={(e) => e.stopPropagation()}>
        {row.original.clientName}
      </Link>
    ),
    exportValue: (r) => `${r.clientCode} ${r.clientName}`,
  },
  // Short columns never wrap, so extra width goes to name and client (Dad #964, #966).
  {
    id: "division",
    accessorKey: "divisionName",
    header: "Division",
    cell: ({ row }) => <span className="whitespace-nowrap"><ProjectDivisionCell row={row.original} /></span>,
    exportValue: (r) => (r.trackerDivision ? `${r.divisionName} · ${subLabel(r.trackerDivision)}` : r.divisionName),
  },
  { accessorKey: "type", header: "Type", cell: ({ getValue }) => <span className="whitespace-nowrap">{projectTypeLabel(getValue<string>())}</span>, exportValue: (r) => projectTypeLabel(r.type) },
  { accessorKey: "status", header: "Status", cell: ({ row }) => <ProjectStatusCell row={row.original} />, exportValue: (r) => PROJECT_STATUSES.find((s) => s.value === r.status)?.label ?? r.status },
  {
    accessorKey: "amount",
    header: "Amount",
    numeric: true,
    // Currency fixed on the left, figure right-aligned (Dad #969).
    cell: ({ row }) => (row.original.amount === null ? "" : <MoneyCell currency={row.original.currency} amount={row.original.amount} />),
    exportValue: (r) => (r.amount === null ? "" : `${r.currency} ${formatMoney(r.amount)}`),
    total: (rows) => moneyTotals(rows, (r) => r.amount, (r) => r.currency),
  },
  // Dad #1681: Elec Qatar lists the Calendar month instead of the start date; Urban Capital keeps Start lease.
  word === "Landlord"
    ? { accessorKey: "startDate", header: "Start lease", cell: ({ getValue }) => <span className="whitespace-nowrap">{formatAppDate(getValue<string>())}</span>, exportValue: (r) => r.startDate ?? "" }
    : { accessorKey: "calendarMonth", header: "Calendar month", cell: ({ getValue }) => <span className="whitespace-nowrap">{formatCalendarMonth(getValue<string>())}</span>, exportValue: (r) => formatCalendarMonth(r.calendarMonth) },
  // Dad #1335: Urban Capital shows when each lease ends, in red from 30 days before.
  ...(word === "Landlord"
    ? [{ accessorKey: "endDate", header: "End lease", cell: ({ row }) => <LeaseEndCell row={row.original} />, exportValue: (r) => r.endDate ?? "" } satisfies ListColumn<ProjectListRow>]
    : []),
];

/** The renewal alarm (Dad #1335): an open lease ending within 30 days, or already ended, shows in red with a bell. */
const leaseDue = (endDate: string | null, today = todayInQatar()) => {
  if (!endDate) return false;
  const limit = new Date(`${today}T00:00:00Z`);
  limit.setUTCDate(limit.getUTCDate() + 30);
  return endDate <= limit.toISOString().slice(0, 10);
};

function LeaseEndCell({ row }: { row: ProjectListRow }) {
  const due = leaseDue(row.endDate) && (row.status === "open" || row.status === "in_progress");
  return (
    <span className={`whitespace-nowrap ${due ? "font-semibold text-danger" : ""}`} title={due ? "Renewal due: the lease ends within 30 days" : undefined}>
      {due && <BellRing className="me-1 inline size-3.5" />}
      {formatAppDate(row.endDate)}
    </span>
  );
}

/** Dad #1184: DELETE at the end of each row (Super Admins). The server refuses a project that has documents, payments or expenses. */
const deleteColumn: ListColumn<ProjectListRow> = {
  id: "delete",
  header: "",
  cell: ({ row }) => (
    <RowDeleteCell
      path={`/projects/${row.original.id}`}
      queryKey="projects"
      title={`Delete ${projectName(row.original)}?`}
      note="The project and its calendar cells are deleted for good. A project with documents, payments or expenses cannot be deleted."
      testId={`project-delete-${row.original.id}`}
    />
  ),
  exportValue: () => "",
};

/** "COOLING DIVISION" → "Cooling"; MEP stays an acronym. */
const subLabel = (v: string) => (v === "MEP DIVISION" ? "MEP" : v.replace(/ DIVISION$/, "").replace(/\B\w+/g, (w) => w.toLowerCase()));

/** Elec Qatar sub-division (Cooling, MEP...) changed straight from the list (Dad #781, #783); other companies show their name. */
function ProjectDivisionCell({ row }: { row: ProjectListRow }) {
  const canEdit = usePermission("projects") === "edit";
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  if (row.divisionSlug !== "elec-qatar") return <>{row.divisionName}</>;
  if (!canEdit) return <>{row.trackerDivision ? subLabel(row.trackerDivision) : row.divisionName}</>;
  return (
    <select
      aria-label={`Division of ${row.code}`}
      className="h-5 rounded border border-line bg-white px-1 text-xs disabled:opacity-50"
      value={row.trackerDivision ?? ""}
      disabled={saving}
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        setSaving(true);
        try {
          await api(`/projects/${row.id}/tracker-division`, { method: "PUT", json: { trackerDivision: e.target.value || null } });
          await Promise.all([qc.invalidateQueries({ queryKey: ["projects"] }), qc.invalidateQueries({ queryKey: ["project", String(row.id)] })]);
        } catch (err) {
          alert(err instanceof Error ? err.message : "The division could not be saved.");
        } finally {
          setSaving(false);
        }
      }}
    >
      <option value="">{row.divisionName}</option>
      {TRACKER_DIVISIONS.map((d) => (
        <option key={d} value={d}>
          {subLabel(d)}
        </option>
      ))}
    </select>
  );
}

/** Status changed straight from the list (Dad #715); a pill for people who cannot edit. */
function ProjectStatusCell({ row }: { row: ProjectListRow }) {
  const canEdit = usePermission("projects") === "edit";
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  if (!canEdit) return <StatusPill status={row.status} />;
  return (
    <select
      aria-label={`Status of ${row.code}`}
      className="h-5 rounded border border-line bg-white px-1 text-xs disabled:opacity-50"
      value={row.status}
      disabled={saving}
      onClick={(e) => e.stopPropagation()}
      onChange={async (e) => {
        setSaving(true);
        try {
          await api(`/projects/${row.id}/status`, { method: "PUT", json: { status: e.target.value } });
          await Promise.all([qc.invalidateQueries({ queryKey: ["projects"] }), qc.invalidateQueries({ queryKey: ["project", String(row.id)] })]);
        } catch (err) {
          alert(err instanceof Error ? err.message : "The status could not be saved.");
        } finally {
          setSaving(false);
        }
      }}
    >
      {PROJECT_STATUSES.map((s) => (
        <option key={s.value} value={s.value}>
          {s.label}
        </option>
      ))}
    </select>
  );
}

type BulkField = "trackerDivision" | "type" | "status";
const BULK: Record<BulkField, { label: string; path: string; options: { value: string; label: string }[]; of: (r: ProjectListRow) => string }> = {
  trackerDivision: { label: "Division", path: "tracker-division", options: TRACKER_DIVISIONS.map((d) => ({ value: d, label: subLabel(d) })), of: (r) => r.trackerDivision ?? "" },
  type: { label: "Type", path: "type", options: PROJECT_TYPES, of: (r) => r.type },
  status: { label: "Status", path: "status", options: PROJECT_STATUSES, of: (r) => r.status },
};

/**
 * Set Division, Type or Status for all ticked projects at once (Dad #951: "copy the first one to all").
 * The value starts as the first ticked row's value; one call per row so permissions and history stay per project.
 */
function ProjectBulkEdit({ rows, done }: { rows: ProjectListRow[]; done: () => void }) {
  const qc = useQueryClient();
  const [field, setField] = useState<BulkField>("status");
  const [value, setValue] = useState(BULK.status.of(rows[0]!));
  const [saving, setSaving] = useState(false);
  const f = BULK[field];
  // Only Elec Qatar projects have a sub-division (Cooling, MEP...); the others keep their company.
  const targets = field === "trackerDivision" ? rows.filter((r) => r.divisionSlug === "elec-qatar") : rows;
  const apply = async () => {
    setSaving(true);
    const failed: string[] = [];
    for (const r of targets) {
      try {
        await api(`/projects/${r.id}/${f.path}`, { method: "PUT", json: { [field]: value || null } });
      } catch (err) {
        failed.push(`${r.code}: ${err instanceof Error ? err.message : "not saved"}`);
      }
    }
    await qc.invalidateQueries({ queryKey: ["projects"] });
    setSaving(false);
    if (failed.length) alert(`Not changed:\n${failed.join("\n")}`);
    else done();
  };
  return (
    <>
      <select
        aria-label="Field to set"
        className="h-7 rounded border border-line bg-white px-1 text-xs"
        value={field}
        onChange={(e) => {
          const k = e.target.value as BulkField;
          setField(k);
          setValue(BULK[k].of(rows[0]!));
        }}
      >
        {(Object.keys(BULK) as BulkField[]).map((k) => (
          <option key={k} value={k}>
            {BULK[k].label}
          </option>
        ))}
      </select>
      <select aria-label="New value" className="h-7 rounded border border-line bg-white px-1 text-xs" value={value} onChange={(e) => setValue(e.target.value)}>
        {field === "trackerDivision" && <option value="">Elec Qatar (none)</option>}
        {f.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Button variant="brand" disabled={saving || targets.length === 0} onClick={apply} data-testid="bulk-apply">
        {saving ? "Saving…" : `Apply to ${targets.length}`}
      </Button>
      {field === "trackerDivision" && targets.length < rows.length && <span className="text-xs text-muted">Only Elec Qatar projects have a division to set.</span>}
    </>
  );
}

/** New or edit project. With `clientId` preset (from a client page) the client box is fixed. */
export function ProjectFormDialog({
  project,
  preset,
  onClose,
  onCreated,
  inline,
}: {
  project?: Record<string, unknown> & { id: number };
  /** The project page's Details card, always editable (Dad #977). */
  inline?: boolean;
  preset?: { clientId: number; clientLabel: string; divisionId?: number | null };
  onClose: () => void;
  /** Called with the new project's id instead of opening the project page. */
  onCreated?: (id: number) => void;
}) {
  const { divisions, division } = useSession();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const startClient = project ? String(project.client_id) : preset ? String(preset.clientId) : "";
  const [clientId, setClientId] = useState(startClient);
  const contacts = useQuery({
    queryKey: ["client-contacts", clientId],
    queryFn: () => api<RefOption[]>(`/projects/client-contacts/${clientId}`),
    enabled: !!clientId,
  });
  const initial = project ?? {
    clientId: preset?.clientId ?? null,
    divisionId: preset?.divisionId ?? division?.id ?? null,
  };
  const label = project ? `${project.client_code} · ${project.client_name}` : preset?.clientLabel;
  // Dad #1399: Urban Capital landlords call the dates Start lease and End lease (as in their list, #1335).
  const uc = (project?.division_slug ?? division?.slug) === "urban-capital";
  const fields = uc ? PROJECT_FIELDS.map((f) => (f.key === "startDate" ? { ...f, label: "Start lease" } : f.key === "endDate" ? { ...f, label: "End lease" } : f)) : PROJECT_FIELDS;
  const [full, setFull] = useState(project ? projectName({ code: String(project.code), description: String(project.description ?? "") }) : ""); // Dad #1199, #1240, #1259: code and name typed freely in one box
  return (
    <EntityFormDialog
      title={inline ? t("record.details") : project ? `Edit project ${project.code}` : "New project"}
      inline={inline}
      fields={fields}
      initial={initial}
      idPrefix="project"
      // Three fields per row on wide screens, so the whole project fits without scrolling (Dad #973).
      // Project name: one row, two columns, Start date beside it; Status, Site / location and End date on the next row (Dad #1094, #1101).
      gridClassName="lg:grid-cols-3 lg:[&>[data-wide]:not(:has(#project-description))]:col-span-3 lg:[&>:has(#project-description)]:col-span-2"
      submitLabel={project ? undefined : "Create project"}
      hide={(key, v) => {
        const slug = divisions.find((d) => String(d.id) === v.divisionId)?.slug;
        if (key === "trackerDivision") return slug !== "elec-qatar";
        if (key === "ucLandlord" || key === "ucGroundRent") return slug !== "urban-capital"; // Dad #840
        return false;
      }}
      // No notes under Client and Project name on an existing project (Dad #1055).
      hints={project ? {} : { description: "Code first, then the name (e.g. 10357-4 Safety Valve)." }}
      refOptions={{
        divisionId: divisions.map((d) => ({ value: d.id, label: d.name })),
        contactId: contacts.data ?? [],
      }}
      custom={{
        // Dad #1259: one plain "Project name" box; the code is its first word. set(rest) keeps the form's required check and Save button working.
        description: (_value: string, set: (v: string) => void) => (
          <Input
            id="project-description"
            maxLength={232}
            value={full}
            onChange={(e) => {
              setFull(e.target.value);
              set(splitProjectName(e.target.value).description);
            }}
            data-testid="project-description"
          />
        ),
        clientId: (value, set) => (
          <ClientPicker
            id="project-clientId"
            value={value}
            initialLabel={label}
            disabled={!!project || !!preset}
            onChange={(id) => {
              set(id);
              setClientId(id);
            }}
          />
        ),
      }}
      onValuesChange={(v, key) => (key === "clientId" ? { ...v, contactId: "" } : undefined)}
      onSubmit={async (values) => {
        const json = { ...values, ...splitProjectName(full) };
        if (!json.code) throw new Error("Enter the project code."); // Dad #1240: no automatic number
        if (project) {
          await api(`/projects/${project.id}`, { method: "PUT", json });
          await qc.invalidateQueries({ queryKey: ["project", String(project.id)] });
        } else {
          const r = await api<{ id: number }>("/projects", { method: "POST", json });
          await qc.invalidateQueries({ queryKey: ["client"] });
          if (onCreated) onCreated(r.id);
          else navigate(`/projects/${r.id}`);
        }
        await qc.invalidateQueries({ queryKey: ["projects"] });
      }}
      onClose={onClose}
    />
  );
}

export function ProjectsListPage() {
  const { user, division } = useSession();
  // Urban Capital calls its projects Landlords (Dad #915/#934).
  const word = division?.slug === "urban-capital" ? "Landlord" : "Project";
  const columns = useMemo(() => (user.isSuperAdmin ? [...columnsFor(word), deleteColumn] : columnsFor(word)), [word, user.isSuperAdmin]);
  const canEdit = usePermission("projects") === "edit";
  const [creating, setCreating] = useState(false);
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const clientId = params.get("clientId") ?? undefined;
  return (
    <>
      {creating && <ProjectFormDialog onClose={() => setCreating(false)} />}
      <DataTable<ProjectListRow>
        title={`${word}s`}
        icon={<FolderKanban />}
        endpoint="/projects"
        queryKey="projects"
        columns={columns}
        views={[
          { key: "open", label: `Open ${word.toLowerCase()}s`, params: { open: "1" } },
          { key: "all", label: `All ${word.toLowerCase()}s`, params: {} },
          { key: "amc", label: "AMC projects", params: { type: "amc" } },
          { key: "completed", label: "Completed", params: { status: "completed" } },
          { key: "on_hold", label: "On hold", params: { status: "on_hold" } },
          ...(word === "Landlord" ? [{ key: "ending", label: "Leases ending in 30 days", params: { endingDays: "30" } }] : []),
        ]}
        extraParams={{ divisionId: division?.id, clientId }}
        rowHref={(r) => `/projects/${r.id}`}
        bulkActions={canEdit ? (rows, clear) => <ProjectBulkEdit rows={rows} done={clear} /> : undefined}
        actions={
          <>
            {/* Jan-Dec calendar of all projects, filled in by hand (Dad #1090, #1097). Not for the Urban Capital units. */}
            {/* Super Admin only (Dad #1115). */}
            {user.isSuperAdmin && division?.slug !== "urban-capital" && (
              <Button variant="neutral" onClick={() => navigate("/projects/calendar")} data-testid="project-calendar-open">
                <CalendarDays /> Calendar
              </Button>
            )}
            {canEdit && (
              <Button variant="neutral" onClick={() => setCreating(true)} data-testid="new-project">
                <Plus /> New {word.toLowerCase()}
              </Button>
            )}
          </>
        }
        mobileTitle={projectName}
        mobileSubtitle={(r) => (
          <span className="flex items-center gap-2">
            {r.clientName} · {r.divisionName} <StatusPill status={r.status} />
          </span>
        )}
      />
    </>
  );
}

interface ProjectDetail {
  project: Record<string, string | number | null> & { id: number; code: string; description: string; status: string; division_id: number; client_id: number };
  activity: ActivityItem[];
}

export function ProjectRecordPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, divisions } = useSession();
  const q = useQuery({ queryKey: ["project", id], queryFn: () => api<ProjectDetail>(`/projects/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="This project could not be loaded." onRetry={() => q.refetch()} />;
  const { project: p, activity } = q.data;
  const div = divisions.find((d) => d.id === p.division_id) ?? null;
  const canEdit = permissionFor(user, div, "projects") === "edit";
  const offPath = p.status === "on_hold" || p.status === "cancelled" ? { label: PROJECT_STATUSES.find((s) => s.value === p.status)!.label } : undefined;
  const contact = p.contact_name ? `${p.contact_title ?? ""} ${p.contact_name}`.trim() : null;
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<FolderKanban />}
          objectLabel={`${p.division_slug === "urban-capital" ? "Landlord" : "Project"} · ${p.division_name}`}
          title={projectName(p)}
          actions={
            <>
              <Button variant="brand" onClick={() => navigate(`/estimates/new?projectId=${p.id}`)} data-testid="project-new-estimate">
                New estimate
              </Button>
            </>
          }
          fields={[
            { label: "Client", value: <Link to={`/clients/${p.client_id}`} className="text-info hover:underline">{`${p.client_code} · ${p.client_name}`}</Link> },
            { label: "Division", value: p.division_name },
            { label: "Type", value: projectTypeLabel(String(p.type)) },
            { label: "Start", value: formatAppDate(p.start_date as string | null) || null },
            { label: "Contact", value: contact },
          ]}
        />
      }
      path={
        <PathBar
          stages={[
            { key: "open", label: "Open" },
            { key: "in_progress", label: "In progress" },
            { key: "completed", label: "Completed" },
          ]}
          current={String(p.status)}
          offPath={offPath}
        />
      }
      main={
        <>
          {/* Editors change the details in place, no Edit button (Dad #977); others see them read-only. */}
          {canEdit ? (
            <ProjectFormDialog key={p.id} project={p} inline onClose={() => {}} />
          ) : (
            <DetailsSection
              fields={[
              { label: `${p.division_slug === "urban-capital" ? "Landlord" : "Project"} name`, value: projectName(p) },
              { label: "Client", value: `${p.client_code} · ${p.client_name}` },
              { label: "Division", value: p.division_name },
              { label: "Type", value: projectTypeLabel(String(p.type)) },
              { label: "Status", value: <StatusPill status={p.status} /> },
              { label: "Amount", value: p.amount === null || p.amount === undefined ? null : `${p.currency} ${formatMoney(Number(p.amount))}` },
              { label: "Site / location", value: p.site_location },
              ...(p.division_slug === "urban-capital"
                ? [
                    { label: "Landlord", value: p.uc_landlord as string | null },
                    { label: "Ground rent / month", value: p.uc_ground_rent === null || p.uc_ground_rent === undefined ? null : `QAR ${formatMoney(Number(p.uc_ground_rent))}` },
                  ]
                : []),
              { label: "Client contact", value: contact ? [contact, p.contact_mobile ?? p.contact_phone, p.contact_email].filter(Boolean).join(" · ") : null },
              { label: p.division_slug === "urban-capital" ? "Start lease" : "Start date", value: formatAppDate(p.start_date as string | null) || null },
              { label: p.division_slug === "urban-capital" ? "End lease" : "End date", value: formatAppDate(p.end_date as string | null) || null },
              { label: "Notes", value: p.notes, wide: true },
              ]}
            />
          )}
          <ProjectProfitCard projectId={p.id} />
          <ActivityTimeline items={activity} />
        </>
      }
      side={
        <>
          <DocRelatedList type="estimate" filter={{ projectId: p.id }} newHref={`/estimates/new?projectId=${p.id}`} />
          <DocRelatedList type="client_po" filter={{ projectId: p.id }} newHref={`/client-pos/new?projectId=${p.id}`} />
          <DocRelatedList type="invoice" filter={{ projectId: p.id }} newHref={`/invoices/new?projectId=${p.id}`} />
          <DocRelatedList type="delivery_note" filter={{ projectId: p.id }} />
          <PaymentsRelated projectId={p.id} />
          <DocRelatedList type="rfq" filter={{ projectId: p.id }} newHref={`/rfqs/new?projectId=${p.id}`} />
          <DocRelatedList type="supplier_po" filter={{ projectId: p.id }} newHref={`/supplier-pos/new?projectId=${p.id}`} />
          <ExpensesRelated projectId={p.id} />
          <AmcRelated projectId={p.id} projectLabel={projectName(p)} />
          <AttachmentsCard entityType="project" entityId={p.id} />
        </>
      }
    />
  );
}
