/** Urban Capital rentals (Dad #484/#488/#490): shared by the worker, the page and the tests. */
export const RENT_MODES = ["cash", "cheque", "transfer", "card"] as const;
export const RENT_MODE_LABEL: Record<(typeof RENT_MODES)[number], string> = { cash: "Cash", cheque: "Cheque", transfer: "Bank transfer", card: "Card" };
export const DEPOSIT_TYPES = ["cash", "cheque"] as const;
/** Charges to tenants (#496), as in Dad's FileMaker "List of Charges". */
export const CHARGE_TYPES = ["kahramaa", "wifi", "contract_fee", "damage", "paint", "cleaning", "rent", "other"] as const;
export const CHARGE_TYPE_LABEL: Record<(typeof CHARGE_TYPES)[number], string> = {
  kahramaa: "Kahramaa", wifi: "Wifi", contract_fee: "Contract fee", damage: "Damage", paint: "Paint", cleaning: "Cleaning", rent: "Rent not paid", other: "Other",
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

export type MonthCell =
  | { status: "empty" }
  | { status: "paid" | "part" | "due" | "bounced"; leaseId: number; tenantName: string; due: number; received: number };

/** A contract covers a month ("YYYY-MM") from its start month to its end month (open-ended when there is no end date). */
export function covers(lease: Pick<RentalLease, "startDate" | "endDate">, month: string): boolean {
  return lease.startDate.slice(0, 7) <= month && (!lease.endDate || lease.endDate.slice(0, 7) >= month);
}

/** One cell of the occupancy grid: empty, or let with what was due and received. Two contracts in a handover month: the newer one counts. */
export function monthCell(leases: RentalLease[], receipts: RentalReceipt[], month: string): MonthCell {
  const lease = leases.filter((l) => covers(l, month)).sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  if (!lease) return { status: "empty" };
  const r = receipts.find((x) => x.leaseId === lease.id && x.month === month);
  const received = r && !r.bounced ? r.amount : 0;
  const status = r?.bounced ? "bounced" : received >= lease.monthlyRent ? "paid" : received > 0 ? "part" : "due";
  return { status, leaseId: lease.id, tenantName: lease.tenantName, due: lease.monthlyRent, received };
}

export function yearMonths(year: number): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
}
