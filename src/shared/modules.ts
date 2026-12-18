/**
 * App modules = navigation tabs = permission areas (SPEC §3, §5).
 * `phase` says in which build phase the module's screens arrive.
 */
export type PermissionLevel = "none" | "view" | "edit";

export interface ModuleDef {
  key: string;
  label: string;
  path: string;
  phase: number;
  /** Per-division permissions apply (false = shared data such as clients). */
  perDivision: boolean;
}

export const MODULES: ModuleDef[] = [
  { key: "home", label: "Home", path: "/", phase: 0, perDivision: true },
  { key: "clients", label: "Clients", path: "/clients", phase: 1, perDivision: false },
  { key: "projects", label: "Projects", path: "/projects", phase: 1, perDivision: true },
  { key: "estimates", label: "Estimates", path: "/estimates", phase: 2, perDivision: true },
  { key: "products", label: "Products", path: "/products", phase: 1, perDivision: false }, // right after Estimates (Dad #1368)
  { key: "suppliers", label: "Suppliers", path: "/suppliers", phase: 1, perDivision: false }, // Suppliers, RFQs, Supplier POs right after Products (Dad #1459)
  { key: "rfqs", label: "RFQs", path: "/rfqs", phase: 3, perDivision: true },
  { key: "supplier_pos", label: "Supplier POs", path: "/supplier-pos", phase: 3, perDivision: true },
  { key: "client_pos", label: "Client POs", path: "/client-pos", phase: 2, perDivision: true },
  { key: "invoices", label: "Invoices", path: "/invoices", phase: 2, perDivision: true },
  { key: "delivery_notes", label: "Delivery Notes", path: "/delivery-notes", phase: 2, perDivision: true },
  { key: "payments", label: "Payments", path: "/payments", phase: 2, perDivision: true },
  { key: "banks", label: "Banks", path: "/banks", phase: 2, perDivision: true },
  { key: "expenses", label: "Cash Expenses", path: "/expenses", phase: 3, perDivision: true },
  { key: "amc", label: "AMC", path: "/amc", phase: 3, perDivision: true },
  { key: "employees", label: "Employees", path: "/employees", phase: 4, perDivision: true },
  { key: "letters", label: "Letters", path: "/letters", phase: 4, perDivision: true },
  { key: "reports", label: "Reports", path: "/reports", phase: 3, perDivision: true },
  { key: "rentals", label: "Rentals", path: "/rentals", phase: 4, perDivision: true },
  { key: "deals", label: "Deals", path: "/deals", phase: 4, perDivision: false },
  { key: "admin", label: "Admin", path: "/admin", phase: 0, perDivision: false },
];

/** Tabs only the Group Super Admin sees; never in the permissions matrix (#797). */
export const SUPER_ADMIN_ONLY = new Set(["admin", "deals"]);

/** A division shows in the switcher only if some per-division tab is not Hidden for the user (#779). */
export function divisionVisible(user: { isSuperAdmin: boolean; isAdmin?: boolean; permissions: Record<string, Record<string, PermissionLevel>> }, divisionId: number): boolean {
  if (user.isSuperAdmin || user.isAdmin) return true;
  return MODULES.some((m) => m.perDivision && (user.permissions[m.key]?.[String(divisionId)] ?? "edit") !== "none");
}

export function moduleByKey(key: string): ModuleDef | undefined {
  return MODULES.find((m) => m.key === key);
}
