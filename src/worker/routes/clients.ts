import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pageQuery } from "../lib/http";
import type { ClientListRow, CurrentUser, Paged } from "../../shared/types";

/**
 * Client endpoints: list, record, edit and delete (soft: status "deleted", hidden everywhere).
 * Phase 1 adds create, saved filters and the full Client 360° page.
 */
export const clients = new Hono<AppEnv>();

const SORTABLE: Record<string, string> = {
  code: "c.code",
  name: "c.name",
  country: "c.country",
  city: "c.city",
  status: "c.status",
  updatedAt: "c.updated_at",
  projectCount: "projectCount",
};

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  status: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
});

clients.get("/", async (c) => {
  const parsed = listQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "Invalid query" }, 400);
  const { page, pageSize, q, sort, dir, status, divisionId } = parsed.data;
  const where: string[] = ["c.status <> 'deleted'"];
  const params: unknown[] = [];
  if (q) {
    params.push(likePattern(q, "prefix"), likePattern(q, "contains"));
    where.push(`(c.code LIKE ?${params.length - 1} ESCAPE '\\' OR c.name LIKE ?${params.length} ESCAPE '\\')`);
  }
  if (status) {
    params.push(status);
    where.push(`c.status = ?${params.length}`);
  }
  if (divisionId) {
    params.push(divisionId);
    where.push(`EXISTS (SELECT 1 FROM projects px WHERE px.client_id = c.id AND px.division_id = ?${params.length})`);
  }
  const whereSql = `WHERE ${where.join(" AND ")}`;
  const orderCol = (sort && SORTABLE[sort]) || "c.code";
  const offset = (page - 1) * pageSize;
  const [rows, count] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT c.id, c.code, c.name, c.type, c.country, c.city, c.phone, c.email, c.currency, c.status, c.updated_at AS updatedAt,
              (SELECT COUNT(*) FROM projects p WHERE p.client_id = c.id) AS projectCount
       FROM clients c ${whereSql} ORDER BY ${orderCol} ${dir === "desc" ? "DESC" : "ASC"}, c.id LIMIT ${pageSize} OFFSET ${offset}`,
    ).bind(...params),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM clients c ${whereSql}`).bind(...params),
  ]);
  const body: Paged<ClientListRow> = {
    rows: (rows?.results ?? []) as ClientListRow[],
    total: ((count?.results?.[0] as { n: number } | undefined)?.n ?? 0),
    page,
    pageSize,
  };
  return c.json(body);
});

clients.get("/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [client, contacts, projects, activity] = await db.batch([
    db.prepare("SELECT * FROM clients WHERE id = ?1").bind(id),
    db.prepare("SELECT id, title, name, role, phone, mobile, email, is_primary AS isPrimary FROM contacts WHERE client_id = ?1 ORDER BY is_primary DESC, name LIMIT 50").bind(id),
    db.prepare(
      `SELECT p.id, p.code, p.description, p.type, p.status, p.start_date AS startDate, d.name AS divisionName, d.slug AS divisionSlug
       FROM projects p JOIN divisions d ON d.id = p.division_id WHERE p.client_id = ?1 ORDER BY p.seq DESC LIMIT 50`,
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity_type = 'client' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30`,
    ).bind(id),
  ]);
  const row = client?.results?.[0];
  if (!row || (row as { status: string }).status === "deleted") return c.json({ error: "Client not found" }, 404);
  return c.json({ client: row, contacts: contacts?.results ?? [], projects: projects?.results ?? [], activity: activity?.results ?? [] });
});

/** Edit rights on clients: Super Admin, or no division restricted to view/none (matches the client-side rule). */
function canEditClients(user: CurrentUser): boolean {
  if (user.isSuperAdmin) return true;
  const levels = Object.values(user.permissions.clients ?? {});
  return !levels.some((l) => l !== "edit");
}

const opt = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => (v ? v : null));

const clientBody = z.object({
  code: z.string().trim().regex(/^[0-9]{1,10}$/, "The client code must be a number"),
  type: z.enum(["company", "individual"]),
  name: z.string().trim().min(1, "Enter the client name").max(200),
  country: z.string().trim().min(1, "Enter the country").max(80),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, "Currency must be 3 letters, e.g. QAR"),
  address: opt(300),
  poBox: opt(40),
  city: opt(80),
  phone: opt(60),
  email: z.union([z.literal(""), z.string().trim().toLowerCase().email("Enter a valid email")]).nullable().optional().transform((v) => (v ? v : null)),
  website: opt(200),
  crNumber: opt(60),
  taxNumber: opt(60),
  paymentTerms: opt(120),
  /** Minor units (fils/cents), or null. */
  creditLimit: z.number().int().min(0).nullable().optional().transform((v) => v ?? null),
  industry: opt(80),
  notes: opt(4000),
  status: z.enum(["active", "inactive", "archived"]),
});

const FIELD_COLUMNS: Record<string, string> = {
  code: "code", type: "type", name: "name", country: "country", currency: "currency", address: "address", poBox: "po_box",
  city: "city", phone: "phone", email: "email", website: "website", crNumber: "cr_number", taxNumber: "tax_number",
  paymentTerms: "payment_terms", creditLimit: "credit_limit", industry: "industry", notes: "notes", status: "status",
};

clients.put("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditClients(user)) return c.json({ error: "You can view clients but not change them." }, 403);
  const id = Number(c.req.param("id"));
  const parsed = clientBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Please check the values." }, 400);
  const b = parsed.data;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM clients WHERE id = ?1 AND status <> 'deleted'").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Client not found" }, 404);
  if (b.code !== old.code && (await db.prepare("SELECT 1 AS x FROM projects WHERE client_id = ?1").bind(id).first())) {
    return c.json({ error: "The client code cannot change because this client already has projects (their codes start with it)." }, 409);
  }
  if (b.code !== old.code && (await db.prepare("SELECT 1 AS x FROM clients WHERE code = ?1 AND id <> ?2").bind(b.code, id).first())) {
    return c.json({ error: `Client code ${b.code} is already used by another client.` }, 409);
  }
  const changes: Record<string, [unknown, unknown]> = {};
  for (const [k, col] of Object.entries(FIELD_COLUMNS)) {
    const nv = b[k as keyof typeof b] ?? null;
    if ((old[col] ?? null) !== nv) changes[k] = [old[col] ?? null, nv];
  }
  if (!Object.keys(changes).length) return c.json({ ok: true, changed: 0 });
  const cols = Object.values(FIELD_COLUMNS);
  const values = Object.keys(FIELD_COLUMNS).map((k) => b[k as keyof typeof b] ?? null);
  await db.batch([
    db.prepare(`UPDATE clients SET ${cols.map((col, i) => `${col} = ?${i + 1}`).join(", ")}, updated_at = ?${cols.length + 1}, updated_by = ?${cols.length + 2} WHERE id = ?${cols.length + 3}`)
      .bind(...values, Date.now(), user.id, id),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary, changes) VALUES (?1, 'client', ?2, 'update', ?3, ?4)")
      .bind(user.id, id, `Edited ${Object.keys(changes).length === 1 ? "1 field" : `${Object.keys(changes).length} fields`}: ${Object.keys(changes).join(", ")}`, JSON.stringify(changes)),
  ]);
  return c.json({ ok: true, changed: Object.keys(changes).length });
});

/** Delete = move to the bin (status "deleted"): hidden from lists and search, kept for history. Super Admin only. */
clients.delete("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can delete clients." }, 403);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT code, name FROM clients WHERE id = ?1 AND status <> 'deleted'").bind(id).first<{ code: string; name: string }>();
  if (!old) return c.json({ error: "Client not found" }, 404);
  await db.batch([
    db.prepare("UPDATE clients SET status = 'deleted', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(Date.now(), user.id, id),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'client', ?2, 'delete', ?3)")
      .bind(user.id, id, `Deleted client ${old.code} · ${old.name}`),
  ]);
  return c.json({ ok: true });
});
