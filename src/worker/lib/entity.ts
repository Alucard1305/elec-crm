import type { Hono, MiddlewareHandler } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import type { FieldDef } from "../../shared/entities";
import type { CurrentUser } from "../../shared/types";

type Value = string | number | boolean | null;

/** Builds a zod schema from shared field definitions. Empty strings become null. */
export function schemaFor(fields: FieldDef[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const f of fields) {
    if (f.importOnly) continue;
    let s: z.ZodTypeAny;
    const label = f.label;
    switch (f.kind) {
      case "money":
      case "qty":
        s = z.number({ invalid_type_error: `${label} must be a number` }).int().min(0, `${label} cannot be negative`).max(Number.MAX_SAFE_INTEGER);
        break;
      case "ref":
        s = z.number().int().positive();
        break;
      case "boolean":
        s = z.boolean();
        break;
      case "select":
        s = z.enum(f.options!.map((o) => o.value) as [string, ...string[]], { errorMap: () => ({ message: `Choose a valid ${label.toLowerCase()}` }) });
        break;
      case "date":
        s = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, `${label}: use a valid date`);
        break;
      case "month":
        s = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, `${label}: use a month and year, e.g. 08 August 2020`);
        break;
      case "email":
        s = z.string().trim().toLowerCase().email(`${label}: enter a valid email`);
        break;
      default: {
        let t = z.string().trim().max(f.max ?? 500, `${label} is too long`);
        if (f.pattern) t = t.regex(new RegExp(f.pattern), f.patternMessage ?? `${label} is not valid`);
        s = t;
      }
    }
    const emptyToNull = (v: unknown) => (v === "" || v === undefined ? null : v);
    if (f.required) {
      shape[f.key] = z.preprocess(emptyToNull, s.nullable().refine((v) => v !== null, `Enter the ${label.toLowerCase()}`));
    } else {
      shape[f.key] = z.preprocess(emptyToNull, s.nullable()).optional().transform((v) => (v === undefined ? (f.default ?? null) : v));
    }
  }
  return z.object(shape);
}

export function firstIssue(e: z.ZodError): string {
  return e.issues[0]?.message ?? "Please check the values.";
}

/** Edit rights: Super Admin, or the module is not restricted below "edit" (for the division, when given). */
export function canEditModule(user: CurrentUser, moduleKey: string, divisionId?: number | null): boolean {
  if (user.isSuperAdmin) return true;
  const per = user.permissions[moduleKey];
  if (!per) return true;
  if (divisionId) return (per[String(divisionId)] ?? "edit") === "edit";
  return !Object.values(per).some((l) => l !== "edit");
}

export function canViewModule(user: CurrentUser, moduleKey: string, divisionId?: number | null): boolean {
  if (user.isSuperAdmin) return true;
  const per = user.permissions[moduleKey];
  if (!per) return true;
  if (divisionId) return (per[String(divisionId)] ?? "edit") !== "none";
  const levels = Object.values(per);
  return !(levels.length && levels.every((l) => l === "none"));
}

/** Dad #821: SQL condition that hides clients/suppliers ticked "Super Admin only" (and what hangs off them) from everyone else; null-safe for LEFT JOINs. */
export function notPrivate(user: CurrentUser, ...aliases: string[]): string {
  return user.isSuperAdmin ? "1=1" : aliases.map((a) => `COALESCE(${a}.super_admin_only, 0) = 0`).join(" AND ");
}

/**
 * Dad #1571, #1647, #1657: products a user may see: not Super Admin only (#879), and for a plain user only their own
 * or those of their suppliers (unowned ones are for Admins).
 */
export function productVisible(user: CurrentUser, alias: string): string {
  const id = Number(user.id);
  const own = user.isSuperAdmin || user.isAdmin ? "1=1" : `(${alias}.added_by = ${id} OR EXISTS (SELECT 1 FROM suppliers sx WHERE sx.id = ${alias}.default_supplier_id AND sx.added_by = ${id}))`;
  return `${notPrivate(user, alias)} AND ${own}`;
}

/** Dad #1657: suppliers a user may see: not Super Admin only (#821), and for a plain user only their own. */
export function supplierVisible(user: CurrentUser, alias: string): string {
  const own = user.isSuperAdmin || user.isAdmin ? "1=1" : `${alias}.added_by = ${Number(user.id)}`;
  return `${notPrivate(user, alias)} AND ${own}`;
}

/** Dad #821: same, for any row with a client_id (a project, invoice, payment...; may be a LEFT JOIN): that client must not be private. */
export function notPrivateClientOf(user: CurrentUser, projectAlias: string): string {
  return user.isSuperAdmin ? "1=1" : `NOT EXISTS (SELECT 1 FROM clients px WHERE px.id = ${projectAlias}.client_id AND px.super_admin_only = 1)`;
}

/** SQL expression, 1 when the row is private: party alias (clients/suppliers) and/or project alias. */
export function privateExpr(partyAlias: string | null, projectAlias: string | null): string {
  const parts = [];
  if (partyAlias) parts.push(`COALESCE(${partyAlias}.super_admin_only, 0) = 1`);
  if (projectAlias) parts.push(`EXISTS (SELECT 1 FROM clients px WHERE px.id = ${projectAlias}.client_id AND px.super_admin_only = 1)`);
  return `(${parts.join(" OR ")})`;
}

/** Dad #821: a private client/supplier answers 404 to anyone but a Super Admin; PUT /:id/private { value } sets the tick (Super Admin only). Register before the routes. */
export function privateRecords(app: Hono<AppEnv>, table: "clients" | "suppliers", entityType: "client" | "supplier") {
  const noun = entityType === "client" ? "Client" : "Supplier";
  const guard: MiddlewareHandler<AppEnv> = async (c, next) => {
    if (!c.get("user").isSuperAdmin) {
      const hit = await c.env.DB.prepare(`SELECT 1 AS x FROM ${table} WHERE id = ?1 AND super_admin_only = 1`).bind(Number(c.req.param("id"))).first();
      if (hit) return c.json({ error: `${noun} not found` }, 404);
    }
    await next();
  };
  app.use("/:id{[0-9]+}", guard);
  app.use("/:id{[0-9]+}/*", guard);
  app.put("/:id{[0-9]+}/private", async (c) => {
    const user = c.get("user");
    if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can change this." }, 403);
    const body = (await c.req.json().catch(() => null)) as { value?: unknown } | null;
    if (typeof body?.value !== "boolean") return c.json({ error: "value must be true or false" }, 400);
    const id = Number(c.req.param("id"));
    const db = c.env.DB;
    const old = await db.prepare(`SELECT code, name FROM ${table} WHERE id = ?1 AND status <> 'deleted'`).bind(id).first<{ code: string; name: string }>();
    if (!old) return c.json({ error: `${noun} not found` }, 404);
    await db.batch([
      db.prepare(`UPDATE ${table} SET super_admin_only = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4`).bind(body.value ? 1 : 0, Date.now(), user.id, id),
      auditStatement(db, { userId: user.id, entityType, entityId: id, action: "update", summary: `${body.value ? "Made" : "Unmade"} Super Admin only: ${old.code} · ${old.name}` }),
    ]);
    return c.json({ ok: true });
  });
}

const toDb = (f: FieldDef, v: Value): Value => (f.kind === "boolean" ? (v ? 1 : 0) : v);

/** Data object → { columns, values } for the fields present. */
export function columnsFor(fields: FieldDef[], data: Record<string, Value>) {
  const cols: string[] = [];
  const values: Value[] = [];
  for (const f of fields) {
    if (f.importOnly || !(f.key in data)) continue;
    cols.push(f.col);
    values.push(toDb(f, data[f.key] ?? null));
  }
  return { cols, values };
}

export function insertStatement(db: D1Database, table: string, cols: string[], values: Value[], userId: number) {
  const all = [...cols, "created_by", "updated_by"];
  const vals = [...values, userId, userId];
  return db.prepare(`INSERT INTO ${table} (${all.join(", ")}) VALUES (${all.map((_, i) => `?${i + 1}`).join(", ")}) RETURNING id`).bind(...vals);
}

export function auditStatement(
  db: D1Database,
  a: { userId: number; entityType: string; entityId: number; action: string; summary?: string; changes?: unknown; divisionId?: number | null },
) {
  return db
    .prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary, changes) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(a.userId, a.divisionId ?? null, a.entityType, a.entityId, a.action, a.summary ?? null, a.changes === undefined ? null : JSON.stringify(a.changes));
}

/** Compares a stored row with new data; returns { fieldKey: [old, new] } for changed fields. */
export function diff(fields: FieldDef[], old: Record<string, unknown>, data: Record<string, Value>) {
  const changes: Record<string, [unknown, unknown]> = {};
  for (const f of fields) {
    if (f.importOnly || !(f.key in data)) continue;
    const nv = toDb(f, data[f.key] ?? null);
    const ov = old[f.col] ?? null;
    if (ov !== nv) changes[f.key] = [ov, nv];
  }
  return changes;
}

/** Updates the changed fields of one row and writes an audit entry. Returns the number of changed fields. */
export async function updateWithAudit(
  db: D1Database,
  opts: { table: string; entityType: string; id: number; fields: FieldDef[]; old: Record<string, unknown>; data: Record<string, Value>; userId: number; divisionId?: number | null; extra?: D1PreparedStatement[] },
) {
  const changes = diff(opts.fields, opts.old, opts.data);
  const keys = Object.keys(changes);
  if (!keys.length) return 0;
  const changedFields = opts.fields.filter((f) => keys.includes(f.key));
  const { cols, values } = columnsFor(changedFields, opts.data);
  const n = cols.length;
  await db.batch([
    db.prepare(`UPDATE ${opts.table} SET ${cols.map((c, i) => `${c} = ?${i + 1}`).join(", ")}, updated_at = ?${n + 1}, updated_by = ?${n + 2} WHERE id = ?${n + 3}`)
      .bind(...values, Date.now(), opts.userId, opts.id),
    auditStatement(db, {
      userId: opts.userId,
      divisionId: opts.divisionId,
      entityType: opts.entityType,
      entityId: opts.id,
      action: "update",
      summary: `Changed ${changedFields.map((f) => f.label.toLowerCase()).join(", ")}`,
      changes,
    }),
    ...(opts.extra ?? []),
  ]);
  return keys.length;
}
