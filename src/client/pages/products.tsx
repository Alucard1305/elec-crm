import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDownUp, Package, Plus } from "lucide-react";
import type { ActivityItem } from "@shared/types";
import { PRODUCT_FIELDS, type FieldDef } from "@shared/entities";
import { nameKey } from "@shared/import";
import { formatAppDate, formatMoney, formatQty, parseMoney, parseQty } from "@shared/format";
import { api } from "@/lib/api";
import { usePermission, useSession } from "@/lib/session";
import { PrivateCard } from "./client-edit";
import { cn } from "@/lib/cn";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Spinner, ErrorState } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { RecordLayout, DetailsSection } from "@/components/record/details";
import { RelatedList } from "@/components/record/related-list";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { EntityFormDialog, type RefOption } from "@/components/record/entity-form";
import { AttachmentsCard } from "@/components/record/attachments";

export interface ProductRow {
  id: number;
  code: string;
  description: string;
  brand: string | null;
  category: string | null;
  unit: string;
  costPrice: number;
  costCurrency: string;
  /** Cost in QAR minor units (null when no exchange rate is set for the cost currency). */
  costQar: number | null;
  sellingPrice: number;
  stockQty: number;
  reorderLevel: number;
  isActive: number;
  updatedAt: number;
  supplierName: string | null;
  supplierId: number | null;
  superAdminOnly?: number;
  notes: string | null;
  supplierProductCode: string | null;
  addedBy: number | null;
  /** Dad #1593: this product's rate to QAR, x1000 (null = the Admin rate of the currency). */
  rateQar: number | null;
}

/** Margin on the selling price, in %, or null when it cannot be computed. */
export function marginPct(p: Pick<ProductRow, "costQar" | "sellingPrice">): number | null {
  if (p.costQar === null || !p.sellingPrice) return null;
  return ((p.sellingPrice - p.costQar) / p.sellingPrice) * 100;
}

export function MarginText({ p }: { p: Pick<ProductRow, "costQar" | "sellingPrice"> }) {
  const m = marginPct(p);
  if (m === null) return <span className="text-muted">—</span>;
  return <span className={cn("font-medium", m < 0 ? "text-danger" : m < 10 ? "text-warning" : "text-success")}>{m.toFixed(1)}%</span>;
}

export function StockText({ p }: { p: Pick<ProductRow, "stockQty" | "reorderLevel" | "unit"> }) {
  const low = p.reorderLevel > 0 && p.stockQty <= p.reorderLevel;
  return (
    <span className={cn(p.stockQty <= 0 ? "text-muted" : low ? "font-medium text-warning" : "")}>
      {formatQty(p.stockQty)} {p.unit}
    </span>
  );
}

/** Dad #1678: Admins type the day's Rate QAR in the list; it saves when they leave the box or press Enter. */
function RateQarCell({ p }: { p: Pick<ProductRow, "id" | "code" | "rateQar"> }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const shown = p.rateQar ? formatQty(p.rateQar) : "";
  const [text, setText] = useState(shown);
  const [saving, setSaving] = useState(false);
  if (!user.isSuperAdmin && !user.isAdmin) return <>{shown}</>;
  const save = async () => {
    if (text.trim() === shown) return;
    const value = text.trim() ? parseQty(text) : null;
    if (value !== null && value <= 0) return void (alert("Rate QAR must be a number above 0."), setText(shown));
    if (text.trim() && value === null) return void (alert(`"${text}" is not a number.`), setText(shown));
    setSaving(true);
    try {
      await api(`/products/${p.id}/rate-qar`, { method: "PUT", json: { value } });
      await Promise.all([qc.invalidateQueries({ queryKey: ["products"] }), qc.invalidateQueries({ queryKey: ["product", String(p.id)] })]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "The Rate QAR could not be saved.");
      setText(shown);
    } finally {
      setSaving(false);
    }
  };
  return (
    <input
      aria-label={`Rate QAR of ${p.code}`}
      inputMode="decimal"
      className="h-6 w-20 rounded border border-line bg-white px-1 text-right text-sm disabled:opacity-50"
      value={text}
      disabled={saving}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

const columns: ListColumn<ProductRow>[] = [
  {
    accessorKey: "code",
    header: "Code",
    cell: ({ row }) => (
      <Link to={`/products/${row.original.id}`} className="font-medium whitespace-nowrap text-info hover:underline">
        {row.original.code}
      </Link>
    ),
  },
  { accessorKey: "description", header: "Description", cell: ({ row }) => <DescriptionCell key={row.original.id} p={row.original} /> }, // key: rows are reused by position, so a new view or page must not keep another product's text,
  // Dad #887: "Supplier" (the linked supplier, else the brand text); sorting stays on the brand text.
  { accessorKey: "brand", header: "Supplier", cell: ({ row }) => row.original.supplierName ?? row.original.brand ?? "", exportValue: (r) => r.supplierName ?? r.brand ?? "" },
  { accessorKey: "stockQty", header: "Stock", numeric: true, cell: ({ row }) => <StockText p={row.original} />, exportValue: (r) => formatQty(r.stockQty) },
  {
    accessorKey: "costPrice",
    header: "Cost",
    numeric: true,
    cell: ({ row }) => `${row.original.costCurrency === "QAR" ? "" : row.original.costCurrency + " "}${formatMoney(row.original.costPrice)}`,
    exportValue: (r) => `${r.costCurrency} ${formatMoney(r.costPrice)}`,
  },
  // Dad #1593, #1597: the product's Rate QAR and the cost in QAR.
  { accessorKey: "rateQar", header: "Rate QAR", numeric: true, cell: ({ row }) => <RateQarCell key={`${row.original.id}-${row.original.rateQar}`} p={row.original} />, exportValue: (r) => (r.rateQar ? formatQty(r.rateQar) : "") },
  { accessorKey: "costQar", header: "Cost QAR", numeric: true, cell: ({ row }) => (row.original.costQar === null ? "" : formatMoney(Math.round(row.original.costQar))), exportValue: (r) => (r.costQar === null ? "" : formatMoney(Math.round(r.costQar))) },
  // Dad #1595: "Sell QAR".
  { accessorKey: "sellingPrice", header: "Sell QAR", numeric: true, cell: ({ getValue }) => formatMoney(getValue<number>()), exportValue: (r) => formatMoney(r.sellingPrice) },
  { id: "margin", accessorFn: (r) => marginPct(r), header: "Margin", numeric: true, cell: ({ row }) => <MarginText p={row.original} />, exportValue: (r) => marginPct(r)?.toFixed(1) ?? "" },
];

/** Dad #1589: editors change the description right in the list; it saves when the box is left. */
function DescriptionCell({ p }: { p: ProductRow }) {
  const canEdit = usePermission("products") === "edit";
  const qc = useQueryClient();
  const [value, setValue] = useState(p.description);
  const [error, setError] = useState<string | null>(null);
  if (!canEdit) return <>{p.description}</>;
  const save = async () => {
    if (value.trim() === p.description) return;
    try {
      await api(`/products/${p.id}/description`, { method: "PUT", json: { value } });
      setError(null);
      await qc.invalidateQueries({ queryKey: ["products"] });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Not saved");
    }
  };
  return (
    <textarea
      value={value}
      rows={Math.min(4, Math.max(1, Math.ceil(value.length / 70)))}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => void save()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => e.stopPropagation()}
      aria-label={`Description of ${p.code}`}
      title={error ?? undefined}
      data-testid={`product-description-${p.id}`}
      className={cn("w-full min-w-[26rem] resize-none rounded border bg-transparent px-1 py-0.5 text-sm hover:border-line focus:border-info focus:bg-white focus:outline-none", error ? "border-danger" : "border-transparent")}
    />
  );
}

function ProductFormDialog({ product, onClose, inline }: { product?: ProductRow; onClose: () => void; inline?: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const suppliers = useQuery({ queryKey: ["supplier-options"], queryFn: () => api<RefOption[]>("/suppliers/options") });
  const { user } = useSession();
  const admin = user.isSuperAdmin || user.isAdmin;
  const supplierNames = [...new Set((suppliers.data ?? []).map(supplierName))];
  // Dad #1586: User added, beside Active, set by Admins; a plain user's new products are theirs automatically.
  const users = useQuery({ queryKey: ["product-users"], queryFn: () => api<RefOption[]>("/products/users"), enabled: admin });
  // Dad #1655: a Cost QAR box beside Rate QAR, worked out as you type (the saved value until cost or rate change).
  const saved = product?.costQar ?? null;
  return (
    <EntityFormDialog
      title={inline ? "Details" : product ? `Edit ${product.code}` : "New product"}
      inline={inline}
      // Short fields three per row (Dad #1019). Dad #1690: boxes at 70% height; one row Unit, Currency, Cost currency, Rate QAR, Cost QAR (cost and Cost QAR wider), the next Sell QAR, Stock quantity, Reorder level.
      gridClassName="[&_input:not([type=checkbox])]:h-[22px] [&_select]:h-[22px] [&>:has(#product-category)_button]:h-[22px] lg:grid-cols-12 lg:gap-x-3 lg:[&>*]:col-span-4 lg:[&>[data-wide]]:col-span-12 lg:[&>:has(#product-unit)]:col-span-2 lg:[&>:has(#product-unit)]:col-start-1 lg:[&>:has(#product-costCurrency)]:col-span-2 lg:[&>:has(#product-costPrice)]:col-span-3 lg:[&>:has(#product-rateQar)]:col-span-2 lg:[&>:has(#product-costQarView)]:col-span-3 lg:[&>:has(#product-sellingPrice)]:col-span-2 lg:[&>:has(#product-sellingPrice)]:col-start-1 lg:[&>:has(#product-stockQty)]:col-span-3 lg:[&>:has(#product-reorderLevel)]:col-span-2 lg:[&>:has(#product-defaultSupplierId)]:col-start-1"
      fields={FORM_FIELDS}
      initial={product ? { ...product, defaultSupplierId: product.supplierId, isActive: Boolean(product.isActive), costQarView: saved === null ? "" : formatMoney(Math.round(saved)) } : null}
      idPrefix="product"
      submitLabel={product ? undefined : "Create product"}
      refOptions={{ defaultSupplierId: suppliers.data ?? [], addedBy: users.data ?? [] }}
      // Dad #1599: Supplier / brand suggests names from Suppliers (typing part of a name is enough); a name that matches a supplier links it as Main supplier.
      custom={{
        brand: (value, set) => (
          <>
            <Input id="product-brand" list="product-brand-suppliers" value={value} onChange={(e) => set(e.target.value)} autoComplete="off" />
            <datalist id="product-brand-suppliers">
              {supplierNames.map((n) => (
                <option key={n} value={n} />
              ))}
            </datalist>
          </>
        ),
        costQarView: (value) => <Input id="product-costQarView" value={value} readOnly tabIndex={-1} className="bg-canvas text-right" />,
      }}
      onValuesChange={(v, key) => {
        if (key === "costPrice" || key === "rateQar" || key === "costCurrency") return { ...v, costQarView: liveCostQar(v) };
        if (key !== "brand") return;
        const k = nameKey(String(v.brand ?? ""));
        const hit = k ? suppliers.data?.find((o) => nameKey(supplierName(o)) === k) : undefined;
        return hit ? { ...v, defaultSupplierId: String(hit.value) } : v;
      }}
      hide={(key) => (key === "addedBy" || key === "isActive") && !admin} // Dad #1645: Active is for Admins too
      hints={{ stockQty: product ? "Changing it records a stock correction." : "Opening stock.", rateQar: "Cost QAR = cost currency × rate" }}
      onSubmit={async ({ costQarView: _, ...json }) => {
        if (product) {
          await api(`/products/${product.id}`, { method: "PUT", json });
          await qc.invalidateQueries({ queryKey: ["product", String(product.id)] });
        } else {
          const r = await api<{ id: number }>("/products", { method: "POST", json });
          navigate(`/products/${r.id}`);
        }
        await qc.invalidateQueries({ queryKey: ["products"] });
      }}
      onClose={onClose}
    />
  );
}

/** Dad #1655: the product form with a read-only Cost QAR box after Rate QAR (not sent to the server).
 *  Dad #1690: Currency before the cost, which the form calls "Cost currency" (labels only here: import matches the shared ones). */
const FORM_FIELDS: FieldDef[] = PRODUCT_FIELDS.flatMap((f): FieldDef[] => {
  if (f.key === "costPrice") return [];
  if (f.key === "costCurrency") return [{ ...f, label: "Currency" }, { ...PRODUCT_FIELDS.find((p) => p.key === "costPrice")!, label: "Cost currency" }];
  if (f.key === "rateQar") return [f, { key: "costQarView", col: "", label: "Cost QAR", kind: "text" }];
  return [f];
});

/** Cost QAR from the typed cost and rate; a QAR cost needs no rate. Blank when it cannot be worked out. */
function liveCostQar(v: Record<string, string | boolean>): string {
  const cost = parseMoney(String(v.costPrice ?? ""));
  const rate = v.costCurrency === "QAR" ? 1000 : parseQty(String(v.rateQar ?? ""));
  return cost === null || !rate ? "" : formatMoney(Math.round((cost * rate) / 1000));
}

/** Supplier options are labelled "NAME (CODE)". */
const supplierName = (o: RefOption) => o.label.replace(/ \([^)]*\)$/, "");

export function ProductsListPage() {
  const canEdit = usePermission("products") === "edit";
  const [creating, setCreating] = useState(false);
  const [params] = useSearchParams();
  const supplierId = params.get("supplierId") ?? undefined;
  return (
    <>
      {creating && <ProductFormDialog onClose={() => setCreating(false)} />}
      <DataTable<ProductRow>
        title="Products"
        icon={<Package />}
        endpoint="/products"
        queryKey="products"
        columns={columns}
        initialSort={[{ id: "code", desc: false }]}
        views={[
          { key: "all", label: "All products", params: {} },
          { key: "stock", label: "In stock", params: { inStock: "1" } },
          { key: "low", label: "Low stock (reorder)", params: { lowStock: "1" } },
          { key: "noprice", label: "Without selling price", params: { noPrice: "1" } },
          // Dad #1597: purchase prices in EUR or USD, with their Rate QAR.
          // Dad #1651: their Cost column says the currency.
          { key: "eur", label: "Purchase prices in EUR", params: { currency: "EUR" }, headers: { costPrice: "Cost EUR" } },
          { key: "usd", label: "Purchase prices in USD", params: { currency: "USD" }, headers: { costPrice: "Cost USD" } },
          { key: "aed", label: "Purchase prices in AED", params: { currency: "AED" }, headers: { costPrice: "Cost AED" } }, // Dad #1659
          { key: "inactive", label: "Inactive products", params: { inactive: "1" } },
        ]}
        extraParams={{ supplierId }}
        searchClassName="sm:w-[44rem]"
        rowHref={(r) => `/products/${r.id}`}
        actions={
          canEdit && (
            <Button variant="neutral" onClick={() => setCreating(true)} data-testid="new-product">
              <Plus /> New product
            </Button>
          )
        }
        mobileTitle={(r) => `${r.code} · ${r.description}`}
        mobileSubtitle={(r) => (
          <span>
            QAR {formatMoney(r.sellingPrice)} · <StockText p={r} />
          </span>
        )}
      />
    </>
  );
}

interface ProductDetail {
  product: ProductRow & { supplierCode: string | null };
  movements: { id: number; qty: number; reason: string; date: string; notes: string | null; divisionName: string | null }[];
  activity: ActivityItem[];
}

const REASONS: Record<string, string> = {
  opening: "Opening stock",
  adjustment: "Correction",
  delivery_note: "Delivered to client",
  supplier_po_receipt: "Received from supplier",
};

export function ProductRecordPage() {
  const { id } = useParams();
  const canEdit = usePermission("products") === "edit";
  const { user } = useSession();
  const q = useQuery({ queryKey: ["product", id], queryFn: () => api<ProductDetail>(`/products/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message="This product could not be loaded." onRetry={() => q.refetch()} />;
  const { product: p, movements, activity } = q.data;
  const cost = `${p.costCurrency} ${formatMoney(p.costPrice)}`;
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<Package />}
          objectLabel={p.brand ? `Product · ${p.brand}` : "Product"}
          title={`${p.code} · ${p.description}`}
          fields={[
            { label: "Sell QAR", value: formatMoney(p.sellingPrice) },
            { label: "Cost", value: cost },
            { label: "Cost QAR", value: p.costQar === null ? "—" : formatMoney(Math.round(p.costQar)) },
            { label: "Margin", value: <MarginText p={p} /> },
            { label: "In stock", value: <StockText p={p} /> },
            { label: "Supplier", value: p.supplierId ? <Link to={`/suppliers/${p.supplierId}`} className="text-info hover:underline">{p.supplierName}</Link> : null },
          ]}
        />
      }
      main={
        <>
          {/* Editors change the details in place, no Edit button (Dad #1010, as projects #977). */}
          {canEdit ? (
            <ProductFormDialog key={String(p.updatedAt ?? p.id)} product={p} inline onClose={() => {}} />
          ) : (
          <DetailsSection
            fields={[
              { label: "Product code internal", value: p.code },
              { label: "Product code supplier", value: p.supplierProductCode },
              { label: "Notes", value: p.notes },
              { label: "Description", value: p.description },
              { label: "Supplier / brand", value: p.brand },
              { label: "Category", value: p.category },
              { label: "Unit", value: p.unit },
              { label: "Status", value: <StatusPill status={p.isActive ? "active" : "inactive"} /> },
              { label: "Cost currency", value: cost },
              { label: "Cost in QAR", value: p.costQar === null ? <span className="text-muted">Set the {p.costCurrency} exchange rate in Admin</span> : `QAR ${formatMoney(Math.round(p.costQar))}` },
              { label: "Rate QAR", value: p.rateQar ? formatQty(p.rateQar) : null },
              { label: "Sell QAR", value: formatMoney(p.sellingPrice) },
              { label: "Margin", value: <MarginText p={p} /> },
              { label: "Stock", value: <StockText p={p} /> },
              { label: "Reorder level", value: p.reorderLevel ? `${formatQty(p.reorderLevel)} ${p.unit}` : null },
            ]}
          />
          )}
          {user.isSuperAdmin && <PrivateCard client={{ id: p.id, code: p.code, name: p.description, status: "active", super_admin_only: p.superAdminOnly ? 1 : 0 }} base="/products" noun="product" queryKey="product" />}
          <ActivityTimeline items={activity} />
        </>
      }
      side={
        <>
        {/* Dad #1291, #1307: Photo 1 and Photo 2, then supplier offers (PDF), documents and screenshots. */}
        <AttachmentsCard entityType="product_photo" entityId={p.id} title="Photos" photos />
        <AttachmentsCard entityType="product" entityId={p.id} title="Offers, documents and screenshots" />
        <RelatedList
          icon={<ArrowDownUp />}
          title="Stock movements"
          items={movements}
          getKey={(x) => x.id}
          showAll
          emptyText="No stock movements yet."
          renderItem={(m) => (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{REASONS[m.reason] ?? m.reason}</p>
                <p className="text-xs text-muted">{[formatAppDate(m.date), m.divisionName, m.notes].filter(Boolean).join(" · ")}</p>
              </div>
              <span className={cn("num font-medium", m.qty < 0 ? "text-danger" : "text-success")}>
                {m.qty > 0 ? "+" : ""}
                {formatQty(m.qty)}
              </span>
            </div>
          )}
        />
        </>
      }
    />
  );
}
