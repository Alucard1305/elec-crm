/** API response shapes shared by the Worker and the React app. */

export interface Division {
  id: number;
  slug: string;
  name: string;
  legalName: string;
  tagline: string | null;
  activityLine: string | null;
  address: string | null;
  poBox: string | null;
  city: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  crNumber: string | null;
  vatNumber?: string | null;
  country?: string | null;
  logoKey: string | null;
  stampKey?: string | null;
  footerText?: string | null;
  defaultPaymentTerms?: string | null;
  primaryColor: string;
  accentColor: string;
  isGroup: boolean;
  sortOrder: number;
}

export interface CurrentUser {
  id: number;
  email: string;
  name: string | null;
  isSuperAdmin: boolean;
  /** Admin role (#776): permissions ignored, everything editable; not Super Admin. */
  isAdmin: boolean;
  defaultDivisionId: number | null;
  /** Has a password for the email + password login. */
  hasPassword: boolean;
  /** Was given a temporary password and must choose a new one. */
  mustChangePassword: boolean;
  /** module key → division id → level. Missing = edit (SPEC §5 default). */
  permissions: Record<string, Record<string, "none" | "view" | "edit">>;
  approverDivisionIds: number[];
}

export interface Paged<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ClientListRow {
  id: number;
  code: string;
  name: string;
  type: string;
  country: string;
  city: string | null;
  phone: string | null;
  email: string | null;
  currency: string;
  status: string;
  projectCount: number;
  /** Divisions of the client's projects, e.g. "EQ Technical, Elec Qatar"; null when it has none. */
  divisions: string | null;
  updatedAt: number;
  /** 1 when only Super Admins see the client (Dad #821, shown as SUPER in the list, #1388). */
  superAdminOnly: number;
  /** Urban Capital (Dad #1341): from the tenant's current tenancies; null for other clients. */
  propertyCode: string | null;
  propertyName: string | null;
  room: string | null;
  idNumber: string | null;
  /** Minor units, QAR, per month. */
  monthlyRent: number | null;
}

export interface ActivityItem {
  id: number;
  action: string;
  summary: string | null;
  at: number;
  userName: string | null;
}

export interface SearchResult {
  kind: "client" | "project" | "product" | "supplier" | "document";
  id: number;
  title: string;
  subtitle: string;
  href: string;
}

export interface UserAdminRow {
  id: number;
  email: string;
  employeeCode: string | null;
  name: string | null;
  jobTitle: string | null;
  isSuperAdmin: boolean;
  isAdmin: boolean;
  status: string;
  hasPassword: boolean;
  mustChangePassword: boolean;
  lastLoginAt: number | null;
}
