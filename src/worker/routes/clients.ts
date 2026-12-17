import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pageQuery } from "../lib/http";
import type { ClientListRow, Paged } from "../../shared/types";
import { CLIENT_FIELDS, CONTACT_FIELDS } from "../../shared/entities";
import { syncProjectLater } from "../lib/tracker-sync";
import { divisionVisible } from "../../shared/modules";
import { todayInQatar } from "../../shared/format";
import { auditStatement, canEditModule, columnsFor, firstIssue, insertStatement, notPrivate, privateRecords, schemaFor, updateWithAudit } from "../lib/entity";

/**
 * Client endpoints: list, record, edit and delete (soft: status "deleted", hidden everywhere).
 * Phase 1 adds create, saved filters and the full Client 360° page.
 */
export const clients = new Hono<AppEnv>();
privateRecords(clients, "clients", "client");

const SORTABLE: Record<string, string> = {
  code: "c.code",
  name: "c.name",
  country: "c.country",
  city: "c.city",
  status: "c.status",
  updatedAt: "c.updated_at",
  projectCount: "projectCount",
  divisions: "divisions",
  currency: "c.currency",
  propertyCode: "propertyCode",
  propertyName: "propertyName",
  room: "room",
  idNumber: "idNumber",
  monthlyRent: "monthlyRent",
  email: "c.email",
};

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  status: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
  country: z.string().trim().max(80).optional(),
  abroad: z.literal("1").optional(),
  openProjects: z.literal("1").optional(),
});

clients.get("/", async (c) => {
  const parsed = listQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "Invalid query" }, 400);
  const { page, pageSize, q, sort, dir, status, divisionId, country, abroad, openProjects } = parsed.data;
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
  if (country) {
    params.push(country);
    where.push(`c.country = ?${params.length}`);
  }
  if (abroad) where.push("c.country <> 'Qatar'");
  if (openProjects) where.push("EXISTS (SELECT 1 FROM projects po WHERE po.client_id = c.id AND po.status IN ('open','in_progress'))");
  if (divisionId) {
    params.push(divisionId);
    where.push(`(EXISTS (SELECT 1 FROM projects px WHERE px.client_id = c.id AND px.division_id = ?${params.length}) OR EXISTS (SELECT 1 FROM client_divisions cx WHERE cx.client_id = c.id AND cx.division_id = ?${params.length}))`);
  }
  // #779: a client tied only to divisions the user cannot see is left out; clients with no division stay.
  const user = c.get("user");
  where.push(notPrivate(user, "c"));
  if (!user.isSuperAdmin && !user.isAdmin) {
    const ids = (await c.env.DB.prepare("SELECT id FROM divisions").all<{ id: number }>()).results.map((d) => d.id);
    const hidden = ids.filter((id) => !divisionVisible(user, id));
    if (hidden.length) {
      const links = "SELECT px.division_id FROM projects px WHERE px.client_id = c.id UNION SELECT cx.division_id FROM client_divisions cx WHERE cx.client_id = c.id";
      where.push(`(NOT EXISTS (${links}) OR EXISTS (SELECT 1 FROM (${links}) l WHERE l.division_id NOT IN (${hidden.join(",")})))`);
    }
  }
  const whereSql = `WHERE ${where.join(" AND ")}`;
  const orderCol = (sort && SORTABLE[sort]) || "c.code";
  // Dad #1341: Urban Capital tenants show their current tenancies (property, room, ID, monthly rent), like Dad's Excel.
  params.push(todayInQatar());
  const today = `?${params.length}`;
  const current = (col: string) =>
    `(SELECT REPLACE(GROUP_CONCAT(${col}), ',', ', ') FROM uc_leases l JOIN uc_units u ON u.id = l.unit_id JOIN projects pl ON pl.id = u.project_id WHERE l.client_id = c.id AND (l.end_date IS NULL OR l.end_date >= ${today}))`;
  const offset = (page - 1) * pageSize;
  const [rows, count] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT c.id, c.code, c.name, c.type, c.country, c.city, c.phone, c.email, c.currency, c.status, c.updated_at AS updatedAt, c.super_admin_only AS superAdminOnly,
              (SELECT COUNT(*) FROM projects p WHERE p.client_id = c.id) AS projectCount,
              ${current("DISTINCT pl.code")} AS propertyCode, ${current("DISTINCT pl.description")} AS propertyName,
              ${current("SUBSTR(u.code, LENGTH(pl.code) + 2)")} AS room, ${current("DISTINCT l.qatari_id")} AS idNumber,
              (SELECT SUM(l.monthly_rent) FROM uc_leases l WHERE l.client_id = c.id AND (l.end_date IS NULL OR l.end_date >= ${today})) AS monthlyRent,
              (SELECT REPLACE(GROUP_CONCAT(d.name), ',', ', ') FROM divisions d WHERE d.id IN (SELECT pd.division_id FROM projects pd WHERE pd.client_id = c.id UNION SELECT cd.division_id FROM client_divisions cd WHERE cd.client_id = c.id)) AS divisions
       FROM clients c ${whereSql} ORDER BY ${orderCol} ${dir === "desc" ? "DESC" : "ASC"}, c.id LIMIT ${pageSize} OFFSET ${offset}`,
    ).bind(...params),
    c.env.DB.prepare(`SELECT COUNT(*) AS n FROM clients c ${whereSql}`).bind(...params.slice(0, -1)), // without the date of the tenancy columns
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
  const [client, contacts, projects, activity, divs, lease] = await db.batch([
    db.prepare("SELECT * FROM clients WHERE id = ?1").bind(id),
    db.prepare("SELECT id, title, name, role, phone, mobile, email, is_primary AS isPrimary FROM contacts WHERE client_id = ?1 AND status = 'active' ORDER BY is_primary DESC, name LIMIT 100").bind(id),
    db.prepare(
      `SELECT p.id, p.code, p.description, p.type, p.status, p.start_date AS startDate, d.id AS divisionId, d.name AS divisionName, d.slug AS divisionSlug
       FROM projects p JOIN divisions d ON d.id = p.division_id WHERE p.client_id = ?1 ORDER BY p.seq DESC LIMIT 200`,
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity_type = 'client' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30`,
    ).bind(id),
    db.prepare("SELECT d.id, d.name FROM client_divisions cd JOIN divisions d ON d.id = cd.division_id WHERE cd.client_id = ?1 ORDER BY d.id").bind(id),
    // Dad #1349: a tenant's ID lives on their leases (#1341); the newest one is shown on the card.
    db.prepare("SELECT qatari_id AS idNumber FROM uc_leases WHERE client_id = ?1 ORDER BY start_date DESC, id DESC LIMIT 1").bind(id),
  ]);
  const row = client?.results?.[0] && { ...client.results[0], id_number: (lease?.results?.[0] as { idNumber: string | null } | undefined)?.idNumber ?? null };
  if (!row || (row as { status: string }).status === "deleted") return c.json({ error: "Client not found" }, 404);
  return c.json({ client: row, contacts: contacts?.results ?? [], projects: projects?.results ?? [], activity: activity?.results ?? [], divisions: divs?.results ?? [] });
});


const clientSchema = schemaFor(CLIENT_FIELDS);
const contactSchema = schemaFor(CONTACT_FIELDS);
type Row = Record<string, string | number | boolean | null>;

/** Divisions set by hand on a client (#706): the form sends their ids as "1,3"; null or absent leaves them as they are. */
async function saveDivisions(db: D1Database, clientId: number, body: unknown, userId: number) {
  const raw = (body as { divisionIds?: unknown } | null)?.divisionIds;
  if (raw === undefined) return;
  const ids = [...new Set(String(raw ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const valid = ids.length
    ? (await db.prepare(`SELECT id, name FROM divisions WHERE id IN (${ids.map(() => "?").join(",")}) ORDER BY id`).bind(...ids).all<{ id: number; name: string }>()).results
    : [];
  const before = (await db.prepare("SELECT division_id AS id FROM client_divisions WHERE client_id = ?1 ORDER BY division_id").bind(clientId).all<{ id: number }>()).results.map((r) => r.id);
  if (before.join(",") === valid.map((d) => d.id).join(",")) return;
  await db.batch([
    db.prepare("DELETE FROM client_divisions WHERE client_id = ?1").bind(clientId),
    ...valid.map((d) => db.prepare("INSERT INTO client_divisions (client_id, division_id) VALUES (?1, ?2)").bind(clientId, d.id)),
    auditStatement(db, { userId, entityType: "client", entityId: clientId, action: "update", summary: `Divisions set to ${valid.map((d) => d.name).join(", ") || "none"}` }),
  ]);
}

/** Next free client code: highest numeric code + 1 (the 9xxxx demo range is ignored). Starts at 10001. */
export async function nextClientCode(db: D1Database): Promise<string> {
  const r = await db
    .prepare("SELECT MAX(CAST(code AS INTEGER)) AS m FROM clients WHERE code GLOB '[0-9]*' AND CAST(code AS INTEGER) < 90000")
    .first<{ m: number | null }>();
  return String((r?.m ?? 10000) + 1);
}

clients.get("/next-code", async (c) => c.json({ code: await nextClientCode(c.env.DB) }));

clients.post("/", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "clients")) return c.json({ error: "You can view clients but not add them." }, 403);
  const body = await c.req.json().catch(() => null);
  const parsed = clientSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const dupe = await db.prepare("SELECT name, status FROM clients WHERE code = ?1").bind(data.code).first<{ name: string; status: string }>();
  if (dupe) return c.json({ error: `Client code ${data.code} is already used by “${dupe.name}”${dupe.status === "deleted" ? " (deleted)" : ""}.` }, 409);
  // Dad #1207: no second client with the same name (case and extra spaces ignored). Existing duplicates are left alone.
  const same = await db
    .prepare("SELECT code, name FROM clients WHERE status <> 'deleted' AND lower(trim(name)) = lower(?1)")
    .bind(String(data.name).trim().replace(/\s+/g, " "))
    .first<{ code: string; name: string }>();
  if (same) return c.json({ error: `A client named “${same.name}” already exists (code ${same.code}).` }, 409);
  const { cols, values } = columnsFor(CLIENT_FIELDS, data);
  const row = await insertStatement(db, "clients", cols, values, user.id).first<{ id: number }>();
  await auditStatement(db, { userId: user.id, entityType: "client", entityId: row!.id, action: "create", summary: `Created client ${data.code} · ${data.name}` }).run();
  await saveDivisions(db, row!.id, body, user.id);
  return c.json({ id: row!.id }, 201);
});

clients.put("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "clients")) return c.json({ error: "You can view clients but not change them." }, 403);
  const id = Number(c.req.param("id"));
  const body = await c.req.json().catch(() => null);
  const parsed = clientSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM clients WHERE id = ?1 AND status <> 'deleted'").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Client not found" }, 404);
  // Dad #1349: the tenant card's ID is saved on all the tenant's leases; checked before anything is written.
  const rawId = (body as { idNumber?: unknown }).idNumber;
  const idNumber = rawId === undefined ? undefined : String(rawId ?? "").trim().slice(0, 40) || null;
  let idChange = false;
  if (idNumber !== undefined) {
    const leases = (await db.prepare("SELECT qatari_id AS q FROM uc_leases WHERE client_id = ?1").bind(id).all<{ q: string | null }>()).results;
    if (!leases.length && idNumber) return c.json({ error: "This tenant has no lease yet: add one in Rentals, then the ID." }, 409);
    idChange = leases.some((l) => (l.q ?? null) !== idNumber);
  }
  let renamed: number[] = [];
  if (data.code !== old.code) {
    if (await db.prepare("SELECT 1 AS x FROM clients WHERE code = ?1 AND id <> ?2").bind(data.code, id).first()) {
      return c.json({ error: `Client code ${data.code} is already used by another client.` }, 409);
    }
    const projects = (await db.prepare("SELECT id FROM projects WHERE client_id = ?1").bind(id).all<{ id: number }>()).results;
    if (projects.length) {
      // Dad #1128: any client may change code (was prospects only, #704). Its projects are renumbered and re-sent to the
      // Workforce Tracker, which adds them under the new codes; hours already booked stay under the old codes there.
      // Dad #1199: only the client-code part changes ("200-7" → "300-7"); a code typed by hand that does not start with it stays.
      const newCode = "?1 || substr(p.code, length(?3) + 1)";
      const ours = "substr(p.code, 1, length(?3) + 1) = ?3 || '-'";
      const clash = await db
        .prepare(`SELECT p2.code FROM projects p JOIN projects p2 ON p2.code = ${newCode} AND p2.client_id <> p.client_id WHERE p.client_id = ?2 AND ${ours} LIMIT 1`)
        .bind(data.code, id, old.code)
        .first<{ code: string }>();
      if (clash) return c.json({ error: `Project code ${clash.code} is already used by another client.` }, 409);
      await db.batch([
        db.prepare(`UPDATE projects AS p SET code = ${newCode}, updated_at = ?4, updated_by = ?5 WHERE p.client_id = ?2 AND ${ours}`).bind(data.code, id, old.code, Date.now(), user.id),
        auditStatement(db, { userId: user.id, entityType: "client", entityId: id, action: "update", summary: `Projects renumbered ${old.code}-… to ${data.code}-…` }),
      ]);
      renamed = projects.map((p) => p.id);
    }
  }
  const changed = await updateWithAudit(db, { table: "clients", entityType: "client", id, fields: CLIENT_FIELDS, old, data, userId: user.id });
  await saveDivisions(db, id, body, user.id);
  if (idChange) {
    await db.batch([
      db.prepare("UPDATE uc_leases SET qatari_id = ?1, updated_at = ?2, updated_by = ?3 WHERE client_id = ?4").bind(idNumber, Date.now(), user.id, id),
      auditStatement(db, { userId: user.id, entityType: "client", entityId: id, action: "update", summary: `ID set to ${idNumber ?? "empty"}` }),
    ]);
  }
  for (const pid of renamed) syncProjectLater(c, pid);
  return c.json({ ok: true, changed: changed + (idChange ? 1 : 0) });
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
    auditStatement(db, { userId: user.id, entityType: "client", entityId: id, action: "delete", summary: `Deleted client ${old.code} · ${old.name}` }),
  ]);
  return c.json({ ok: true });
});

// ---- Contacts of a client ----

async function clearOtherPrimary(db: D1Database, clientId: number, keepId: number) {
  await db.prepare("UPDATE contacts SET is_primary = 0 WHERE client_id = ?1 AND id <> ?2 AND is_primary = 1").bind(clientId, keepId).run();
}

clients.post("/:id{[0-9]+}/contacts", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "clients")) return c.json({ error: "You can view clients but not change them." }, 403);
  const clientId = Number(c.req.param("id"));
  const parsed = contactSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  if (!(await db.prepare("SELECT 1 AS x FROM clients WHERE id = ?1 AND status <> 'deleted'").bind(clientId).first())) return c.json({ error: "Client not found" }, 404);
  const { cols, values } = columnsFor(CONTACT_FIELDS, data);
  const row = await insertStatement(db, "contacts", ["client_id", ...cols], [clientId, ...values], user.id).first<{ id: number }>();
  if (data.isPrimary) await clearOtherPrimary(db, clientId, row!.id);
  await auditStatement(db, { userId: user.id, entityType: "client", entityId: clientId, action: "update", summary: `Added contact ${data.name}` }).run();
  return c.json({ id: row!.id }, 201);
});

clients.put("/:id{[0-9]+}/contacts/:cid{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "clients")) return c.json({ error: "You can view clients but not change them." }, 403);
  const clientId = Number(c.req.param("id"));
  const cid = Number(c.req.param("cid"));
  const parsed = contactSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM contacts WHERE id = ?1 AND client_id = ?2").bind(cid, clientId).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Contact not found" }, 404);
  await updateWithAudit(db, { table: "contacts", entityType: "contact", id: cid, fields: CONTACT_FIELDS, old, data, userId: user.id });
  if (data.isPrimary) await clearOtherPrimary(db, clientId, cid);
  return c.json({ ok: true });
});

clients.delete("/:id{[0-9]+}/contacts/:cid{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "clients")) return c.json({ error: "You can view clients but not change them." }, 403);
  const clientId = Number(c.req.param("id"));
  const cid = Number(c.req.param("cid"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT name FROM contacts WHERE id = ?1 AND client_id = ?2").bind(cid, clientId).first<{ name: string }>();
  if (!old) return c.json({ error: "Contact not found" }, 404);
  await db.batch([
    db.prepare("UPDATE contacts SET status = 'inactive', is_primary = 0, updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(Date.now(), user.id, cid),
    auditStatement(db, { userId: user.id, entityType: "client", entityId: clientId, action: "update", summary: `Removed contact ${old.name}` }),
  ]);
  return c.json({ ok: true });
});
