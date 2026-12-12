import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { Armchair, Building2, Landmark, Plus, Receipt as ReceiptIcon, ShieldCheck } from "lucide-react";
import { type DueRow, CHARGE_TYPES, CHARGE_TYPE_LABEL, DEPOSIT_TYPES, MAINTENANCE_CATEGORIES, monthCell, type RentInvoice, RENT_MODES, RENT_MODE_LABEL, yearMonths, type MonthCell } from "@shared/rentals";
import { formatAppDate, formatMoney, parseMoney, tidyMoney, todayInQatar } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { StatusPill } from "@/components/ui/status-pill";
import { ErrorBox } from "@/components/record/entity-form";
import { AttachmentsCard } from "@/components/record/attachments";
import { ClientPicker } from "@/components/record/client-picker";

interface Property { id: number; code: string; description: string; landlord: string | null; groundRent: number | null }
interface Unit { id: number; projectId: number; code: string; description: string | null; unitType: string | null; areaSqm: number | null; ownerRent: number | null; monthlyCosts: number | null; proposedRent: number | null; notes: string | null; furnished: boolean; tenantPaysKahramaa: boolean; tenantPaysWifi: boolean }
interface Lease {
  id: number; unitId: number; clientId: number | null; tenantName: string; nationality: string | null; qatariId: string | null; passport: string | null; mobile: string | null; email: string | null;
  startDate: string; endDate: string | null; monthlyRent: number; deposit: number | null; depositType: string | null; depositReturnedDate: string | null; paymentMode: string | null; notes: string | null;
}
interface Receipt { leaseId: number; month: string; amount: number; paidDate: string | null; mode: string | null; reference: string | null; bounced: boolean }
interface Cost { id: number; number: string | null; projectId: number; unitId: number | null; expenseDate: string; category: string; description: string; status: string; amount: number }
interface Charge { id: number; leaseId: number; chargeDate: string; month: string; type: (typeof CHARGE_TYPES)[number]; description: string | null; amount: number; paidDate: string | null; invoiceId: number | null; invoiceNumber: string | null; invoicePaymentStatus: string | null }
interface Furniture { id: number; projectId: number; unitId: number | null; itemDate: string; code: string | null; description: string; quantity: number; unitCost: number | null; supplier: string | null; cashRef: string | null; replacedDate: string | null; notes: string | null }
interface Data { year: number; canEdit: boolean; properties: Property[]; units: Unit[]; leases: Lease[]; receipts: Receipt[]; rentInvoices: RentInvoice[]; costs: Cost[]; charges: Charge[]; furniture: Furniture[] }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const qar = (n: number | null | undefined) => (n == null ? "" : formatMoney(n));
const money = (s: string) => (s.trim() ? parseMoney(s) : null);
/** Compact QAR for the grid: 12,500.00 → "12.5k"; zero → "—". */
const fmtK = (n: number) => (n === 0 ? "—" : Math.abs(n) >= 100_000 ? `${(n / 100_000).toFixed(1).replace(/\.0$/, "")}k` : String(Math.round(n / 100)));

/** Urban Capital rentals (Dad #484/#488/#490): occupancy and rent received per unit and month, with units, contracts and tenants. */
export function RentalsPage() {
  const { division } = useSession();
  const thisYear = Number(todayInQatar().slice(0, 4));
  const thisMonth = todayInQatar().slice(0, 7);
  const [year, setYear] = useState(thisYear);
  const [unit, setUnit] = useState<Partial<Unit> | null>(null);
  const [lease, setLease] = useState<Partial<Lease> | null>(null);
  const [rent, setRent] = useState<{ lease: Lease; month: string } | null>(null);
  const [detail, setDetail] = useState<string | null>(null);
  const [charge, setCharge] = useState<Partial<Charge> | null>(null);
  const [item, setItem] = useState<Partial<Furniture> | null>(null);
  const isUc = division?.slug === "urban-capital";
  const q = useQuery({ queryKey: ["rentals", year], queryFn: () => api<Data>(`/rentals?year=${year}`), enabled: isUc });

  if (!isUc) return <EmptyState icon={<ShieldCheck />} title="Rentals are in Urban Capital." body="Switch the company to Urban Capital." />;
  const d = q.data;
  const months = yearMonths(year);
  const leasesOf = (unitId: number) => d?.leases.filter((l) => l.unitId === unitId) ?? [];
  const cells = new Map(d?.units.map((u) => [u.id, months.map((m) => monthCell(leasesOf(u.id), d.receipts, m, d.rentInvoices))]) ?? []);
  const nUnits = d?.units.length ?? 0;
  const letIn = (i: number) => [...cells.values()].filter((c) => c[i]!.status !== "empty").length;
  const costIn = (m: string) => (d?.costs ?? []).filter((x) => x.status === "approved" && x.expenseDate.startsWith(m)).reduce((t, x) => t + x.amount, 0);
  const receivedIn = (i: number) => [...cells.values()].reduce((t, c) => t + (c[i]!.status === "empty" ? 0 : (c[i] as { received: number }).received), 0);
  const totals = [...cells.values()].flat().reduce((t, c) => (c.status === "empty" ? t : { due: t.due + c.due, received: t.received + c.received }), { due: 0, received: 0 });

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          icon={<Building2 />}
          title="Rentals"
          count={nUnits}
          actions={
            <>
              <Select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="Year" data-testid="rentals-year">
                {[thisYear + 1, thisYear, thisYear - 1, thisYear - 2, thisYear - 3].map((y) => (
                  <option key={y} value={y}>{y}</option>
                ))}
              </Select>
              {d?.canEdit && (
                <>
                  <Button onClick={() => setUnit({})} data-testid="unit-new"><Plus className="size-4" /> New unit</Button>
                  <Button onClick={() => setLease({})} disabled={!nUnits} data-testid="lease-new"><Plus className="size-4" /> New contract</Button>
                </>
              )}
            </>
          }
        />
        <p className="px-4 pb-3 text-muted">
          Each property is an Urban Capital project. Click a unit to edit it and see its contracts, click a month to record the rent.
          {d && nUnits > 0 && <span className="ms-2 font-medium text-ink">Year {year}: received QAR {qar(totals.received)} of {qar(totals.due)} due.</span>}
        </p>
        {!d && q.isLoading ? (
          <Spinner />
        ) : q.isError || !d ? (
          <ErrorState message={q.error instanceof ApiError ? q.error.message : "The rentals could not be loaded."} onRetry={() => q.refetch()} />
        ) : nUnits === 0 ? (
          <EmptyState title="No units yet" body={d.properties.length ? "Add the first unit with New unit." : "First create the property as a project in Urban Capital, then add its units here."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm" data-testid="rentals-grid">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-4 text-start font-semibold">Unit</th>
                  <th className="px-3 text-start font-semibold">Tenant now</th>
                  <th className="px-3 text-end font-semibold">Rent</th>
                  {months.map((m, i) => (
                    <th key={m} className="px-1 text-center font-semibold">
                      <button className="hover:text-brand hover:underline" onClick={() => setDetail(m)} title="Month detail: rent and costs" data-testid={`month-${m}`}>{MONTHS[i]}</button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {d.properties.filter((p) => d.units.some((u) => u.projectId === p.id)).map((p) => (
                  <PropertyRows key={p.id} property={p} units={d.units.filter((u) => u.projectId === p.id)} cells={cells} months={months} thisMonth={thisMonth}
                    current={(u) => leasesOf(u.id).find((l) => l.startDate.slice(0, 7) <= thisMonth && (!l.endDate || l.endDate.slice(0, 7) >= thisMonth))}
                    onUnit={setUnit} onMonth={(c, m) => c.status !== "empty" && d.canEdit && setRent({ lease: d.leases.find((l) => l.id === c.leaseId)!, month: m })} />
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-line text-xs text-ink-2">
                  <td className="h-9 px-4 font-semibold" colSpan={3}>Occupancy</td>
                  {months.map((m, i) => <td key={m} className="px-1 text-center font-semibold" data-testid={`occ-${m}`}>{Math.round((letIn(i) / nUnits) * 100)}%</td>)}
                </tr>
                <tr className="text-xs text-ink-2">
                  <td className="h-8 px-4" colSpan={3}>Rent received</td>
                  {months.map((m, i) => <td key={m} className="px-1 text-center">{fmtK(receivedIn(i))}</td>)}
                </tr>
                <tr className="text-xs text-ink-2">
                  <td className="h-8 px-4" colSpan={3}>Costs (approved expenses)</td>
                  {months.map((m) => <td key={m} className="px-1 text-center">{fmtK(costIn(m))}</td>)}
                </tr>
                <tr className="border-t border-line-soft text-xs">
                  <td className="h-8 px-4 font-semibold" colSpan={3}>Net</td>
                  {months.map((m, i) => {
                    const net = receivedIn(i) - costIn(m);
                    return <td key={m} className={`px-1 text-center font-semibold ${net < 0 ? "text-danger" : ""}`} data-testid={`net-${m}`}>{fmtK(net)}</td>;
                  })}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      {d?.canEdit && nUnits > 0 && <RentDueCard data={d} onLease={setLease} />}
      {d && nUnits > 0 && <ChargesCard data={d} onOpen={setCharge} />}
      {d && nUnits > 0 && <DepositsCard data={d} onOpen={setLease} />}
      {d && d.properties.length > 0 && <FurnitureCard data={d} onOpen={setItem} />}
      {item && d && <FurnitureModal item={item} data={d} onClose={() => setItem(null)} />}
      {unit && d && <UnitModal unit={unit} data={d} onClose={() => setUnit(null)} onLease={(l) => { setUnit(null); setLease(l); }} />}
      {lease && d && <LeaseModal lease={lease} data={d} onClose={() => setLease(null)} />}
      {detail && d && <MonthModal month={detail} data={d} cells={cells} months={months} onClose={() => setDetail(null)} />}
      {charge && d && <ChargeModal charge={charge} data={d} onClose={() => setCharge(null)} />}
      {rent && d && <RentModal lease={rent.lease} month={rent.month} receipt={d.receipts.find((r) => r.leaseId === rent.lease.id && r.month === rent.month)} onClose={() => setRent(null)} />}
    </div>
  );
}

const CELL: Record<MonthCell["status"], string> = {
  empty: "bg-[#f1f1ef] text-muted",
  paid: "bg-[#dcf2e3] text-[#14532d]",
  part: "bg-[#fdf0d5] text-[#7a4b00]",
  due: "bg-white text-ink-2 ring-1 ring-inset ring-line",
  bounced: "bg-[#fddde3] text-[#8e030f]",
};

function PropertyRows({ property, units, cells, months, thisMonth, current, onUnit, onMonth }: {
  property: Property; units: Unit[]; cells: Map<number, MonthCell[]>; months: string[]; thisMonth: string;
  current: (u: Unit) => Lease | undefined; onUnit: (u: Unit) => void; onMonth: (c: MonthCell, month: string) => void;
}) {
  return (
    <>
      <tr className="border-b border-line-soft bg-[#fafaf9]">
        <td className="h-8 px-4 text-xs font-semibold" colSpan={15}>
          {property.code} · {property.description}
          {(property.landlord || property.groundRent != null) && (
            <span className="ms-2 font-normal text-muted">
              {[property.landlord, property.groundRent != null && `ground rent QAR ${qar(property.groundRent)} / month`].filter(Boolean).join(" · ")}
            </span>
          )}
        </td>
      </tr>
      {units.map((u) => {
        const now = current(u);
        return (
          <tr key={u.id} className="border-b border-line-soft">
            <td className="h-10 px-4">
              <button className="font-medium text-brand hover:underline" onClick={() => onUnit(u)} data-testid={`unit-${u.code}`}>{u.code}</button>
              {u.description && <span className="block text-xs text-muted">{u.description}</span>}
            </td>
            <td className="px-3">{now?.tenantName ?? <span className="text-muted">Empty</span>}</td>
            <td className="px-3 text-end whitespace-nowrap">{qar(now?.monthlyRent)}</td>
            {cells.get(u.id)!.map((c, i) => {
              const m = months[i]!;
              const late = c.status === "due" && m <= thisMonth;
              const label = c.status === "empty" ? "—" : c.status === "paid" ? "✓" : c.status === "bounced" ? "B" : c.status === "part" ? "½" : late ? "!" : "";
              const title = c.status === "empty" ? "Empty" : `${c.tenantName}: received ${qar(c.received)} of ${qar(c.due)}${c.status === "bounced" ? " (cheque bounced)" : ""}`;
              return (
                <td key={m} className="px-0.5 py-1">
                  <button title={title} onClick={() => onMonth(c, m)} data-testid={`cell-${u.code}-${m}`}
                    className={`h-7 w-full rounded text-xs font-semibold ${late ? "bg-white text-danger ring-1 ring-inset ring-[#f5b5bf]" : CELL[c.status]}`}>{label}</button>
                </td>
              );
            })}
          </tr>
        );
      })}
    </>
  );
}

/** Shared save logic: POST for new, PUT for existing, refresh the grid. */
function useSave(onDone: () => void) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = async (path: string, method: "POST" | "PUT" | "DELETE", json?: unknown) => {
    setError(null);
    setSaving(true);
    try {
      await api(path, { method, json });
      await qc.invalidateQueries({ queryKey: ["rentals"] });
      onDone();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Saving failed.");
    } finally {
      setSaving(false);
    }
  };
  return { error, setError, saving, save };
}

function UnitModal({ unit, data, onClose, onLease }: { unit: Partial<Unit>; data: Data; onClose: () => void; onLease: (l: Partial<Lease>) => void }) {
  const [u, setU] = useState({
    projectId: unit.projectId ?? data.properties[0]?.id ?? 0, code: unit.code ?? "", description: unit.description ?? "", unitType: unit.unitType ?? "",
    areaSqm: unit.areaSqm?.toString() ?? "", ownerRent: qar(unit.ownerRent), monthlyCosts: qar(unit.monthlyCosts), proposedRent: qar(unit.proposedRent), notes: unit.notes ?? "",
    furnished: unit.furnished ?? false, tenantPaysKahramaa: unit.tenantPaysKahramaa ?? false, tenantPaysWifi: unit.tenantPaysWifi ?? false,
  });
  const { error, setError, saving, save } = useSave(onClose);
  const set = (k: keyof typeof u, v: string | number | boolean) => setU((x) => ({ ...x, [k]: v }));
  const leases = data.leases.filter((l) => l.unitId === unit.id);
  const submit = () => {
    const m = { ownerRent: money(u.ownerRent), monthlyCosts: money(u.monthlyCosts), proposedRent: money(u.proposedRent) };
    if (!u.code.trim()) return setError("Enter the unit code, for example 1174-1-10.");
    if (Object.entries(m).some(([k, v]) => v === null && u[k as keyof typeof u] !== "")) return setError("Check the amounts.");
    const json = { ...u, ...m, areaSqm: u.areaSqm.trim() ? Number(u.areaSqm) : null };
    void save(unit.id ? `/rentals/units/${unit.id}` : "/rentals/units", unit.id ? "PUT" : "POST", json);
  };
  const cost = (money(u.ownerRent) ?? 0) + (money(u.monthlyCosts) ?? 0);
  const rent = leases.find((l) => !l.endDate || l.endDate >= todayInQatar())?.monthlyRent ?? money(u.proposedRent);

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={unit.id ? `Unit ${unit.code}` : "New unit"}
      footer={<><Button onClick={onClose}>Close</Button>{data.canEdit && <Button variant="brand" onClick={submit} disabled={saving} data-testid="unit-save">Save</Button>}</>}>
      <FormGrid>
        <Field label="Property (Urban Capital project)" htmlFor="u-project" required wide>
          <Select id="u-project" value={u.projectId} onChange={(e) => set("projectId", Number(e.target.value))}>
            {data.properties.map((p) => <option key={p.id} value={p.id}>{p.code} - {p.description}</option>)}
          </Select>
        </Field>
        <Field label="Unit code" htmlFor="u-code" required><Input id="u-code" value={u.code} onChange={(e) => set("code", e.target.value)} placeholder="1174-1-10" /></Field>
        <Field label="Type (BHK, studio…)" htmlFor="u-type"><Input id="u-type" value={u.unitType} onChange={(e) => set("unitType", e.target.value)} /></Field>
        <Field label="Description" htmlFor="u-desc" wide><Input id="u-desc" value={u.description} onChange={(e) => set("description", e.target.value)} /></Field>
        <Field label="Area (sqm)" htmlFor="u-area"><Input id="u-area" inputMode="decimal" value={u.areaSqm} onChange={(e) => set("areaSqm", e.target.value)} /></Field>
        <Field label="Proposed rent / month (QAR)" htmlFor="u-proposed"><Input id="u-proposed" inputMode="decimal" value={u.proposedRent} onChange={(e) => set("proposedRent", e.target.value)} onBlur={(e) => set("proposedRent", tidyMoney(e.target.value))} /></Field>
        <Field label="Cost of the unit / month (paid to owner)" htmlFor="u-owner"><Input id="u-owner" inputMode="decimal" value={u.ownerRent} onChange={(e) => set("ownerRent", e.target.value)} onBlur={(e) => set("ownerRent", tidyMoney(e.target.value))} /></Field>
        <Field label="Other fixed costs / month (office, Kahramaa, wifi…)" htmlFor="u-costs"><Input id="u-costs" inputMode="decimal" value={u.monthlyCosts} onChange={(e) => set("monthlyCosts", e.target.value)} onBlur={(e) => set("monthlyCosts", tidyMoney(e.target.value))} /></Field>
        {/* Dad #836: F/UF, K, WF */}
        <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm sm:col-span-2" data-testid="unit-flags">
          {([["furnished", "Furnished (F)"], ["tenantPaysKahramaa", "Tenant pays Kahramaa (K)"], ["tenantPaysWifi", "Tenant pays wifi (WF)"]] as const).map(([k, label]) => (
            <label key={k} className="flex items-center gap-1.5">
              <input type="checkbox" checked={u[k]} onChange={(e) => set(k, e.target.checked)} disabled={!data.canEdit} /> {label}
            </label>
          ))}
        </div>
        <Field label="Notes" htmlFor="u-notes" wide><Textarea id="u-notes" rows={3} value={u.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </FormGrid>
      {rent != null && cost > 0 && (
        <p className="mt-3 text-sm" data-testid="unit-margin">
          Net profit / month: <b>QAR {qar(rent - cost)}</b> · margin <b>{rent > 0 ? Math.round((1 - cost / rent) * 100) : 0}%</b>
        </p>
      )}
      <ErrorBox message={error} />
      {unit.id && <div className="mt-4"><AttachmentsCard entityType="uc_unit" entityId={unit.id} title="Photos (maintenance, condition)" /></div>}
      {unit.id && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-sm font-semibold">Contracts</h3>
            {data.canEdit && <Button size="sm" onClick={() => onLease({ unitId: unit.id })}><Plus className="size-4" /> New contract</Button>}
          </div>
          {leases.length === 0 ? <p className="text-xs text-muted">No contracts yet.</p> : (
            <ul className="divide-y divide-line-soft text-sm">
              {leases.map((l) => (
                <li key={l.id}>
                  <button className="flex w-full justify-between py-2 text-start hover:bg-hover" onClick={() => onLease(l)}>
                    <span className="font-medium">{l.tenantName}</span>
                    <span className="text-muted">{formatAppDate(l.startDate)} – {l.endDate ? formatAppDate(l.endDate) : "open"} · QAR {qar(l.monthlyRent)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}

function LeaseModal({ lease, data, onClose }: { lease: Partial<Lease>; data: Data; onClose: () => void }) {
  const { division } = useSession();
  const [l, setL] = useState({
    unitId: lease.unitId ?? data.units[0]?.id ?? 0, tenantName: lease.tenantName ?? "", nationality: lease.nationality ?? "", qatariId: lease.qatariId ?? "", passport: lease.passport ?? "",
    mobile: lease.mobile ?? "", email: lease.email ?? "", startDate: lease.startDate ?? todayInQatar(), endDate: lease.endDate ?? "", monthlyRent: qar(lease.monthlyRent),
    deposit: qar(lease.deposit), depositType: lease.depositType ?? "", depositReturnedDate: lease.depositReturnedDate ?? "", paymentMode: lease.paymentMode ?? "", notes: lease.notes ?? "",
    clientId: lease.clientId ? String(lease.clientId) : "",
  });
  const { error, setError, saving, save } = useSave(onClose);
  const set = (k: keyof typeof l, v: string | number) => setL((x) => ({ ...x, [k]: v }));
  const submit = () => {
    const monthlyRent = money(l.monthlyRent);
    const deposit = money(l.deposit);
    if (!l.tenantName.trim()) return setError("Enter the tenant.");
    if (monthlyRent === null) return setError("Enter the monthly rent.");
    if (deposit === null && l.deposit.trim()) return setError("Check the deposit.");
    const json = { ...l, monthlyRent, deposit, depositType: l.depositType || null, paymentMode: l.paymentMode || null, clientId: l.clientId ? Number(l.clientId) : null };
    void save(lease.id ? `/rentals/leases/${lease.id}` : "/rentals/leases", lease.id ? "PUT" : "POST", json);
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={lease.id ? `Contract · ${lease.tenantName}` : "New contract"}
      footer={<><Button onClick={onClose}>Close</Button>{data.canEdit && <Button variant="brand" onClick={submit} disabled={saving} data-testid="lease-save">Save</Button>}</>}>
      <FormGrid>
        <Field label="Unit" htmlFor="l-unit" required>
          <Select id="l-unit" value={l.unitId} onChange={(e) => set("unitId", Number(e.target.value))}>
            {data.units.map((u) => <option key={u.id} value={u.id}>{u.code}{u.description ? ` - ${u.description}` : ""}</option>)}
          </Select>
        </Field>
        <Field label="Tenant (person or company)" htmlFor="l-tenant" required><Input id="l-tenant" value={l.tenantName} onChange={(e) => set("tenantName", e.target.value)} /></Field>
        <Field label="Tenant record" htmlFor="doc-l-client" hint="Link the Tenant to issue rent invoices." wide>
          <ClientPicker id="doc-l-client" divisionId={division?.id} noun="tenant" placeholder="Type Tenant code or name…" value={l.clientId} initialLabel={lease.clientId ? lease.tenantName : undefined} onChange={(v) => set("clientId", v)} />
        </Field>
        <Field label="Nationality" htmlFor="l-nat"><Input id="l-nat" value={l.nationality} onChange={(e) => set("nationality", e.target.value)} /></Field>
        <Field label="Qatari ID" htmlFor="l-qid"><Input id="l-qid" value={l.qatariId} onChange={(e) => set("qatariId", e.target.value)} /></Field>
        <Field label="Passport" htmlFor="l-pass"><Input id="l-pass" value={l.passport} onChange={(e) => set("passport", e.target.value)} /></Field>
        <Field label="Mobile" htmlFor="l-mob"><Input id="l-mob" value={l.mobile} onChange={(e) => set("mobile", e.target.value)} /></Field>
        <Field label="Email" htmlFor="l-email" wide><Input id="l-email" type="email" value={l.email} onChange={(e) => set("email", e.target.value)} /></Field>
        <Field label="Start" htmlFor="l-start" required><Input id="l-start" type="date" value={l.startDate} onChange={(e) => set("startDate", e.target.value)} /></Field>
        <Field label="End" htmlFor="l-end" hint="Empty = ongoing."><Input id="l-end" type="date" value={l.endDate} onChange={(e) => set("endDate", e.target.value)} /></Field>
        <Field label="Rent / month (QAR)" htmlFor="l-rent" required><Input id="l-rent" inputMode="decimal" value={l.monthlyRent} onChange={(e) => set("monthlyRent", e.target.value)} onBlur={(e) => set("monthlyRent", tidyMoney(e.target.value))} /></Field>
        <Field label="Payment mode" htmlFor="l-mode">
          <Select id="l-mode" value={l.paymentMode} onChange={(e) => set("paymentMode", e.target.value)}>
            <option value="">—</option>
            {RENT_MODES.map((m) => <option key={m} value={m}>{RENT_MODE_LABEL[m]}</option>)}
          </Select>
        </Field>
        <Field label="Deposit (QAR)" htmlFor="l-dep"><Input id="l-dep" inputMode="decimal" value={l.deposit} onChange={(e) => set("deposit", e.target.value)} onBlur={(e) => set("deposit", tidyMoney(e.target.value))} /></Field>
        <Field label="Deposit type" htmlFor="l-deptype">
          <Select id="l-deptype" value={l.depositType} onChange={(e) => set("depositType", e.target.value)}>
            <option value="">—</option>
            {DEPOSIT_TYPES.map((m) => <option key={m} value={m}>{RENT_MODE_LABEL[m]}</option>)}
          </Select>
        </Field>
        <Field label="Deposit returned on" htmlFor="l-depret" hint="Empty = UC still holds it."><Input id="l-depret" type="date" value={l.depositReturnedDate} onChange={(e) => set("depositReturnedDate", e.target.value)} /></Field>
        <Field label="Notes" htmlFor="l-notes" wide><Textarea id="l-notes" rows={3} value={l.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </FormGrid>
      <ErrorBox message={error} />
      <div className="mt-4">{lease.id ? <AttachmentsCard entityType="uc_lease" entityId={lease.id} title="Photos and documents (check-in, check-out, contract)" /> : <p className="text-xs text-muted">Save first, then add the contract and the check-in photos.</p>}</div>
    </Modal>
  );
}

function RentModal({ lease, month, receipt, onClose }: { lease: Lease; month: string; receipt?: Receipt; onClose: () => void }) {
  const [r, setR] = useState({
    amount: qar(receipt?.amount ?? lease.monthlyRent), paidDate: receipt?.paidDate ?? todayInQatar(), mode: receipt?.mode ?? lease.paymentMode ?? "",
    reference: receipt?.reference ?? "", bounced: receipt?.bounced ?? false,
  });
  const { error, setError, saving, save } = useSave(onClose);
  const submit = () => {
    const amount = money(r.amount);
    if (amount === null) return setError("Enter the amount received.");
    void save("/rentals/receipts", "PUT", { leaseId: lease.id, month, ...r, amount, mode: r.mode || null });
  };
  const [y, m] = month.split("-");

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`Rent ${MONTHS[Number(m) - 1]} ${y} · ${lease.tenantName}`}
      footer={
        <>
          {receipt && <Button onClick={() => void save(`/rentals/receipts?leaseId=${lease.id}&month=${month}`, "DELETE")} disabled={saving} data-testid="rent-clear">Clear</Button>}
          <Button onClick={onClose}>Close</Button>
          <Button variant="brand" onClick={submit} disabled={saving} data-testid="rent-save">Save</Button>
        </>
      }>
      <p className="mb-3 text-sm text-muted">Rent due: QAR {qar(lease.monthlyRent)}</p>
      <FormGrid>
        <Field label="Received (QAR)" htmlFor="r-amount" required><Input id="r-amount" inputMode="decimal" value={r.amount} onChange={(e) => setR({ ...r, amount: e.target.value })} onBlur={(e) => setR({ ...r, amount: tidyMoney(e.target.value) })} /></Field>
        <Field label="Date paid" htmlFor="r-date"><Input id="r-date" type="date" value={r.paidDate} onChange={(e) => setR({ ...r, paidDate: e.target.value })} /></Field>
        <Field label="Mode" htmlFor="r-mode">
          <Select id="r-mode" value={r.mode} onChange={(e) => setR({ ...r, mode: e.target.value })}>
            <option value="">—</option>
            {RENT_MODES.map((x) => <option key={x} value={x}>{RENT_MODE_LABEL[x]}</option>)}
          </Select>
        </Field>
        <Field label="Cheque / reference no." htmlFor="r-ref"><Input id="r-ref" value={r.reference} onChange={(e) => setR({ ...r, reference: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={r.bounced} onChange={(e) => setR({ ...r, bounced: e.target.checked })} data-testid="rent-bounced" /> Cheque bounced
        </label>
      </FormGrid>
      <ErrorBox message={error} />
    </Modal>
  );
}

/** Month detail (#490): rent per unit, then that month's costs by group (#492), with ordinary and extraordinary maintenance. */
function MonthModal({ month, data, cells, months, onClose }: { month: string; data: Data; cells: Map<number, MonthCell[]>; months: string[]; onClose: () => void }) {
  const i = months.indexOf(month);
  const unitCode = (id: number | null) => data.units.find((u) => u.id === id)?.code ?? "Whole property";
  const let_ = data.units.map((u) => ({ u, c: cells.get(u.id)![i]! })).filter((x) => x.c.status !== "empty");
  const received = let_.reduce((t, x) => t + (x.c as { received: number }).received, 0);
  const due = let_.reduce((t, x) => t + (x.c as { due: number }).due, 0);
  const costs = data.costs.filter((x) => x.expenseDate.startsWith(month));
  const approved = costs.filter((x) => x.status === "approved");
  const groups = [...new Set(costs.map((x) => x.category))].sort((a, b) => Number(MAINTENANCE_CATEGORIES.includes(b)) - Number(MAINTENANCE_CATEGORIES.includes(a)) || a.localeCompare(b));
  const spent = approved.reduce((t, x) => t + x.amount, 0);
  const [y, m] = month.split("-");

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={`${MONTHS[Number(m) - 1]} ${y}`} footer={<Button onClick={onClose}>Close</Button>}>
      <h3 className="mb-1 text-sm font-semibold">Rent · {let_.length} of {data.units.length} units let</h3>
      {let_.length === 0 ? <p className="text-xs text-muted">No unit let this month.</p> : (
        <table className="mb-1 w-full text-sm">
          <tbody>
            {let_.map(({ u, c }) => c.status !== "empty" && (
              <tr key={u.id} className="border-b border-line-soft">
                <td className="py-1.5">{u.code}</td>
                <td>{c.tenantName}</td>
                <td className="text-end">{qar(c.received)} / {qar(c.due)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="mb-4 text-end text-sm">Received <b>QAR {qar(received)}</b> of {qar(due)}</p>

      <h3 className="mb-1 text-sm font-semibold">Costs</h3>
      {costs.length === 0 ? <p className="text-xs text-muted">No expenses this month. Record them in Expenses on the property's project code, choosing the unit.</p> : groups.map((g) => {
        const rows = costs.filter((x) => x.category === g);
        return (
          <div key={g} className="mb-3" data-testid={`cost-group-${g}`}>
            <div className={`flex justify-between text-xs font-semibold ${MAINTENANCE_CATEGORIES.includes(g) ? "text-brand" : "text-ink-2"}`}>
              <span>{g}</span><span>QAR {qar(rows.filter((x) => x.status === "approved").reduce((t, x) => t + x.amount, 0))}</span>
            </div>
            <ul className="text-sm">
              {rows.map((x) => (
                <li key={x.id} className="flex items-center gap-2 border-b border-line-soft py-1.5">
                  <span className="w-24 shrink-0 text-xs text-muted">{formatAppDate(x.expenseDate)}</span>
                  <span className="w-24 shrink-0 text-xs">{unitCode(x.unitId)}</span>
                  <Link to={`/expenses/${x.id}`} className="min-w-0 flex-1 truncate text-info hover:underline">{x.description}</Link>
                  {x.status !== "approved" && <StatusPill status={x.status} />}
                  <span className="shrink-0 text-end">{qar(x.amount)}</span>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {costs.some((x) => x.status !== "approved") && <p className="text-xs text-muted">Expenses not approved yet are listed but not counted.</p>}
      <p className="mt-3 border-t border-line pt-2 text-end text-sm" data-testid="month-net">
        Costs QAR {qar(spent)} · Net <b className={received - spent < 0 ? "text-danger" : ""}>QAR {qar(received - spent)}</b>
      </p>
    </Modal>
  );
}

/** Rent due (#842/#844): periods not yet invoiced up to a date; one numbered invoice per contract with its open charges. */
function RentDueCard({ data, onLease }: { data: Data; onLease: (l: Lease) => void }) {
  const qc = useQueryClient();
  const [date, setDate] = useState(() => new Date(Date.parse(todayInQatar()) + 7 * 86_400_000).toISOString().slice(0, 10));
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ issued: { leaseId: number; invoiceId: number; number: string | null; label?: string }[]; skipped: { leaseId: number; reason: string; label?: string }[] } | null>(null);
  const q = useQuery({ queryKey: ["rentals", "due", date], queryFn: () => api<{ date: string; rows: DueRow[] }>(`/rentals/due?date=${date}`), retry: false });
  if (q.error instanceof ApiError && q.error.status === 403) return null; // not allowed to invoice: no card
  const rows = q.data?.rows ?? [];
  const key = (r: DueRow) => `${r.leaseId}|${r.period.start}`;
  // The server lists a contract's open charges on its earliest row; show and send them on the earliest ticked row instead (earliest row if none ticked).
  const openCharges = (leaseId: number) => rows.find((r) => r.leaseId === leaseId && r.charges.length)?.charges ?? [];
  const carrier = (r: DueRow) => (rows.find((x) => x.leaseId === r.leaseId && ticked.has(key(x))) ?? rows.find((x) => x.leaseId === r.leaseId))!;
  const chargesOf = (r: DueRow) => (carrier(r) === r ? openCharges(r.leaseId) : []);
  const total = (r: DueRow) => r.period.amount + chargesOf(r).reduce((t, c) => t + c.amount, 0);
  const chosen = rows.filter((r) => ticked.has(key(r)) && r.clientId);
  const label = (id: number) => { const r = rows.find((x) => x.leaseId === id); return r ? `${r.unitCode} · ${r.tenantName}` : `Contract ${id}`; };
  const toggle = (r: DueRow) => setTicked((t) => { const n = new Set(t); if (!n.delete(key(r))) n.add(key(r)); return n; });
  const issue = async () => {
    setBusy(true);
    setError(null);
    try {
      const items = chosen.map((r) => ({ leaseId: r.leaseId, periodStart: r.period.start, chargeIds: chargesOf(r).map((c) => c.id) }));
      const res = await api<NonNullable<typeof result>>("/rentals/invoices", { method: "POST", json: { items } });
      // Keep the names of the rows just issued: the refetch below drops them from the list.
      setResult({ issued: res.issued.map((i) => ({ ...i, label: label(i.leaseId) })), skipped: res.skipped.map((x) => ({ ...x, label: label(x.leaseId) })) });
      setTicked(new Set());
      await qc.invalidateQueries({ queryKey: ["rentals"] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Issuing failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader icon={<ReceiptIcon />} title="Rent due" count={rows.length}
        actions={
          <>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="Due up to" data-testid="due-date" />
            <Button variant="brand" onClick={() => void issue()} disabled={busy || chosen.length === 0} data-testid="due-issue">Issue invoices ({chosen.length})</Button>
          </>
        } />
      <p className="px-4 pb-3 text-muted">Rent periods starting up to the date above that have no invoice yet. Open charges go on the first ticked invoice of each contract.</p>
      <div className="px-4 pb-3"><ErrorBox message={error} /></div>
      {result && (
        <div className="px-4 pb-3 text-sm" data-testid="due-result">
          <p className="font-medium">Issued {result.issued.length}, skipped {result.skipped.length}</p>
          <ul className="mt-1 space-y-0.5">
            {result.issued.map((i) => (
              <li key={i.invoiceId}>
                {i.label}: {i.number ? <Link className="text-brand hover:underline" to={`/invoices/${i.invoiceId}`}>{i.number}</Link> : <Link className="text-brand hover:underline" to={`/invoices/${i.invoiceId}`}>sent for approval</Link>}
              </li>
            ))}
            {result.skipped.map((s, i) => <li key={`${s.leaseId}-${i}`} className="text-danger">{s.label}: {s.reason}</li>)}
          </ul>
        </div>
      )}
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState message={q.error instanceof ApiError ? q.error.message : "Rent due could not be loaded."} onRetry={() => q.refetch()} /> : rows.length === 0 ? <EmptyState title="Nothing due" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                <th className="h-8 w-10 px-4" />
                <th className="px-3 text-start font-semibold">Unit</th>
                <th className="px-3 text-start font-semibold">Tenant</th>
                <th className="px-3 text-start font-semibold">Period</th>
                <th className="px-3 text-end font-semibold">Rent</th>
                <th className="px-3 text-end font-semibold">Charges</th>
                <th className="px-3 text-end font-semibold">Total</th>
                <th className="px-3 text-start font-semibold" />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={key(r)} className="border-b border-line-soft" data-testid={`due-${r.leaseId}`}>
                  <td className="h-10 px-4"><input type="checkbox" checked={ticked.has(key(r))} disabled={!r.clientId} onChange={() => toggle(r)} aria-label={`Issue ${r.unitCode}`} /></td>
                  <td className="px-3">{r.unitCode}</td>
                  <td className="px-3">
                    {r.tenantName}
                    {!r.clientId && <button className="ms-2 text-xs text-brand hover:underline" onClick={() => { const l = data.leases.find((x) => x.id === r.leaseId); if (l) onLease(l); }}>Link a Tenant first</button>}
                  </td>
                  <td className="px-3 whitespace-nowrap">{formatAppDate(r.period.start)} to {formatAppDate(r.period.end)}{!r.period.full && ` (${r.period.days} days)`}</td>
                  <td className="px-3 text-end">{qar(r.period.amount)}</td>
                  <td className="px-3 text-end">{chargesOf(r).length ? `${qar(chargesOf(r).reduce((t, c) => t + c.amount, 0))} (${chargesOf(r).map((c) => CHARGE_TYPE_LABEL[c.type as (typeof CHARGE_TYPES)[number]] ?? c.type).join(", ")})` : ""}</td>
                  <td className="px-3 text-end font-medium">{qar(total(r))}</td>
                  <td className="px-3">{r.late && <StatusPill status="late" />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** List of charges to tenants (#496): what each tenant owes besides rent, due until paid. */
function ChargesCard({ data, onOpen }: { data: Data; onOpen: (c: Partial<Charge>) => void }) {
  const [openOnly, setOpenOnly] = useState(true);
  const leaseOf = (id: number) => data.leases.find((l) => l.id === id);
  const unitOf = (l?: Lease) => data.units.find((u) => u.id === l?.unitId);
  // A charge on an invoice is billed through it: paid when the invoice is paid, never "due" on its own.
  const isDue = (c: Charge) => !c.paidDate && !c.invoiceId;
  const rows = data.charges.filter((c) => !openOnly || isDue(c));
  const due = data.charges.filter(isDue).reduce((t, c) => t + c.amount, 0);

  return (
    <Card>
      <CardHeader icon={<ReceiptIcon />} title="Charges to tenants" count={rows.length}
        actions={
          <>
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={openOnly} onChange={(e) => setOpenOnly(e.target.checked)} /> Due only</label>
            {data.canEdit && <Button onClick={() => onOpen({})} disabled={!data.leases.length} data-testid="charge-new"><Plus className="size-4" /> New charge</Button>}
          </>
        } />
      <p className="px-4 pb-3 text-muted">
        Kahramaa, wifi, contract fees, damage, paint… charged to a tenant. <span className="font-medium text-ink" data-testid="charges-due">Total due: QAR {qar(due)}</span>
      </p>
      {rows.length === 0 ? <EmptyState title={openOnly ? "Nothing due" : "No charges"} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                <th className="h-8 px-4 text-start font-semibold">Type</th>
                <th className="px-3 text-start font-semibold">Unit</th>
                <th className="px-3 text-start font-semibold">Tenant</th>
                <th className="px-3 text-start font-semibold">Month</th>
                <th className="px-3 text-start font-semibold">Description</th>
                <th className="px-3 text-end font-semibold">Amount</th>
                <th className="px-3 text-start font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const l = leaseOf(c.leaseId);
                return (
                  <tr key={c.id} className="cursor-pointer border-b border-line-soft hover:bg-hover" onClick={() => onOpen(c)} data-testid={`charge-${c.id}`}>
                    <td className="h-10 px-4">{CHARGE_TYPE_LABEL[c.type]}</td>
                    <td className="px-3">{unitOf(l)?.code}</td>
                    <td className="px-3">{l?.tenantName}</td>
                    <td className="px-3 whitespace-nowrap">{MONTHS[Number(c.month.slice(5)) - 1]} {c.month.slice(0, 4)}</td>
                    <td className="px-3">{c.description}</td>
                    <td className="px-3 text-end">{qar(c.amount)}</td>
                    <td className="px-3" onClick={(e) => c.invoiceId && e.stopPropagation()}>
                      {c.paidDate ? <StatusPill status="paid" /> : c.invoiceId && c.invoicePaymentStatus === "paid" ? <span>Paid (invoice {c.invoiceNumber ?? "draft"})</span>
                        : c.invoiceId ? <Link className="text-brand hover:underline" to={`/invoices/${c.invoiceId}`}>On invoice {c.invoiceNumber ?? "(draft)"}</Link> : <StatusPill status="unpaid" />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function ChargeModal({ charge, data, onClose }: { charge: Partial<Charge>; data: Data; onClose: () => void }) {
  const today = todayInQatar();
  const [c, setC] = useState({
    leaseId: charge.leaseId ?? data.leases[0]?.id ?? 0, chargeDate: charge.chargeDate ?? today, month: charge.month ?? today.slice(0, 7),
    type: charge.type ?? "kahramaa", description: charge.description ?? "", amount: qar(charge.amount), paidDate: charge.paidDate ?? "",
  });
  const { error, setError, saving, save } = useSave(onClose);
  const set = (k: keyof typeof c, v: string | number) => setC((x) => ({ ...x, [k]: v }));
  const unitCode = (l: Lease) => data.units.find((u) => u.id === l.unitId)?.code ?? "";
  const submit = () => {
    const amount = money(c.amount);
    if (!amount) return setError("Enter the amount.");
    void save(charge.id ? `/rentals/charges/${charge.id}` : "/rentals/charges", charge.id ? "PUT" : "POST", { ...c, amount });
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={charge.id ? "Charge" : "New charge"}
      footer={
        <>
          {charge.id && data.canEdit && <Button onClick={() => window.confirm("Delete this charge?") && void save(`/rentals/charges/${charge.id}`, "DELETE")} disabled={saving}>Delete</Button>}
          <Button onClick={onClose}>Close</Button>
          {data.canEdit && <Button variant="brand" onClick={submit} disabled={saving} data-testid="charge-save">Save</Button>}
        </>
      }>
      <FormGrid>
        <Field label="Tenant (contract)" htmlFor="c-lease" required wide>
          <Select id="c-lease" value={c.leaseId} onChange={(e) => set("leaseId", Number(e.target.value))}>
            {data.leases.map((l) => <option key={l.id} value={l.id}>{unitCode(l)} · {l.tenantName}</option>)}
          </Select>
        </Field>
        <Field label="Type" htmlFor="c-type" required>
          <Select id="c-type" value={c.type} onChange={(e) => set("type", e.target.value)}>
            {CHARGE_TYPES.map((t) => <option key={t} value={t}>{CHARGE_TYPE_LABEL[t]}</option>)}
          </Select>
        </Field>
        <Field label="Amount (QAR)" htmlFor="c-amount" required><Input id="c-amount" inputMode="decimal" value={c.amount} onChange={(e) => set("amount", e.target.value)} onBlur={(e) => set("amount", tidyMoney(e.target.value))} /></Field>
        <Field label="Date" htmlFor="c-date" required><Input id="c-date" type="date" value={c.chargeDate} onChange={(e) => set("chargeDate", e.target.value)} /></Field>
        <Field label="For month" htmlFor="c-month" required><Input id="c-month" type="month" value={c.month} onChange={(e) => set("month", e.target.value)} /></Field>
        <Field label="Description" htmlFor="c-desc" wide><Input id="c-desc" value={c.description} onChange={(e) => set("description", e.target.value)} placeholder="Kahramaa bill July, broken door…" /></Field>
        <Field label="Paid on" htmlFor="c-paid" hint="Empty = still due."><Input id="c-paid" type="date" value={c.paidDate} onChange={(e) => set("paidDate", e.target.value)} /></Field>
      </FormGrid>
      <ErrorBox message={error} />
    </Modal>
  );
}

/** Deposit list (#492): guarantee deposits from tenants, held until returned. */
function DepositsCard({ data, onOpen }: { data: Data; onOpen: (l: Lease) => void }) {
  const [heldOnly, setHeldOnly] = useState(true);
  const all = data.leases.filter((l) => (l.deposit ?? 0) > 0);
  const rows = all.filter((l) => !heldOnly || !l.depositReturnedDate);
  const held = all.filter((l) => !l.depositReturnedDate).reduce((t, l) => t + (l.deposit ?? 0), 0);
  const unitCode = (l: Lease) => data.units.find((u) => u.id === l.unitId)?.code ?? "";
  return (
    <Card>
      <CardHeader icon={<Landmark />} title="Deposits" count={rows.length}
        actions={<label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={heldOnly} onChange={(e) => setHeldOnly(e.target.checked)} /> Held only</label>} />
      <p className="px-4 pb-3 text-muted">Guarantee deposits from tenants. Set "Deposit returned on" in the contract when it goes back. <span className="font-medium text-ink" data-testid="deposits-held">Held: QAR {qar(held)}</span></p>
      {rows.length === 0 ? <EmptyState title={heldOnly ? "No deposit held" : "No deposits"} /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                <th className="h-8 px-4 text-start font-semibold">Unit</th>
                <th className="px-3 text-start font-semibold">Tenant</th>
                <th className="px-3 text-start font-semibold">Contract</th>
                <th className="px-3 text-start font-semibold">Type</th>
                <th className="px-3 text-end font-semibold">Deposit</th>
                <th className="px-3 text-start font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id} className="cursor-pointer border-b border-line-soft hover:bg-hover" onClick={() => onOpen(l)} data-testid={`deposit-${l.id}`}>
                  <td className="h-10 px-4">{unitCode(l)}</td>
                  <td className="px-3">{l.tenantName}</td>
                  <td className="px-3 whitespace-nowrap">{formatAppDate(l.startDate)} – {l.endDate ? formatAppDate(l.endDate) : "open"}</td>
                  <td className="px-3">{l.depositType ? RENT_MODE_LABEL[l.depositType as (typeof RENT_MODES)[number]] : "—"}</td>
                  <td className="px-3 text-end">{qar(l.deposit)}</td>
                  <td className="px-3">{l.depositReturnedDate ? <span className="text-muted">Returned {formatAppDate(l.depositReturnedDate)}</span> : <span className="rounded bg-[#fdf0d5] px-1.5 py-0.5 text-xs font-semibold text-[#7a4b00]">Held</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/** Furniture list (#494): what was bought for each property or unit and what was replaced. The money is an Expense (Furniture). */
function FurnitureCard({ data, onOpen }: { data: Data; onOpen: (f: Partial<Furniture>) => void }) {
  const [inUse, setInUse] = useState(true);
  const rows = data.furniture.filter((f) => !inUse || !f.replacedDate);
  const total = rows.reduce((t, f) => t + f.quantity * (f.unitCost ?? 0), 0);
  const prop = (id: number) => data.properties.find((p) => p.id === id)?.code ?? "";
  const unitCode = (id: number | null) => data.units.find((u) => u.id === id)?.code ?? "—";
  return (
    <Card>
      <CardHeader icon={<Armchair />} title="Furniture" count={rows.length}
        actions={
          <>
            <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={inUse} onChange={(e) => setInUse(e.target.checked)} /> In use only</label>
            {data.canEdit && <Button onClick={() => onOpen({})} data-testid="furniture-new"><Plus className="size-4" /> New item</Button>}
          </>
        } />
      <p className="px-4 pb-3 text-muted">
        What was bought for each property or unit, and when it was replaced. Record the payment as an Expense (category Furniture). <span className="font-medium text-ink" data-testid="furniture-total">Total: QAR {qar(total)}</span>
      </p>
      {rows.length === 0 ? <EmptyState title="No furniture yet" /> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                <th className="h-8 px-4 text-start font-semibold">Date</th>
                <th className="px-3 text-start font-semibold">Property</th>
                <th className="px-3 text-start font-semibold">Unit</th>
                <th className="px-3 text-start font-semibold">Code</th>
                <th className="px-3 text-start font-semibold">Description</th>
                <th className="px-3 text-end font-semibold">Qty</th>
                <th className="px-3 text-end font-semibold">Total</th>
                <th className="px-3 text-start font-semibold">Supplier</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((f) => (
                <tr key={f.id} className={`cursor-pointer border-b border-line-soft hover:bg-hover ${f.replacedDate ? "text-muted" : ""}`} onClick={() => onOpen(f)} data-testid={`furniture-${f.id}`}>
                  <td className="h-10 px-4 whitespace-nowrap">{formatAppDate(f.itemDate)}</td>
                  <td className="px-3">{prop(f.projectId)}</td>
                  <td className="px-3">{unitCode(f.unitId)}</td>
                  <td className="px-3">{f.code}</td>
                  <td className="px-3">{f.description}{f.replacedDate && <span className="ms-1.5 text-xs">(replaced {formatAppDate(f.replacedDate)})</span>}</td>
                  <td className="px-3 text-end">{f.quantity}</td>
                  <td className="px-3 text-end">{f.unitCost == null ? "" : qar(f.quantity * f.unitCost)}</td>
                  <td className="px-3">{f.supplier}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function FurnitureModal({ item, data, onClose }: { item: Partial<Furniture>; data: Data; onClose: () => void }) {
  const [f, setF] = useState({
    projectId: item.projectId ?? data.properties[0]?.id ?? 0, unitId: item.unitId ?? 0, itemDate: item.itemDate ?? todayInQatar(), code: item.code ?? "", description: item.description ?? "",
    quantity: String(item.quantity ?? 1), unitCost: qar(item.unitCost), supplier: item.supplier ?? "", cashRef: item.cashRef ?? "", replacedDate: item.replacedDate ?? "", notes: item.notes ?? "",
  });
  const { error, setError, saving, save } = useSave(onClose);
  const set = (k: keyof typeof f, v: string | number) => setF((x) => ({ ...x, [k]: v, ...(k === "projectId" ? { unitId: 0 } : {}) }));
  const submit = () => {
    const unitCost = money(f.unitCost);
    const quantity = Number(f.quantity);
    if (!f.description.trim()) return setError("Describe the item.");
    if (!Number.isInteger(quantity) || quantity < 1) return setError("Enter the quantity.");
    if (unitCost === null && f.unitCost.trim()) return setError("Check the cost.");
    void save(item.id ? `/rentals/furniture/${item.id}` : "/rentals/furniture", item.id ? "PUT" : "POST", { ...f, unitId: f.unitId || null, quantity, unitCost });
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={item.id ? item.description ?? "Furniture" : "New furniture item"}
      footer={<><Button onClick={onClose}>Close</Button>{data.canEdit && <Button variant="brand" onClick={submit} disabled={saving} data-testid="furniture-save">Save</Button>}</>}>
      <FormGrid>
        <Field label="Property" htmlFor="f-project" required>
          <Select id="f-project" value={f.projectId} onChange={(e) => set("projectId", Number(e.target.value))}>
            {data.properties.map((p) => <option key={p.id} value={p.id}>{p.code} - {p.description}</option>)}
          </Select>
        </Field>
        <Field label="Unit" htmlFor="f-unit" hint="Empty = for the whole property.">
          <Select id="f-unit" value={f.unitId} onChange={(e) => set("unitId", Number(e.target.value))}>
            <option value={0}>—</option>
            {data.units.filter((u) => u.projectId === f.projectId).map((u) => <option key={u.id} value={u.id}>{u.code}</option>)}
          </Select>
        </Field>
        <Field label="Description" htmlFor="f-desc" required wide><Input id="f-desc" value={f.description} onChange={(e) => set("description", e.target.value)} placeholder="Bed sheet 4 pcs, electricity and water meter…" /></Field>
        <Field label="Date" htmlFor="f-date" required><Input id="f-date" type="date" value={f.itemDate} onChange={(e) => set("itemDate", e.target.value)} /></Field>
        <Field label="Furniture code" htmlFor="f-code"><Input id="f-code" value={f.code} onChange={(e) => set("code", e.target.value)} placeholder="24-0001" /></Field>
        <Field label="Quantity" htmlFor="f-qty" required><Input id="f-qty" inputMode="numeric" value={f.quantity} onChange={(e) => set("quantity", e.target.value)} /></Field>
        <Field label="Cost each (QAR)" htmlFor="f-cost"><Input id="f-cost" inputMode="decimal" value={f.unitCost} onChange={(e) => set("unitCost", e.target.value)} onBlur={(e) => set("unitCost", tidyMoney(e.target.value))} /></Field>
        <Field label="Supplier" htmlFor="f-supplier"><Input id="f-supplier" value={f.supplier} onChange={(e) => set("supplier", e.target.value)} /></Field>
        <Field label="Cash ref" htmlFor="f-cashref"><Input id="f-cashref" value={f.cashRef} onChange={(e) => set("cashRef", e.target.value)} /></Field>
        <Field label="Replaced on" htmlFor="f-replaced" hint="Set it when the item is replaced or thrown away."><Input id="f-replaced" type="date" value={f.replacedDate} onChange={(e) => set("replacedDate", e.target.value)} /></Field>
        <Field label="Notes" htmlFor="f-notes" wide><Textarea id="f-notes" rows={2} value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </FormGrid>
      <ErrorBox message={error} />
    </Modal>
  );
}
