import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Building2, Plus, ShieldCheck } from "lucide-react";
import { DEPOSIT_TYPES, monthCell, RENT_MODES, RENT_MODE_LABEL, yearMonths, type MonthCell } from "@shared/rentals";
import { formatAppDate, formatMoney, parseMoney, tidyMoney, todayInQatar } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";

interface Property { id: number; code: string; description: string }
interface Unit { id: number; projectId: number; code: string; description: string | null; unitType: string | null; areaSqm: number | null; ownerRent: number | null; monthlyCosts: number | null; proposedRent: number | null; notes: string | null }
interface Lease {
  id: number; unitId: number; tenantName: string; nationality: string | null; qatariId: string | null; passport: string | null; mobile: string | null; email: string | null;
  startDate: string; endDate: string | null; monthlyRent: number; deposit: number | null; depositType: string | null; paymentMode: string | null; notes: string | null;
}
interface Receipt { leaseId: number; month: string; amount: number; paidDate: string | null; mode: string | null; reference: string | null; bounced: boolean }
interface Data { year: number; canEdit: boolean; properties: Property[]; units: Unit[]; leases: Lease[]; receipts: Receipt[] }

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const qar = (n: number | null | undefined) => (n == null ? "" : formatMoney(n));
const money = (s: string) => (s.trim() ? parseMoney(s) : null);

/** Urban Capital rentals (Dad #484/#488/#490): occupancy and rent received per unit and month, with units, contracts and tenants. */
export function RentalsPage() {
  const { division } = useSession();
  const thisYear = Number(todayInQatar().slice(0, 4));
  const thisMonth = todayInQatar().slice(0, 7);
  const [year, setYear] = useState(thisYear);
  const [unit, setUnit] = useState<Partial<Unit> | null>(null);
  const [lease, setLease] = useState<Partial<Lease> | null>(null);
  const [rent, setRent] = useState<{ lease: Lease; month: string } | null>(null);
  const isUc = division?.slug === "urban-capital";
  const q = useQuery({ queryKey: ["rentals", year], queryFn: () => api<Data>(`/rentals?year=${year}`), enabled: isUc });

  if (!isUc) return <EmptyState icon={<ShieldCheck />} title="Rentals are in Urban Capital." body="Switch the company to Urban Capital." />;
  const d = q.data;
  const months = yearMonths(year);
  const leasesOf = (unitId: number) => d?.leases.filter((l) => l.unitId === unitId) ?? [];
  const cells = new Map(d?.units.map((u) => [u.id, months.map((m) => monthCell(leasesOf(u.id), d.receipts, m))]) ?? []);
  const nUnits = d?.units.length ?? 0;
  const letIn = (i: number) => [...cells.values()].filter((c) => c[i]!.status !== "empty").length;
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
                  {MONTHS.map((m) => <th key={m} className="px-1 text-center font-semibold">{m}</th>)}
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
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      {unit && d && <UnitModal unit={unit} data={d} onClose={() => setUnit(null)} onLease={(l) => { setUnit(null); setLease(l); }} />}
      {lease && d && <LeaseModal lease={lease} data={d} onClose={() => setLease(null)} />}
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
        <td className="h-8 px-4 text-xs font-semibold" colSpan={15}>{property.code} · {property.description}</td>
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
  });
  const { error, setError, saving, save } = useSave(onClose);
  const set = (k: keyof typeof u, v: string | number) => setU((x) => ({ ...x, [k]: v }));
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
        <Field label="Notes" htmlFor="u-notes" wide><Textarea id="u-notes" rows={3} value={u.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </FormGrid>
      {rent != null && cost > 0 && (
        <p className="mt-3 text-sm" data-testid="unit-margin">
          Net profit / month: <b>QAR {qar(rent - cost)}</b> · margin <b>{rent > 0 ? Math.round((1 - cost / rent) * 100) : 0}%</b>
        </p>
      )}
      <ErrorBox message={error} />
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
  const [l, setL] = useState({
    unitId: lease.unitId ?? data.units[0]?.id ?? 0, tenantName: lease.tenantName ?? "", nationality: lease.nationality ?? "", qatariId: lease.qatariId ?? "", passport: lease.passport ?? "",
    mobile: lease.mobile ?? "", email: lease.email ?? "", startDate: lease.startDate ?? todayInQatar(), endDate: lease.endDate ?? "", monthlyRent: qar(lease.monthlyRent),
    deposit: qar(lease.deposit), depositType: lease.depositType ?? "", paymentMode: lease.paymentMode ?? "", notes: lease.notes ?? "",
  });
  const { error, setError, saving, save } = useSave(onClose);
  const set = (k: keyof typeof l, v: string | number) => setL((x) => ({ ...x, [k]: v }));
  const submit = () => {
    const monthlyRent = money(l.monthlyRent);
    const deposit = money(l.deposit);
    if (!l.tenantName.trim()) return setError("Enter the tenant.");
    if (monthlyRent === null) return setError("Enter the monthly rent.");
    if (deposit === null && l.deposit.trim()) return setError("Check the deposit.");
    const json = { ...l, monthlyRent, deposit, depositType: l.depositType || null, paymentMode: l.paymentMode || null };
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
        <Field label="Notes" htmlFor="l-notes" wide><Textarea id="l-notes" rows={3} value={l.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </FormGrid>
      <ErrorBox message={error} />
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
