/**
 * Dad #1341/#1343: load Urban Capital tenants from Dad's monthly Excel ("Tenants month December 2026").
 * Columns: Item, Property Code, Property Name, Room, Tenant Code, Tenant Name, ID Number, Total Payment of Month (QAR), Mail Address.
 *
 *   npx tsx scripts/import-uc-tenants.ts <file.xlsx> --start 2026-12-01 --skip 129 > out.sql
 *   npx wrangler d1 execute DB --local --file out.sql      (then --remote only with Alberto's yes)
 *
 * Every statement checks before it writes, so running the file twice changes nothing:
 * - a missing property ("493-1") is created under its owner record (client "493", even if deleted, like 1170-1), Urban Capital;
 * - a missing room becomes unit "<property>-<room>";
 * - a tenant code not used yet becomes an Urban Capital tenant; a code used by someone else (--skip) is left out;
 * - a tenancy starts on --start at the monthly payment, only on a room with no current tenancy and only for a tenant
 *   whose code AND name match (so a code clash can never put a tenancy on another client).
 */
import readXlsxFile from "read-excel-file/node";

const q = (v: string | null) => (v === null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
const text = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v).replace(/\s+/g, " ").trim();
  return s === "" ? null : s;
};
/** Excel turned some IDs into "3.82026E+11": the digits are lost, so leave the ID empty. */
export const idNumber = (v: unknown) => {
  const s = text(v);
  return s && /e\+/i.test(s) ? null : s;
};
/** "4650.00" or 4650 → 465000 (minor units). */
export const rentMinor = (v: unknown) => {
  const n = Number(String(v ?? "").replace(/,/g, ""));
  if (!Number.isFinite(n) || n <= 0) throw new Error(`Bad monthly payment: ${String(v)}`);
  return Math.round(n * 100);
};

export interface TenantRow {
  property: string;
  propertyName: string;
  room: string;
  code: string;
  name: string;
  id: string | null;
  rent: number;
  email: string | null;
}

export function parseRows(rows: unknown[][]): TenantRow[] {
  const head = rows[0]!.map((h) => String(h ?? "").toLowerCase());
  const col = (word: string) => {
    const i = head.findIndex((h) => h.includes(word));
    if (i < 0) throw new Error(`Column "${word}" not found`);
    return i;
  };
  const c = { property: col("property code"), propertyName: col("property name"), room: col("room"), code: col("tenant code"), name: col("tenant name"), id: col("id number"), rent: col("payment"), email: col("mail") };
  return rows.slice(1).filter((r) => text(r[c.code])).map((r) => {
    const property = text(r[c.property])!;
    if (!/^\d+-\d+$/.test(property)) throw new Error(`Bad property code: ${property}`);
    return {
      property,
      // "493-1 - Villa Ain Khalid 2023" → "Villa Ain Khalid 2023" (the code is shown in front anyway).
      propertyName: (text(r[c.propertyName]) ?? property).replace(new RegExp(`^${property}\\s*-\\s*`), ""),
      room: text(r[c.room])!,
      code: text(r[c.code])!,
      name: text(r[c.name])!,
      id: idNumber(r[c.id]),
      rent: rentMinor(r[c.rent]),
      email: text(r[c.email])?.toLowerCase() ?? null,
    };
  });
}

export function toSql(rows: TenantRow[], startDate: string, skipCodes: Set<string>): string {
  const uc = "(SELECT id FROM divisions WHERE slug = 'urban-capital')";
  const out: string[] = [`-- Dad #1341: ${rows.length} rows, tenancies from ${startDate}. Skipped tenant codes: ${[...skipCodes].join(", ") || "none"}.`];
  const note = q(`Imported from Dad's Excel "Tenants month December 2026" (#1341).`);
  for (const property of [...new Set(rows.map((r) => r.property))]) {
    const [owner, seq] = property.split("-");
    const name = rows.find((r) => r.property === property)!.propertyName;
    out.push(
      `INSERT INTO projects (division_id, client_id, seq, code, description, type, status, currency) SELECT ${uc}, c.id, ${Number(seq)}, ${q(property)}, ${q(name)}, 'other', 'open', 'QAR' FROM clients c WHERE c.code = ${q(owner!)} AND NOT EXISTS (SELECT 1 FROM projects WHERE code = ${q(property)});`,
    );
  }
  for (const unit of [...new Set(rows.map((r) => `${r.property}|${r.room}`))]) {
    const [property, room] = unit.split("|") as [string, string];
    out.push(`INSERT INTO uc_units (project_id, code) SELECT p.id, ${q(`${property}-${room}`)} FROM projects p WHERE p.code = ${q(property)} AND NOT EXISTS (SELECT 1 FROM uc_units WHERE code = ${q(`${property}-${room}`)});`);
  }
  const tenants = new Map(rows.filter((r) => !skipCodes.has(r.code)).map((r) => [r.code, r]));
  for (const t of tenants.values()) {
    const type = t.id?.toUpperCase().startsWith("CR") ? "company" : "individual";
    out.push(`INSERT INTO clients (code, type, name, country, currency, email, status) SELECT ${q(t.code)}, '${type}', ${q(t.name)}, 'Qatar', 'QAR', ${q(t.email)}, 'active' WHERE NOT EXISTS (SELECT 1 FROM clients WHERE code = ${q(t.code)});`);
    out.push(`INSERT OR IGNORE INTO client_divisions (client_id, division_id) SELECT c.id, ${uc} FROM clients c WHERE c.code = ${q(t.code)} AND c.name = ${q(t.name)} AND c.status <> 'deleted';`);
  }
  for (const r of rows.filter((x) => !skipCodes.has(x.code))) {
    out.push(
      `INSERT INTO uc_leases (unit_id, client_id, tenant_name, qatari_id, email, start_date, monthly_rent, notes) SELECT u.id, c.id, ${q(r.name)}, ${q(r.id)}, ${q(r.email)}, ${q(startDate)}, ${r.rent}, ${note} ` +
        `FROM uc_units u, clients c JOIN client_divisions cd ON cd.client_id = c.id AND cd.division_id = ${uc} ` +
        `WHERE u.code = ${q(`${r.property}-${r.room}`)} AND c.code = ${q(r.code)} AND c.name = ${q(r.name)} AND c.status <> 'deleted' ` +
        `AND NOT EXISTS (SELECT 1 FROM uc_leases l WHERE l.unit_id = u.id AND (l.end_date IS NULL OR l.end_date >= ${q(startDate)}));`,
    );
  }
  return out.join("\n") + "\n";
}

if (process.argv[1]?.endsWith("import-uc-tenants.ts")) {
  const args = process.argv.slice(2);
  const file = args[0];
  const opt = (name: string) => {
    const i = args.indexOf(name);
    return i > 0 ? args[i + 1] : undefined;
  };
  const start = opt("--start") ?? "2026-12-01";
  const skip = new Set((opt("--skip") ?? "").split(",").filter(Boolean));
  if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(start)) {
    console.error("Usage: tsx scripts/import-uc-tenants.ts <file.xlsx> [--start YYYY-MM-DD] [--skip 129,130]");
    process.exit(1);
  }
  const book = (await readXlsxFile(file!)) as unknown as { sheet: string; data: unknown[][] }[] | unknown[][];
  // This version returns every sheet; the tenants are on the first one.
  const first = (book as { data?: unknown[][] }[])[0]?.data ?? (book as unknown[][]);
  const rows = parseRows(first);
  process.stdout.write(toSql(rows, start, skip));
  console.error(`${rows.length} rows · ${new Set(rows.map((r) => r.code)).size} tenants · ${new Set(rows.map((r) => r.property)).size} properties · skipped codes: ${[...skip].join(", ") || "none"}`);
}
