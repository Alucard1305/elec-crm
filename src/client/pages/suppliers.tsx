import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Factory, Package, Plus, UserRound } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { SUPPLIER_CONTACT_FIELDS, SUPPLIER_FIELDS } from "@shared/entities";
import { formatAppDate, formatMoney, formatQty } from "@shared/format";
import { api } from "@/lib/api";
import { useSession, usePermission } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { RowDeleteCell } from "@/components/list/row-delete";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Spinner, ErrorState } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { RecordLayout, DetailsSection } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { DocRelatedList } from "./documents";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { EntityFormDialog, type RefOption } from "@/components/record/entity-form";
import { AttachmentsCard } from "@/components/record/attachments";
import { ClientDeleteCard, ContactDialog, PrivateCard, type ClientRow, type ContactRow } from "./client-edit";

interface SupplierListRow {
  id: number;
  code: string;
  name: string;
  country: string;
  city: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  status: string;
  productCount: number;
  updatedAt: number;
}

const columns: ListColumn<SupplierListRow>[] = [
  {
    accessorKey: "code",
    header: "Code",
    cell: ({ row }) => (
      <Link to={`/suppliers/${row.original.id}`} className="font-medium text-info hover:underline">
        {row.original.code}
      </Link>
    ),
  },
  { accessorKey: "name", header: "Company name" },
  { accessorKey: "city", header: "City" },
  { accessorKey: "country", header: "Country" },
  { accessorKey: "currency", header: "Currency" },
  { accessorKey: "phone", header: "Phone" },
  { accessorKey: "productCount", header: "Products", numeric: true },
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
  { accessorKey: "updatedAt", header: "Last modified", cell: ({ getValue }) => formatAppDate(getValue<number>()), exportValue: (r) => formatAppDate(r.updatedAt) },
];

/** Dad #1318: DELETE at the end of each row (Super Admins), like Projects and Tenants. */
const deleteColumn: ListColumn<SupplierListRow> = {
  id: "delete",
  header: "",
  cell: ({ row }) => (
    <RowDeleteCell
      path={`/suppliers/${row.original.id}`}
      queryKey="suppliers"
      title={`Delete ${row.original.code} · ${row.original.name}?`}
      note="The supplier leaves the lists. Its purchase orders, RFQs and products keep their history."
      testId={`supplier-delete-${row.original.id}`}
    />
  ),
  exportValue: () => "",
};

function SupplierFormDialog({ supplier, onClose, inline }: { supplier?: ClientRow; onClose: () => void; inline?: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  // Dad #1657: User added, set by Admins (as on products); a plain user's new suppliers are theirs automatically.
  const { user } = useSession();
  const admin = user.isSuperAdmin || user.isAdmin;
  const users = useQuery({ queryKey: ["product-users"], queryFn: () => api<RefOption[]>("/products/users"), enabled: admin });
  // Dad #1683 (replaces #1311): a new supplier gets the next running number, which can still be changed.
  const next = useQuery({ queryKey: ["suppliers-next-code"], queryFn: () => api<{ code: string }>("/suppliers/next-code"), enabled: !supplier, staleTime: 0 });
  if (!supplier && next.isLoading) return null;
  return (
    <EntityFormDialog
      title={inline ? "Details" : supplier ? `Edit ${supplier.code} · ${supplier.name}` : "New supplier"}
      inline={inline}
      // Six columns: Company name two thirds with Status and Supplier code beside it (Dad #1160); Address two thirds;
      // Code, Country, Status, Currency, City and PO Box half of the old width (Dad #1236); Address half, Attention beside it (Dad #1299).
      gridClassName={
        "lg:grid-cols-6 lg:[&>*]:col-span-2 lg:[&>[data-wide]]:col-span-6 lg:[&>:has(#supplier-name)]:col-span-4 lg:[&>:has(#supplier-address)]:col-span-2 " +
        "lg:[&>:has(:is(#supplier-code,#supplier-country,#supplier-status,#supplier-currency,#supplier-city,#supplier-poBox))]:col-span-1"
      }
      fields={SUPPLIER_FIELDS}
      initial={supplier ?? { code: next.data?.code ?? "" }}
      idPrefix="supplier"
      submitLabel={supplier ? undefined : "Create supplier"}
      refOptions={{ addedBy: users.data ?? [] }}
      hide={(key) => key === "addedBy" && !admin}
      // No note under Supplier code (Dad #1145).
      onSubmit={async (json) => {
        if (supplier) {
          await api(`/suppliers/${supplier.id}`, { method: "PUT", json });
          await qc.invalidateQueries({ queryKey: ["supplier", String(supplier.id)] });
        } else {
          const r = await api<{ id: number }>("/suppliers", { method: "POST", json });
          navigate(`/suppliers/${r.id}`);
        }
        await qc.invalidateQueries({ queryKey: ["suppliers"] });
      }}
      onClose={onClose}
    />
  );
}

export function SuppliersListPage() {
  const { user } = useSession();
  const canEdit = usePermission("suppliers") === "edit";
  const [creating, setCreating] = useState(false);
  return (
    <>
      {creating && <SupplierFormDialog onClose={() => setCreating(false)} />}
      <DataTable<SupplierListRow>
        title="Suppliers"
        icon={<Factory />}
        endpoint="/suppliers"
        queryKey="suppliers"
        columns={user?.isSuperAdmin ? [...columns, deleteColumn] : columns}
        initialSort={[{ id: "name", desc: false }]}
        views={[
          { key: "active", label: "Active suppliers", params: { status: "active" } },
          { key: "all", label: "All suppliers", params: {} },
          { key: "local", label: "In Qatar", params: { local: "1" } },
          { key: "abroad", label: "Abroad (EUR/USD)", params: { abroad: "1" } },
        ]}
        rowHref={(r) => `/suppliers/${r.id}`}
        actions={
          canEdit && (
            <Button variant="neutral" onClick={() => setCreating(true)} data-testid="new-supplier">
              <Plus /> New supplier
            </Button>
          )
        }
        mobileTitle={(r) => `${r.code} · ${r.name}`}
        mobileSubtitle={(r) => (
          <span className="flex items-center gap-2">
            {r.city ?? r.country} · {r.currency} <StatusPill status={r.status} />
          </span>
        )}
      />
    </>
  );
}

interface SupplierDetail {
  supplier: ClientRow;
  contacts: ContactRow[];
  products: { id: number; code: string; description: string; brand: string | null; unit: string; costPrice: number; costCurrency: string; stockQty: number }[];
  activity: ActivityItem[];
}

export function SupplierRecordPage() {
  const { id } = useParams();
  const { user } = useSession();
  const canEdit = usePermission("suppliers") === "edit";
  const [contact, setContact] = useState<ContactRow | "new" | null>(null);
  const q = useQuery({ queryKey: ["supplier", id], queryFn: () => api<SupplierDetail>(`/suppliers/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="This supplier could not be loaded." onRetry={() => q.refetch()} />;
  const { supplier: s, contacts, products, activity } = q.data;
  const primary = contacts.find((x) => x.isPrimary) ?? contacts[0];
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Factory />}
          objectLabel="Supplier"
          title={`${s.code} · ${s.name}`}
          actions={
            <>
              <Button variant="brand" disabled title="Arrives in Phase 3">
                New RFQ
              </Button>
            </>
          }
          fields={[
            { label: "Code", value: s.code },
            { label: "Country", value: s.country },
            { label: "Currency", value: s.currency },
            { label: "Main contact", value: primary ? `${primary.title ?? ""} ${primary.name}`.trim() : null },
            { label: "Phone", value: s.phone },
          ]}
        />
      }
      main={
        <>
          {/* Editors change the details in place, no Edit button (Dad #1010, as projects #977). */}
          {canEdit ? (
            <SupplierFormDialog key={String(s.updated_at ?? s.id)} supplier={s} inline onClose={() => {}} />
          ) : (
          <DetailsSection
            fields={[
              { label: "Company name", value: s.name },
              { label: "Supplier code", value: s.code },
              { label: "Country", value: s.country },
              { label: "Currency", value: s.currency },
              { label: "Address", value: s.address },
              { label: "Attention", value: s.attention },
              { label: "PO Box", value: s.po_box },
              { label: "City", value: s.city },
              { label: "Email", value: s.email },
              { label: "Phone", value: s.phone },
              { label: "Website", value: s.website },
              { label: "Payment terms", value: s.payment_terms },
              { label: "Status", value: <StatusPill status={s.status} /> },
              { label: "Notes", value: s.notes, wide: true },
            ]}
          />
          )}
          <ActivityTimeline items={activity} />
          {user.isSuperAdmin && <PrivateCard client={s} base="/suppliers" noun="supplier" queryKey="supplier" />}
          {user.isSuperAdmin && <ClientDeleteCard client={s} projectCount={0} base="/suppliers" listPath="/suppliers" noun="supplier" queryKey="suppliers" />}
          {contact && (
            <ContactDialog
              base={`/suppliers/${s.id}`}
              queryKey={["supplier", String(s.id)]}
              fields={SUPPLIER_CONTACT_FIELDS}
              contact={contact === "new" ? null : contact}
              onClose={() => setContact(null)}
            />
          )}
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
                <Button size="sm" onClick={() => setContact("new")} data-testid="add-supplier-contact">
                  <Plus /> Add
                </Button>
              )
            }
            renderItem={(x) => (
              <button type="button" className="block w-full text-start disabled:cursor-default" disabled={!canEdit} onClick={() => setContact(x)}>
                <p className="font-medium">
                  {x.title} {x.name} {x.isPrimary ? <span className="text-xs font-normal text-muted">(main)</span> : null}
                </p>
                <p className="text-xs text-muted">{[x.role, x.phone, x.email].filter(Boolean).join(" · ")}</p>
              </button>
            )}
          />
          <RelatedList
            icon={<Package />}
            title="Products"
            items={products}
            getKey={(x) => x.id}
            viewAllHref={`/products?supplierId=${s.id}`}
            renderItem={(x) => (
              <Link to={`/products/${x.id}`} className="block hover:underline">
                <p className="truncate font-medium">
                  {x.code} · {x.description}
                </p>
                <p className="text-xs text-muted">
                  Cost {x.costCurrency} {formatMoney(x.costPrice)} · Stock {formatQty(x.stockQty)} {x.unit}
                </p>
              </Link>
            )}
          />
          <DocRelatedList
            type="rfq"
            filter={{ supplierId: s.id }}
            newHref={`/rfqs/new?supplierId=${s.id}`}
          />
          <DocRelatedList
            type="supplier_po"
            filter={{ supplierId: s.id }}
            newHref={`/supplier-pos/new?supplierId=${s.id}`}
          />
          <AttachmentsCard entityType="supplier" entityId={s.id} />
        </>
      }
    />
  );
}
