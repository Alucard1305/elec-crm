import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ProjectFormDialog } from "./projects";
import { ClientDeleteCard, ClientEditDialog, ContactDialog, NewClientDialog, PrivateCard, type ContactRow } from "./client-edit";
import { Building2, FolderKanban, UserRound, Plus } from "lucide-react";
import type { ActivityItem, ClientListRow } from "@shared/types";
import { formatAppDate, formatMoney } from "@shared/format";
import { api, qs } from "@/lib/api";
import { useIsUc, useSession, usePermission } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Spinner, ErrorState } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { RecordLayout, DetailsSection } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { DocRelatedList } from "./documents";
import { PaymentsRelated } from "./payments";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { AttachmentsCard } from "@/components/record/attachments";
import { PathBar } from "@/components/record/path-bar";

const columns = (party: string): ListColumn<ClientListRow>[] => [
  {
    accessorKey: "code",
    header: `${party} code`,
    cell: ({ row }) => (
      <Link to={`/clients/${row.original.id}`} className="font-medium text-info hover:underline">
        {row.original.code}
      </Link>
    ),
  },
  { accessorKey: "name", header: "Name" },
  { accessorKey: "divisions", header: "Division", cell: ({ getValue }) => getValue<string | null>() ?? "—" },
  { accessorKey: "city", header: "City" },
  { accessorKey: "country", header: "Country" },
  { accessorKey: "currency", header: "Currency" },
  { accessorKey: "projectCount", header: "Projects", numeric: true, total: (rows) => rows.reduce((s, r) => s + r.projectCount, 0) },
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
  { accessorKey: "updatedAt", header: "Last modified", cell: ({ getValue }) => formatAppDate(getValue<number>()), exportValue: (r) => formatAppDate(r.updatedAt) },
  // Dad #1388: SUPER at the end of the row when only Super Admins see the client (the "Super Admin only" tick, #821).
  { accessorKey: "superAdminOnly", header: "", cell: ({ getValue }) => (getValue<number>() ? <span className="text-xs font-semibold text-danger" title="Only Super Admins see this client">SUPER</span> : null), exportValue: (r) => (r.superAdminOnly ? "SUPER" : "") },
];

// Dad #1341: Urban Capital tenants in the columns of Dad's monthly Excel (property, room, tenant, ID, monthly payment, mail).
const tenantColumns: ListColumn<ClientListRow>[] = [
  { accessorKey: "propertyCode", header: "Property code", cell: ({ getValue }) => <span className="whitespace-nowrap">{getValue<string | null>() ?? "—"}</span> },
  { accessorKey: "propertyName", header: "Property name", cell: ({ getValue }) => getValue<string | null>() ?? "—" },
  { accessorKey: "room", header: "Room", cell: ({ getValue }) => getValue<string | null>() ?? "—" },
  {
    accessorKey: "code",
    header: "Tenant code",
    cell: ({ row }) => (
      <Link to={`/clients/${row.original.id}`} className="font-medium text-info hover:underline">
        {row.original.code}
      </Link>
    ),
  },
  { accessorKey: "name", header: "Tenant name" },
  { accessorKey: "idNumber", header: "ID number", cell: ({ getValue }) => getValue<string | null>() ?? "—" },
  {
    accessorKey: "monthlyRent",
    header: "Payment of month (QAR)",
    numeric: true,
    cell: ({ getValue }) => (getValue<number | null>() == null ? "—" : formatMoney(getValue<number>())),
    exportValue: (r) => (r.monthlyRent == null ? "" : r.monthlyRent / 100),
    total: (rows) => formatMoney(rows.reduce((s, r) => s + (r.monthlyRent ?? 0), 0)),
  },
  { accessorKey: "email", header: "Mail address", cell: ({ getValue }) => getValue<string | null>() ?? "—" },
  // Dad #1463: Status (Active / Inactive, set on the tenant card) replaces the DELETE at the end of the row.
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
];

// Dad #931: a DELETE button at the end of each row (Super Admins, like the record page's Delete).
const deleteColumn = (noun: string): ListColumn<ClientListRow> => ({
  id: "delete",
  header: "",
  cell: ({ row }) => <ClientDeleteCard client={row.original} projectCount={row.original.projectCount} noun={noun} inRow />,
  exportValue: () => "",
});

export function ClientsListPage() {
  const { division, user } = useSession();
  const uc = useIsUc();
  const party = uc ? "Tenant" : "Client";
  const canEdit = usePermission("clients") === "edit";
  const [creating, setCreating] = useState(false);
  return (
    <>
    {creating && <NewClientDialog onClose={() => setCreating(false)} />}
    <DataTable<ClientListRow>
      title={`${party}s`}
      icon={<Building2 />}
      endpoint="/clients"
      queryKey="clients"
      columns={[
        ...(uc ? tenantColumns : columns(party)),
        // Dad #1461: red DELETE at the end of each client row; Dad #1463: not on tenants, they get a Status column instead.
        ...(!uc && user?.isSuperAdmin ? [deleteColumn(party.toLowerCase())] : []),
      ]}
      initialSort={[{ id: uc ? "propertyCode" : "code", desc: false }]}
      views={[
        { key: "all", label: `All ${party.toLowerCase()}s`, params: {} },
        { key: "active", label: `Active ${party.toLowerCase()}s`, params: { status: "active" } },
        { key: "open", label: "With open projects", params: { openProjects: "1" } },
        { key: "qatar", label: `${party}s in Qatar`, params: { country: "Qatar" } },
        { key: "abroad", label: `${party}s outside Qatar`, params: { abroad: "1" } },
        { key: "inactive", label: `Inactive ${party.toLowerCase()}s`, params: { status: "inactive" } },
      ]}
      extraParams={{ divisionId: division?.id }}
      rowHref={(r) => `/clients/${r.id}`}
      actions={
        canEdit && (
          <Button variant="neutral" onClick={() => setCreating(true)} data-testid="new-client">
            <Plus /> New {party.toLowerCase()}
          </Button>
        )
      }
      mobileTitle={(r) => `${r.code} · ${r.name}`}
      mobileSubtitle={(r) => (
        <span className="flex items-center gap-2">
          {r.city ?? r.country} · {r.projectCount} {r.projectCount === 1 ? "project" : "projects"} <StatusPill status={r.status} />
        </span>
      )}
    />
    </>
  );
}

interface ClientDetail {
  client: Record<string, string | number | null> & { id: number; code: string; name: string; status: string };
  contacts: ContactRow[];
  projects: { id: number; code: string; description: string; type: string; status: string; startDate: string | null; divisionName: string; divisionId: number }[];
  activity: ActivityItem[];
  divisions: { id: number; name: string }[];
}

/** Client record page: shows the shared record-page components. The full Client 360° page arrives in Phase 1. */
/** Open balance of all approved invoices of a client. */
function ClientBalance({ clientId }: { clientId: number }) {
  const { division } = useSession(); // Dad #1134: the selected company's invoices only
  const q = useQuery({ queryKey: ["docs-invoice", "balance", clientId, division?.id], queryFn: () => api<{ sums: { balance?: number } }>(`/docs/invoice${qs({ clientId, divisionId: division?.id, view: "unpaid", pageSize: 1 })}`) });
  const b = q.data?.sums.balance ?? 0;
  return <span className={b > 0 ? "font-semibold text-danger" : ""}>{q.isLoading ? "…" : `QAR ${formatMoney(b)}`}</span>;
}

export function ClientRecordPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user } = useSession();
  const uc = useIsUc();
  const canEdit = usePermission("clients") === "edit";
  const [contact, setContact] = useState<ContactRow | "new" | null>(null);
  const [newProject, setNewProject] = useState(false);
  const canAddProject = usePermission("projects") === "edit";
  const q = useQuery({ queryKey: ["client", id], queryFn: () => api<ClientDetail>(`/clients/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="This client could not be loaded." onRetry={() => q.refetch()} />;
  const { client: c, contacts, projects, activity, divisions } = q.data;
  // Divisions of the client's projects plus those set by hand (#598, #642, #706), as in the Clients list.
  const divisionNames = [...new Set([...projects.map((p) => p.divisionName), ...divisions.map((d) => d.name)])].join(", ");
  const primary = contacts.find((x) => x.isPrimary) ?? contacts[0];
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Building2 />}
          objectLabel={uc ? "Tenant" : "Client"}
          // Dad #1337: a name that already starts with the code ("1001-1 - Airport…") is not prefixed with it again.
          title={c.name.startsWith(c.code) ? c.name : `${c.code} · ${c.name}`}
          actions={
            <>
              <Button variant="brand" onClick={() => navigate(`/estimates/new?clientId=${c.id}`)} data-testid="client-new-estimate">
                New estimate
              </Button>
            </>
          }
          fields={[
            { label: uc ? "Tenant code" : "Client code", value: c.code },
            { label: "Type", value: c.type === "individual" ? "Individual" : "Company" },
            { label: "Primary contact", value: primary ? `${primary.title ?? ""} ${primary.name}`.trim() : null },
            { label: "Phone", value: c.phone },
            { label: "Credit limit", value: c.credit_limit !== null ? `${c.currency} ${formatMoney(Number(c.credit_limit))}` : null },
            { label: "Balance due", value: <ClientBalance clientId={c.id} /> },
          ]}
        />
      }
      path={
        <PathBar
          stages={[
            { key: "active", label: "Active" },
            { key: "inactive", label: "Inactive" },
            { key: "archived", label: "Archived" },
          ]}
          current={c.status}
          green="active"
        />
      }
      main={
        <>
          {/* Editors change the details in place, no Edit button (Dad #1010, as projects #977). */}
          {canEdit ? (
            <ClientEditDialog
              key={String(c.updated_at ?? c.id)}
              client={c}
              onClose={() => {}}
              inline
              divisionIds={divisions.map((d) => d.id)}
              projectDivisionIds={projects.map((p) => p.divisionId)}
            />
          ) : (
          <DetailsSection
            fields={[
              { label: "Name", value: c.name },
              { label: uc ? "Tenant code" : "Client code", value: c.code },
              { label: "Country", value: c.country },
              { label: "Division", value: divisionNames || null },
              { label: "Currency", value: c.currency },
              { label: "Address", value: c.address },
              { label: "PO Box", value: c.po_box },
              { label: "City", value: c.city },
              { label: "Email", value: c.email },
              { label: "Phone", value: c.phone },
              { label: "Website", value: c.website },
              { label: "CR number", value: c.cr_number },
              { label: "Tax number", value: c.tax_number },
              { label: "Payment terms", value: c.payment_terms },
              { label: "Market segment", value: c.industry },
              { label: "Credit limit", value: c.credit_limit !== null ? `${c.currency} ${formatMoney(Number(c.credit_limit))}` : null },
              { label: "Status", value: <StatusPill status={c.status} /> },
              { label: "Notes", value: c.notes, wide: true },
            ]}
          />
          )}
          <ActivityTimeline items={activity} />
          {user.isSuperAdmin && <PrivateCard client={c} />}
          {user.isSuperAdmin && <ClientDeleteCard client={c} projectCount={projects.length} />}
          {newProject && <ProjectFormDialog preset={{ clientId: c.id, clientLabel: `${c.code} · ${c.name}` }} onClose={() => setNewProject(false)} />}
          {contact && <ContactDialog base={`/clients/${c.id}`} queryKey={["client", String(c.id)]} contact={contact === "new" ? null : contact} onClose={() => setContact(null)} />}
        </>
      }
      side={
        <>
          <RelatedList
            icon={<UserRound />}
            title="Contacts"
            items={contacts}
            getKey={(x) => x.id}
            showAll
            actions={
              canEdit && (
                <Button size="sm" onClick={() => setContact("new")} data-testid="add-contact">
                  <Plus /> Add
                </Button>
              )
            }
            renderItem={(x) => (
              <button type="button" className="block w-full text-start disabled:cursor-default" disabled={!canEdit} onClick={() => setContact(x)}>
                <p className="font-medium">
                  {x.title} {x.name} {x.isPrimary ? <span className="text-xs font-normal text-muted">(primary)</span> : null}
                </p>
                <p className="text-xs text-muted">{[x.role, x.mobile, x.phone, x.email].filter(Boolean).join(" · ")}</p>
              </button>
            )}
          />
          <RelatedList
            icon={<FolderKanban />}
            title="Projects"
            items={projects}
            getKey={(x) => x.id}
            viewAllHref={projects.length > 6 ? `/projects?clientId=${c.id}` : undefined}
            actions={
              canAddProject && (
                <Button size="sm" onClick={() => setNewProject(true)} data-testid="client-new-project">
                  <Plus /> New
                </Button>
              )
            }
            footer={
              projects.length > 0 && (
                <p className="border-t border-line-soft px-4 py-2 text-xs text-muted">
                  {projects.filter((x) => ["open", "in_progress"].includes(x.status)).length} open · {projects.filter((x) => x.status === "completed").length} completed
                </p>
              )
            }
            renderItem={(x) => (
              <Link to={`/projects/${x.id}`} className="flex items-start gap-2 hover:underline">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {x.code} - {x.description}
                  </p>
                  <p className="text-xs text-muted">
                    {x.divisionName}
                    {x.startDate ? ` · ${formatAppDate(x.startDate)}` : ""}
                  </p>
                </div>
                <StatusPill status={x.status} />
              </Link>
            )}
          />
          <DocRelatedList type="estimate" filter={{ clientId: c.id }} newHref={`/estimates/new?clientId=${c.id}`} />
          <DocRelatedList type="client_po" filter={{ clientId: c.id }} />
          <DocRelatedList type="invoice" filter={{ clientId: c.id }} />
          <DocRelatedList type="delivery_note" filter={{ clientId: c.id }} />
          <PaymentsRelated clientId={c.id} />
          <AttachmentsCard entityType="client" entityId={c.id} />
        </>
      }
    />
  );
}
