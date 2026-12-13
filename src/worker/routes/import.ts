import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { CLIENT_FIELDS, CONTACT_FIELDS, PRODUCT_FIELDS, PROJECT_FIELDS, SUPPLIER_FIELDS, type FieldDef } from "../../shared/entities";
import { IMPORT_CHUNK, nameKey, normalizeHeader, type ImportTarget } from "../../shared/import";
import { importInvoices, importPayments } from "./import-money";
import { todayInQatar } from "../../shared/format";
import { auditStatement, columnsFor, diff, firstIssue, insertStatement, schemaFor } from "../lib/entity";
import { insertProjectStatement, stripProjectCode } from "./projects";
import { EMPLOYEE_FIELDS, parseMonth } from "../../shared/people";
import { lockedRun } from "./people";

/**
 * Import wizard API (SPEC §10), under /admin (Super Admin only). The browser parses the file and sends
 * small chunks of typed rows; each chunk is validated and written in one D1 batch.
 * `dryRun` validates and reports without writing (the preview step).
 */
export const importApi = new Hono<AppEnv>();

type Val = string | number | boolean | null;
type Data = Record<string, Val>;
type Result = { line: number; status: "new" | "updated" | "unchanged" | "skipped" | "error"; message?: string; warning?: string };

const chunkBody = z.object({
  rows: z.array(z.object({ line: z.number().int(), data: z.record(z.union([z.string(), z.number(), z.boolean(), z.null()])) })).min(1).max(IMPORT_CHUNK),
  mode: z.enum(["skip", "update"]),
  dryRun: z.boolean(),
  batchId: z.number().int().optional(),
  fileName: z.string().max(200).optional(),
});

const schemas = {
  clients: schemaFor(CLIENT_FIELDS),
  contacts: schemaFor(CONTACT_FIELDS),
  suppliers: schemaFor(SUPPLIER_FIELDS),
  products: schemaFor(PRODUCT_FIELDS),
  projects: schemaFor(PROJECT_FIELDS),
  employees: schemaFor(EMPLOYEE_FIELDS),
};

type DivRow = { id: number; slug: string; name: string; legalName: string };
/** Division by slug, short name or legal name ("EQ Technical", "eq-technical", "Carlen"). */
function divisionFinder(divRows: DivRow[]) {
  return (ref: string) => {
    const n = normalizeHeader(ref);
    return divRows.find((d) => [d.slug, d.name, d.legalName].some((x) => normalizeHeader(x) === n)) ?? divRows.find((d) => normalizeHeader(d.name).includes(n) || n.includes(normalizeHeader(d.name)));
  };
}

/** Stored row (snake_case) → field keys, so an update can merge the file's columns over what is stored. */
function fromDb(fields: FieldDef[], row: Record<string, unknown>): Data {
  const out: Data = {};
  for (const f of fields) {
    if (f.importOnly || !(f.col in row)) continue;
    const v = row[f.col] as Val;
    out[f.key] = f.kind === "boolean" ? Boolean(v) : v;
  }
  return out;
}

function defaults(fields: FieldDef[]): Data {
  const out: Data = {};
  for (const f of fields) if (f.default !== undefined) out[f.key] = f.default as Val;
  return out;
}

/** Audit entry for a row inserted by the previous statement of the same batch. */
function auditNew(db: D1Database, userId: number, entityType: string, summary: string, divisionId?: number | null) {
  return db
    .prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, ?3, last_insert_rowid(), 'import', ?4)")
    .bind(userId, divisionId ?? null, entityType, summary);
}

function updateStatements(db: D1Database, o: { table: string; entityType: string; id: number; fields: FieldDef[]; old: Record<string, unknown>; data: Data; userId: number; fileName: string }) {
  const changes = diff(o.fields, o.old, o.data);
  const keys = Object.keys(changes);
  if (!keys.length) return [];
  const changed = o.fields.filter((f) => keys.includes(f.key));
  const { cols, values } = columnsFor(changed, o.data);
  const n = cols.length;
  return [
    db.prepare(`UPDATE ${o.table} SET ${cols.map((c, i) => `${c} = ?${i + 1}`).join(", ")}, updated_at = ?${n + 1}, updated_by = ?${n + 2} WHERE id = ?${n + 3}`).bind(...values, Date.now(), o.userId, o.id),
    auditStatement(db, { userId: o.userId, entityType: o.entityType, entityId: o.id, action: "import", summary: `Updated from ${o.fileName}: ${changed.map((f) => f.label.toLowerCase()).join(", ")}`, changes }),
  ];
}

const inList = (n: number, start = 1) => Array.from({ length: n }, (_, i) => `?${i + start}`).join(", ");

importApi.post("/:target{clients|contacts|suppliers|products|projects|invoices|payments|employees|attendance}", async (c) => {
  const target = c.req.param("target") as ImportTarget;
  const parsed = chunkBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const { rows, mode, dryRun, batchId } = parsed.data;
  const fileName = parsed.data.fileName || "import file";
  const db = c.env.DB;
  const userId = c.get("user").id;
  const results: Result[] = [];
  const writes: D1PreparedStatement[] = [];
  const ok = (line: number, status: Result["status"], warning?: string) => results.push({ line, status, ...(warning ? { warning } : {}) });
  const fail = (line: number, message: string) => results.push({ line, status: "error", message });

  if (target === "clients" || target === "suppliers") {
    const table = target;
    const fields = target === "clients" ? CLIENT_FIELDS : SUPPLIER_FIELDS;
    const entity = target === "clients" ? "client" : "supplier";
    const codes = rows.map((r) => r.data.code).filter((v): v is string => typeof v === "string");
    const [existing, all, max] = await db.batch([
      db.prepare(`SELECT * FROM ${table} WHERE code IN (${inList(codes.length || 1)})`).bind(...(codes.length ? codes : [""])),
      db.prepare(`SELECT code, name FROM ${table} WHERE status <> 'deleted'`),
      target === "clients"
        ? db.prepare("SELECT MAX(CAST(code AS INTEGER)) AS m FROM clients WHERE code GLOB '[0-9]*' AND CAST(code AS INTEGER) < 90000")
        : db.prepare("SELECT MAX(CAST(code AS INTEGER)) AS m FROM suppliers WHERE code GLOB '[0-9]*'"),
    ]);
    const byCode = new Map(((existing?.results ?? []) as Record<string, unknown>[]).map((r) => [String(r.code), r]));
    const byName = new Map<string, string>();
    for (const r of (all?.results ?? []) as { code: string; name: string }[]) byName.set(nameKey(r.name), `${r.code} · ${r.name}`);
    let next = ((max?.results?.[0] as { m: number | null } | undefined)?.m ?? (target === "clients" ? 10000 : 1000)) + 1;
    for (const { line, data } of rows) {
      const old = typeof data.code === "string" ? byCode.get(data.code) : undefined;
      if (old && old.status === "deleted") {
        fail(line, `Code ${data.code} belongs to a deleted ${entity}.`);
        continue;
      }
      if (old && mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      const merged: Data = old ? { ...fromDb(fields, old), ...data } : { ...defaults(fields), ...data };
      if (!merged.code) {
        while (byCode.has(String(next))) next++;
        merged.code = String(next++);
      }
      const v = schemas[target].safeParse(merged);
      if (!v.success) {
        fail(line, firstIssue(v.error));
        continue;
      }
      const clean = v.data as Data;
      if (old) {
        const st = updateStatements(db, { table, entityType: entity, id: Number(old.id), fields, old, data: clean, userId, fileName });
        writes.push(...st);
        ok(line, st.length ? "updated" : "unchanged");
      } else {
        const similar = byName.get(nameKey(String(clean.name)));
        const { cols, values } = columnsFor(fields, clean);
        writes.push(insertStatement(db, table, cols, values, userId), auditNew(db, userId, entity, `Imported from ${fileName}`));
        byCode.set(String(clean.code), { code: clean.code, status: "active" });
        byName.set(nameKey(String(clean.name)), `${clean.code} · ${clean.name}`);
        ok(line, "new", similar ? `Similar name: ${similar}` : undefined);
      }
    }
  } else if (target === "contacts") {
    const codes = [...new Set(rows.map((r) => String(r.data.clientCode ?? "")).filter(Boolean))];
    const clientRows = codes.length ? ((await db.prepare(`SELECT id, code FROM clients WHERE status <> 'deleted' AND code IN (${inList(codes.length)})`).bind(...codes).all()).results as { id: number; code: string }[]) : [];
    const clientByCode = new Map(clientRows.map((r) => [r.code, r.id]));
    const ids = clientRows.map((r) => r.id);
    const contactRows = ids.length ? ((await db.prepare(`SELECT * FROM contacts WHERE status = 'active' AND client_id IN (${inList(ids.length)})`).bind(...ids).all()).results as Record<string, unknown>[]) : [];
    const byKey = new Map(contactRows.map((r) => [`${r.client_id}|${nameKey(String(r.name))}`, r]));
    for (const { line, data } of rows) {
      const clientId = clientByCode.get(String(data.clientCode ?? ""));
      if (!clientId) {
        fail(line, data.clientCode ? `No client with code ${data.clientCode}. Import clients first.` : "Client code is empty.");
        continue;
      }
      const { clientCode: _ignored, ...rest } = data;
      void _ignored;
      const key = `${clientId}|${nameKey(String(rest.name ?? ""))}`;
      const old = byKey.get(key);
      if (old && mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      const merged: Data = old ? { ...fromDb(CONTACT_FIELDS, old), ...rest } : { ...defaults(CONTACT_FIELDS), ...rest };
      const v = schemas.contacts.safeParse(merged);
      if (!v.success) {
        fail(line, firstIssue(v.error));
        continue;
      }
      const clean = v.data as Data;
      if (old) {
        const st = updateStatements(db, { table: "contacts", entityType: "contact", id: Number(old.id), fields: CONTACT_FIELDS, old, data: clean, userId, fileName });
        writes.push(...st);
        ok(line, st.length ? "updated" : "unchanged");
      } else {
        const { cols, values } = columnsFor(CONTACT_FIELDS, clean);
        writes.push(insertStatement(db, "contacts", ["client_id", ...cols], [clientId, ...values], userId));
        byKey.set(key, { id: -1, client_id: clientId, name: clean.name });
        ok(line, "new");
      }
    }
  } else if (target === "products") {
    const codes = rows.map((r) => r.data.code).filter((v): v is string => typeof v === "string");
    const [existing, sups] = await db.batch([
      db.prepare(`SELECT * FROM products WHERE lower(code) IN (${inList(codes.length || 1)})`).bind(...(codes.length ? codes.map((x) => x.toLowerCase()) : [""])),
      db.prepare("SELECT id, code, name FROM suppliers WHERE status <> 'deleted'"),
    ]);
    const byCode = new Map(((existing?.results ?? []) as Record<string, unknown>[]).map((r) => [String(r.code).toLowerCase(), r]));
    const supRows = (sups?.results ?? []) as { id: number; code: string; name: string }[];
    const findSupplier = (ref: string) => {
      const n = normalizeHeader(ref);
      return supRows.find((s) => normalizeHeader(s.code) === n) ?? supRows.find((s) => normalizeHeader(s.name) === n) ?? supRows.find((s) => nameKey(s.name) === nameKey(ref));
    };
    for (const { line, data } of rows) {
      const { supplier, ...rest } = data;
      const old = typeof rest.code === "string" ? byCode.get(rest.code.toLowerCase()) : undefined;
      if (old && mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      let warning: string | undefined;
      if (supplier) {
        const s = findSupplier(String(supplier));
        if (s) rest.defaultSupplierId = s.id;
        else warning = `Supplier "${supplier}" not found: left empty`;
      }
      const merged: Data = old ? { ...fromDb(PRODUCT_FIELDS, old), ...rest } : { ...defaults(PRODUCT_FIELDS), ...rest };
      const v = schemas.products.safeParse(merged);
      if (!v.success) {
        fail(line, firstIssue(v.error));
        continue;
      }
      const clean = v.data as Data;
      if (old) {
        const st = updateStatements(db, { table: "products", entityType: "product", id: Number(old.id), fields: PRODUCT_FIELDS, old, data: clean, userId, fileName });
        const delta = Number(clean.stockQty ?? 0) - Number(old.stock_qty_milli ?? 0);
        if (delta) {
          st.push(
            db.prepare("INSERT INTO stock_movements (product_id, qty_milli, reason, movement_date, notes, created_by, updated_by) VALUES (?1, ?2, 'adjustment', ?3, ?4, ?5, ?5)")
              .bind(Number(old.id), delta, todayInQatar(), `Stock from ${fileName}`, userId),
          );
        }
        writes.push(...st);
        ok(line, st.length ? "updated" : "unchanged", warning);
      } else {
        const { cols, values } = columnsFor(PRODUCT_FIELDS, clean);
        writes.push(insertStatement(db, "products", cols, values, userId), auditNew(db, userId, "product", `Imported from ${fileName}`));
        if (Number(clean.stockQty) > 0) {
          writes.push(
            db.prepare(
              `INSERT INTO stock_movements (product_id, qty_milli, reason, movement_date, notes, created_by, updated_by)
               SELECT id, ?2, 'opening', ?3, ?4, ?5, ?5 FROM products WHERE code = ?1`,
            ).bind(clean.code, clean.stockQty, todayInQatar(), `Opening stock from ${fileName}`, userId),
          );
        }
        byCode.set(String(clean.code).toLowerCase(), { id: -1, code: clean.code });
        ok(line, "new", warning);
      }
    }
  } else if (target === "employees") {
    const nums = rows.map((r) => r.data.employeeNumber).filter((v): v is string => typeof v === "string");
    const [existing, divs] = await db.batch([
      db.prepare(`SELECT * FROM employees WHERE employee_number IN (${inList(nums.length || 1)})`).bind(...(nums.length ? nums : [""])),
      db.prepare("SELECT id, slug, name, legal_name AS legalName FROM divisions"),
    ]);
    const byNum = new Map(((existing?.results ?? []) as Record<string, unknown>[]).map((r) => [String(r.employee_number), r]));
    const divRows = (divs?.results ?? []) as DivRow[];
    const findDivision = divisionFinder(divRows);
    for (const { line, data } of rows) {
      const { division, ...rest } = data;
      const old = byNum.get(String(rest.employeeNumber ?? ""));
      if (old && mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      const div = division ? findDivision(String(division)) : undefined;
      if (!div) {
        fail(line, division ? `Unknown division "${division}". Use one of: ${divRows.map((d) => d.name).join(", ")}.` : "Division is empty.");
        continue;
      }
      const merged: Data = old ? { ...fromDb(EMPLOYEE_FIELDS, old), ...rest, divisionId: div.id } : { ...defaults(EMPLOYEE_FIELDS), ...rest, divisionId: div.id };
      const v = schemas.employees.safeParse(merged);
      if (!v.success) {
        fail(line, firstIssue(v.error));
        continue;
      }
      const clean = v.data as Data;
      if (old) {
        const st = updateStatements(db, { table: "employees", entityType: "employee", id: Number(old.id), fields: EMPLOYEE_FIELDS, old, data: clean, userId, fileName });
        writes.push(...st);
        ok(line, st.length ? "updated" : "unchanged");
      } else {
        const { cols, values } = columnsFor(EMPLOYEE_FIELDS, clean);
        writes.push(insertStatement(db, "employees", cols, values, userId), auditNew(db, userId, "employee", `Imported from ${fileName}`, div.id));
        byNum.set(String(clean.employeeNumber), { id: -1 });
        ok(line, "new");
      }
    }
  } else if (target === "attendance") {
    const nums = [...new Set(rows.map((r) => String(r.data.employeeNumber ?? "")).filter(Boolean))];
    const emps = nums.length ? ((await db.prepare(`SELECT id, employee_number AS num, division_id AS divisionId FROM employees WHERE employee_number IN (${inList(nums.length)})`).bind(...nums).all()).results as { id: number; num: string; divisionId: number }[]) : [];
    const byNum = new Map(emps.map((e) => [e.num, e]));
    const ids = emps.map((e) => e.id);
    const existing = ids.length ? ((await db.prepare(`SELECT employee_id AS e, month FROM attendance WHERE employee_id IN (${inList(ids.length)})`).bind(...ids).all()).results as { e: number; month: string }[]) : [];
    const have = new Set(existing.map((x) => `${x.e}|${x.month}`));
    const locks = new Map<string, boolean>();
    for (const { line, data } of rows) {
      const emp = byNum.get(String(data.employeeNumber ?? ""));
      if (!emp) {
        fail(line, data.employeeNumber ? `No employee with number ${data.employeeNumber}. Import employees first.` : "Employee number is empty.");
        continue;
      }
      const month = parseMonth(data.month);
      if (!month) {
        fail(line, `Month "${data.month ?? ""}" is not valid: use e.g. 11/2026 or Nov 2026.`);
        continue;
      }
      const days = ["daysWorked", "absenceDays", "leaveDays"].map((k) => Number(data[k] ?? 0));
      if (days.some((d) => d % 1000 !== 0 || d < 0 || d > 31000)) {
        fail(line, "Days must be whole numbers between 0 and 31.");
        continue;
      }
      const ot = Number(data.overtimeHours ?? 0);
      const otH = Number(data.overtimeHolidayHours ?? 0);
      if (ot < 0 || otH < 0 || ot > 50000 || otH > 50000) {
        fail(line, "Overtime hours must be between 0 and 500.");
        continue;
      }
      const lockKey = `${emp.divisionId}|${month}`;
      if (!locks.has(lockKey)) locks.set(lockKey, !!(await lockedRun(db, emp.divisionId, month)));
      if (locks.get(lockKey)) {
        fail(line, `The salary run for ${month} is submitted or approved: recall or cancel it first.`);
        continue;
      }
      const key = `${emp.id}|${month}`;
      if (have.has(key) && mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      writes.push(
        db
          .prepare(
            `INSERT INTO attendance (division_id, employee_id, month, days_worked, overtime_hours_centi, overtime_holiday_hours_centi, absence_days, leave_days, import_batch, created_by, updated_by)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
             ON CONFLICT (employee_id, month) DO UPDATE SET division_id = ?1, days_worked = ?4, overtime_hours_centi = ?5, overtime_holiday_hours_centi = ?6,
               absence_days = ?7, leave_days = ?8, import_batch = ?9, updated_by = ?10, updated_at = (unixepoch() * 1000)`,
          )
          .bind(emp.divisionId, emp.id, month, days[0]! / 1000, ot, otH, days[1]! / 1000, days[2]! / 1000, String(batchId ?? ""), userId),
      );
      ok(line, have.has(key) ? "updated" : "new");
      have.add(key);
    }
  } else if (target === "invoices") {
    await importInvoices(db, rows, mode, userId, fileName, batchId ?? 0, results, writes);
  } else if (target === "payments") {
    await importPayments(db, rows, mode, userId, fileName, batchId ?? 0, results, writes);
  } else {
    // projects
    const codes = [...new Set(rows.map((r) => String(r.data.clientCode ?? "")).filter(Boolean))];
    const [cl, divs] = await db.batch([
      db.prepare(`SELECT id, code FROM clients WHERE status <> 'deleted' AND code IN (${inList(codes.length || 1)})`).bind(...(codes.length ? codes : [""])),
      db.prepare("SELECT id, slug, name, legal_name AS legalName FROM divisions"),
    ]);
    const clientRows = (cl?.results ?? []) as { id: number; code: string }[];
    const clientByCode = new Map(clientRows.map((r) => [r.code, r]));
    const ids = clientRows.map((r) => r.id);
    const projRows = ids.length ? ((await db.prepare(`SELECT * FROM projects WHERE client_id IN (${inList(ids.length)})`).bind(...ids).all()).results as Record<string, unknown>[]) : [];
    const byCode = new Map(projRows.map((r) => [String(r.code), r]));
    const byDesc = new Map(projRows.map((r) => [`${r.client_id}|${nameKey(String(r.description))}`, r]));
    const divRows = (divs?.results ?? []) as DivRow[];
    const findDivision = divisionFinder(divRows);
    for (const { line, data } of rows) {
      const { clientCode, division, projectCode, ...rest } = data;
      const client = clientByCode.get(String(clientCode ?? ""));
      if (!client) {
        fail(line, clientCode ? `No client with code ${clientCode}. Import clients first.` : "Client code is empty.");
        continue;
      }
      const div = division ? findDivision(String(division)) : undefined;
      if (!div) {
        fail(line, division ? `Unknown division "${division}". Use one of: ${divRows.map((d) => d.name).join(", ")}.` : "Division is empty.");
        continue;
      }
      let seq: number | undefined;
      if (projectCode) {
        const m = new RegExp(`^${client.code}-(\\d+)$`).exec(String(projectCode).trim());
        if (!m) {
          fail(line, `Project code ${projectCode} must be ${client.code}-<number>.`);
          continue;
        }
        seq = Number(m[1]);
      }
      const old = projectCode ? byCode.get(String(projectCode).trim()) : byDesc.get(`${client.id}|${nameKey(String(rest.description ?? ""))}`);
      if (old && mode === "skip") {
        ok(line, "skipped");
        continue;
      }
      const base = old ? fromDb(PROJECT_FIELDS, old) : defaults(PROJECT_FIELDS);
      const merged: Data = { ...base, ...rest, ...(rest.description != null && { description: stripProjectCode(String(client.code), rest.description) }), clientId: client.id, divisionId: div.id };
      const v = schemas.projects.safeParse(merged);
      if (!v.success) {
        fail(line, firstIssue(v.error));
        continue;
      }
      const clean = v.data as Data;
      const fields = PROJECT_FIELDS.filter((f) => f.key !== "clientId" && f.key !== "contactId");
      if (old) {
        const st = updateStatements(db, { table: "projects", entityType: "project", id: Number(old.id), fields, old, data: clean, userId, fileName });
        writes.push(...st);
        ok(line, st.length ? "updated" : "unchanged");
      } else {
        writes.push(insertProjectStatement(db, clean, userId, seq), auditNew(db, userId, "project", `Imported from ${fileName}`, div.id));
        const placeholder = { id: -1, client_id: client.id, description: clean.description };
        if (projectCode) byCode.set(String(projectCode).trim(), placeholder);
        byDesc.set(`${client.id}|${nameKey(String(clean.description))}`, placeholder);
        ok(line, "new");
      }
    }
  }

  if (!dryRun) {
    const count = (s: Result["status"][]) => results.filter((r) => s.includes(r.status)).length;
    if (batchId) {
      writes.push(
        db.prepare("UPDATE import_batches SET rows_imported = rows_imported + ?1, rows_skipped = rows_skipped + ?2, rows_failed = rows_failed + ?3, updated_at = ?4 WHERE id = ?5")
          .bind(count(["new", "updated"]), count(["skipped", "unchanged"]), count(["error"]), Date.now(), batchId),
      );
    }
    if (writes.length) {
      try {
        await db.batch(writes);
      } catch (e) {
        // The whole chunk is rolled back: report every row so nothing is half-imported.
        const msg = String(e).includes("UNIQUE") ? "Duplicate code in this group of rows (nothing saved for these rows)." : "Saving failed for this group of rows.";
        console.error(e);
        return c.json({ results: rows.map((r) => ({ line: r.line, status: "error", message: msg })) });
      }
    }
  }
  return c.json({ results });
});

importApi.post("/batches", async (c) => {
  const b = z.object({ target: z.string().max(40), fileName: z.string().max(200), rowsTotal: z.number().int().min(0) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Invalid batch" }, 400);
  const userId = c.get("user").id;
  const row = await c.env.DB.prepare("INSERT INTO import_batches (target, file_name, rows_total, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?4) RETURNING id")
    .bind(b.data.target, b.data.fileName, b.data.rowsTotal, userId)
    .first<{ id: number }>();
  return c.json({ id: row!.id }, 201);
});

importApi.post("/batches/:id{[0-9]+}/finish", async (c) => {
  const b = z.object({ report: z.unknown(), status: z.enum(["done", "stopped"]) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Invalid report" }, 400);
  const report = JSON.stringify(b.data.report).slice(0, 200_000);
  await c.env.DB.prepare("UPDATE import_batches SET status = ?1, report = ?2, updated_at = ?3 WHERE id = ?4").bind(b.data.status, report, Date.now(), Number(c.req.param("id"))).run();
  return c.json({ ok: true });
});

importApi.get("/batches", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT b.id, b.target, b.file_name AS fileName, b.rows_total AS rowsTotal, b.rows_imported AS rowsImported, b.rows_skipped AS rowsSkipped,
            b.rows_failed AS rowsFailed, b.status, b.created_at AS createdAt, u.name AS userName
     FROM import_batches b LEFT JOIN users u ON u.id = b.created_by ORDER BY b.id DESC LIMIT 20`,
  ).all();
  return c.json(results);
});

importApi.get("/mappings", async (c) => {
  const target = c.req.query("target") ?? "";
  const { results } = await c.env.DB.prepare("SELECT id, name, mapping, updated_at AS updatedAt FROM import_mappings WHERE target = ?1 ORDER BY updated_at DESC LIMIT 20").bind(target).all<{ id: number; name: string; mapping: string; updatedAt: number }>();
  return c.json(results.map((r) => ({ ...r, mapping: JSON.parse(r.mapping) as Record<string, string> })));
});

/** Saves a mapping { source column name → field key } under a name; same name = overwrite. */
importApi.post("/mappings", async (c) => {
  const b = z.object({ target: z.string().max(40), name: z.string().trim().min(1).max(100), mapping: z.record(z.string()) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Invalid mapping" }, 400);
  const db = c.env.DB;
  const userId = c.get("user").id;
  const old = await db.prepare("SELECT id FROM import_mappings WHERE target = ?1 AND name = ?2").bind(b.data.target, b.data.name).first<{ id: number }>();
  if (old) {
    await db.prepare("UPDATE import_mappings SET mapping = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(JSON.stringify(b.data.mapping), Date.now(), userId, old.id).run();
  } else {
    await db.prepare("INSERT INTO import_mappings (target, name, mapping, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?4)").bind(b.data.target, b.data.name, JSON.stringify(b.data.mapping), userId).run();
  }
  return c.json({ ok: true });
});
