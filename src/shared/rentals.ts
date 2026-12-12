/** Urban Capital rentals (Dad #484/#488/#490): shared by the worker, the page and the tests. */
import { addMonths } from "./purchasing";
export const RENT_MODES = ["cash", "cheque", "transfer", "card"] as const;
export const RENT_MODE_LABEL: Record<(typeof RENT_MODES)[number], string> = { cash: "Cash", cheque: "Cheque", transfer: "Bank transfer", card: "Card" };
export const DEPOSIT_TYPES = ["cash", "cheque"] as const;
/** Charges to tenants (#496), as in Dad's FileMaker "List of Charges". */
export const CHARGE_TYPES = ["kahramaa", "wifi", "contract_fee", "damage", "paint", "cleaning", "rent", "bounced_cheque", "other"] as const;
export const CHARGE_TYPE_LABEL: Record<(typeof CHARGE_TYPES)[number], string> = {
  kahramaa: "Kahramaa", wifi: "Wifi", contract_fee: "Contract fee", damage: "Damage", paint: "Paint", cleaning: "Cleaning", rent: "Rent not paid", bounced_cheque: "Bounced cheque fee", other: "Other",
};
/** Expense categories that are maintenance, ordinary vs extraordinary (#490). */
export const MAINTENANCE_CATEGORIES = ["Maintenance (ordinary)", "Maintenance (extraordinary)"];

export interface RentalLease {
  id: number;
  unitId: number;
  tenantName: string;
  startDate: string;
  endDate: string | null;
  monthlyRent: number;
}

export interface RentalReceipt {
  leaseId: number;
  month: string;
  amount: number;
  bounced: boolean;
}

/** A live rent invoice (#842): month is period_start's "YYYY-MM"; amounts are total and amount_paid. */
export interface RentInvoice { leaseId: number; month: string; total: number; paid: number }

export type MonthCell =
  | { status: "empty" }
  | { status: "paid" | "part" | "due" | "bounced"; leaseId: number; tenantName: string; due: number; received: number };

/** A contract covers a month ("YYYY-MM") from its start month to its end month (open-ended when there is no end date). */
export function covers(lease: Pick<RentalLease, "startDate" | "endDate">, month: string): boolean {
  return lease.startDate.slice(0, 7) <= month && (!lease.endDate || lease.endDate.slice(0, 7) >= month);
}

/** One cell of the occupancy grid: empty, or let with what was due and received. Two contracts in a handover month: the newer one counts. */
export function monthCell(leases: RentalLease[], receipts: RentalReceipt[], month: string, invoices: RentInvoice[] = []): MonthCell {
  const lease = leases.filter((l) => covers(l, month)).sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  if (!lease) return { status: "empty" };
  const inv = invoices.find((x) => x.leaseId === lease.id && x.month === month);
  if (inv) return { status: inv.paid >= inv.total ? "paid" : inv.paid > 0 ? "part" : "due", leaseId: lease.id, tenantName: lease.tenantName, due: inv.total, received: inv.paid };
  const r = receipts.find((x) => x.leaseId === lease.id && x.month === month);
  const received = r && !r.bounced ? r.amount : 0;
  const status = r?.bounced ? "bounced" : received >= lease.monthlyRent ? "paid" : received > 0 ? "part" : "due";
  return { status, leaseId: lease.id, tenantName: lease.tenantName, due: lease.monthlyRent, received };
}

export interface RentPeriod { start: string; end: string; days: number; full: boolean; amount: number }

/** Rent for a part month (#842): yearly rent over 365 days. Kept in one place, Dad has not confirmed the formula. */
export function prorate(monthlyRent: number, days: number): number {
  return Math.round((monthlyRent * 12 * days) / 365);
}

const DAY = 86_400_000;
const dayBefore = (iso: string) => new Date(Date.parse(iso) - DAY).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY) + 1;

/** Rent periods of a contract (#842): each starts on the contract's start day and runs to the day before the next; the last is cut at the end date. Every period with start <= upTo. */
export function rentPeriods(lease: Pick<RentalLease, "startDate" | "endDate" | "monthlyRent">, upTo: string): RentPeriod[] {
  const out: RentPeriod[] = [];
  for (let k = 0; ; k++) {
    const start = addMonths(lease.startDate, k); // from the original start, not chained, so day 31 returns
    if (start > upTo || (lease.endDate && start > lease.endDate)) return out;
    let end = dayBefore(addMonths(lease.startDate, k + 1));
    const full = !lease.endDate || end <= lease.endDate;
    if (!full) end = lease.endDate!;
    const days = daysBetween(start, end);
    out.push({ start, end, days, full, amount: full ? lease.monthlyRent : prorate(lease.monthlyRent, days) });
  }
}

export function yearMonths(year: number): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}

/** One row of the Rent due screen (#842/#844): a period not yet invoiced; open charges ride on the earliest row of the contract. */
export interface DueRow {
  leaseId: number;
  unitCode: string;
  projectId: number;
  tenantName: string;
  clientId: number | null;
  period: RentPeriod;
  late: boolean;
  charges: { id: number; type: string; description: string | null; amount: number }[];
}
