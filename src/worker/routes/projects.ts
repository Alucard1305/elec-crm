import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { PROJECT_FIELDS, PROJECT_STATUSES, PROJECT_TYPES, TRACKER_DIVISIONS } from "../../shared/entities";
import { syncProjectLater } from "../lib/tracker-sync";
import { auditStatement, canEditModule, canViewModule, columnsFor, notPrivate, firstIssue, schemaFor, updateWithAudit } from "../lib/entity";

/** Projects: code = <client code>-<sequence per client>, e.g. "10357-4". Linked to a division and a client. */
export const projects = new Hono<AppEnv>();

const projectSchema = schemaFor(PROJECT_FIELDS);
type Row = Record<string, string | number | boolean | null>;

const SORTABLE: Record<string, string> = {
  code: "c.code, p.seq",
  description: "p.description",
  client: "c.name",
  division: "d.name",
  type: "p.type",
  status: "p.status",
  startDate: "p.start_date",
  amount: "p.amount",
  updatedAt: "p.updated_at",
};

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  status: z.string().optional(),
  open: z.literal("1").optional(),
  type: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
  clientId: z.coerce.number().int().optional(),
});

projects.get("/", async (c) => {
  const parsed = listQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "Invalid query" }, 400);
  const p = parsed.data;
  const user = c.get("user");
  const w = new Where();
  if (p.q) {
    w.add((n) => `(p.code LIKE ${n(likePattern(p.q!, "prefix"))} ESCAPE '\\' OR p.description LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\' OR c.name LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\')`);
  }
  if (p.status) w.add((n) => `p.status = ${n(p.status)}`);
  if (p.open) w.raw("p.status IN ('open','in_progress','on_hold')");
  // AMC projects are often typed Supply; "AMC" in the name counts too (Dad #1021).
  if (p.type === "amc") w.raw("(p.type = 'amc' OR p.description LIKE '%AMC%')");
  else if (p.type) w.add((n) => `p.type = ${n(p.type)}`);
  if (p.divisionId) w.add((n) => `p.division_id = ${n(p.divisionId)}`);
  if (p.clientId) w.add((n) => `p.client_id = ${n(p.clientId)}`);
  w.raw(notPrivate(user, "c"));
  // Divisions this user may not see are left out (SPEC §5).
  if (!user.isSuperAdmin && user.permissions.projects) {
    const hidden = Object.entries(user.permissions.projects).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`p.division_id NOT IN (${hidden.join(",")})`);
  }
  const order = (p.sort && SORTABLE[p.sort]) || "p.updated_at";
  const dir = p.sort ? (p.dir === "desc" ? "DESC" : "ASC") : "DESC";
  return c.json(
    await pagedList(c.env.DB, {
      select: `p.id, p.code, p.description, p.type, p.status, p.amount, p.currency, p.start_date AS startDate, p.end_date AS endDate, p.updated_at AS updatedAt,
               c.id AS clientId, c.code AS clientCode, c.name AS clientName, p.division_id AS divisionId, d.name AS divisionName, d.slug AS divisionSlug, p.tracker_division AS trackerDivision`,
      from: `FROM projects p JOIN clients c ON c.id = p.client_id JOIN divisions d ON d.id = p.division_id ${w.sql}`,
      params: w.params,
      orderBy: `${order.split(", ").map((o) => `${o} ${dir}`).join(", ")}, p.id`,
      page: p.page,
      pageSize: p.pageSize,
    }),
  );
});

projects.get("/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [p, activity] = await db.batch([
    db.prepare(
      `SELECT p.*, c.code AS client_code, c.name AS client_name, c.super_admin_only AS client_private, c.currency AS client_currency, d.name AS division_name, d.slug AS division_slug,
              ct.name AS contact_name, ct.title AS contact_title, ct.mobile AS contact_mobile, ct.phone AS contact_phone, ct.email AS contact_email
       FROM projects p JOIN clients c ON c.id = p.client_id JOIN divisions d ON d.id = p.division_id LEFT JOIN contacts ct ON ct.id = p.contact_id
       WHERE p.id = ?1`,
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity_type = 'project' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30`,
    ).bind(id),
  ]);
  const row = p?.results?.[0] as Record<string, unknown> | undefined;
  if (!row || !canViewModule(c.get("user"), "projects", Number(row.division_id)) || (row.client_private && !c.get("user").isSuperAdmin)) return c.json({ error: "Project not found" }, 404);
  return c.json({ project: row, activity: activity?.results ?? [] });
});

/** Contacts of a client, for the project form. */
projects.get("/client-contacts/:clientId{[0-9]+}", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT id, title, name FROM contacts WHERE client_id = ?1 AND status = 'active' ORDER BY is_primary DESC, name")
    .bind(Number(c.req.param("clientId")))
    .all<{ id: number; title: string | null; name: string }>();
  return c.json(results.map((r) => ({ value: r.id, label: `${r.title ? r.title + " " : ""}${r.name}` })));
});

/**
 * Inserts a project with the next sequence for its client in one statement, so two people creating
 * a project for the same client at once cannot get the same code (the unique index is the backstop).
 * `forceSeq` is used by the import when the old project code is known (e.g. "10357-4" → 4).
 */
export function insertProjectStatement(db: D1Database, data: Row, userId: number, forceSeq?: number) {
  const fields = PROJECT_FIELDS.filter((f) => f.key !== "clientId");
  const { cols, values } = columnsFor(fields, data);
  const base = 3;
  const seqExpr = `CAST(COALESCE(?3, COALESCE((SELECT MAX(seq) FROM projects WHERE client_id = ?1), 0) + 1) AS INTEGER)`;
  const sql = `INSERT INTO projects (client_id, created_by, updated_by, seq, code, ${cols.join(", ")})
    SELECT ?1, ?2, ?2, ${seqExpr}, cl.code || '-' || (${seqExpr}), ${cols.map((_, i) => `?${i + base + 1}`).join(", ")}
    FROM clients cl WHERE cl.id = ?1 RETURNING id, code`;
  return db.prepare(sql).bind(data.clientId, userId, forceSeq ?? null, ...values);
}

export function insertProject(db: D1Database, data: Row, userId: number, forceSeq?: number) {
  return insertProjectStatement(db, data, userId, forceSeq).first<{ id: number; code: string }>();
}

/** Dad #1071: a name typed with its project code in front ("516-1 - Panel") would show the code twice. */
export function stripProjectCode(clientCode: string, description: unknown) {
  const d = String(description ?? "").trim();
  if (!d.startsWith(`${clientCode}-`)) return d;
  const rest = d.slice(clientCode.length + 1).replace(/^\d+\s*-\s*/, "").trim();
  return rest && rest !== d.slice(clientCode.length + 1) ? rest : d;
}

projects.post("/", async (c) => {
  const user = c.get("user");
  const parsed = projectSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  if (!canEditModule(user, "projects", Number(data.divisionId))) return c.json({ error: "You cannot add projects in this division." }, 403);
  const db = c.env.DB;
  const client = await db.prepare("SELECT code FROM clients WHERE id = ?1 AND status <> 'deleted'").bind(data.clientId).first<{ code: string }>();
  if (!client) return c.json({ error: "Choose a client." }, 400);
  data.description = stripProjectCode(client.code, data.description);
  if (data.contactId && !(await db.prepare("SELECT 1 AS x FROM contacts WHERE id = ?1 AND client_id = ?2").bind(data.contactId, data.clientId).first())) {
    return c.json({ error: "That contact belongs to another client." }, 400);
  }
  let row: { id: number; code: string } | null = null;
  for (let attempt = 0; attempt < 3 && !row; attempt++) {
    try {
      row = await insertProject(db, data, user.id);
    } catch (e) {
      if (!String(e).includes("UNIQUE") || attempt === 2) throw e;
    }
  }
  await auditStatement(db, { userId: user.id, divisionId: Number(data.divisionId), entityType: "project", entityId: row!.id, action: "create", summary: `Created project ${row!.code} - ${data.description}` }).run();
  syncProjectLater(c, row!.id);
  return c.json({ id: row!.id, code: row!.code }, 201);
});

projects.put("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const parsed = projectSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM projects WHERE id = ?1").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Project not found" }, 404);
  if (!canEditModule(user, "projects", Number(old.division_id)) || !canEditModule(user, "projects", Number(data.divisionId))) {
    return c.json({ error: "You cannot change projects in this division." }, 403);
  }
  if (Number(data.clientId) !== Number(old.client_id)) return c.json({ error: "The client of a project cannot change (the project code starts with the client code)." }, 400);
  data.description = stripProjectCode(String(old.code).replace(/-\d+$/, ""), data.description);
  if (data.contactId && !(await db.prepare("SELECT 1 AS x FROM contacts WHERE id = ?1 AND client_id = ?2").bind(data.contactId, old.client_id).first())) {
    return c.json({ error: "That contact belongs to another client." }, 400);
  }
  const changed = await updateWithAudit(db, {
    table: "projects",
    entityType: "project",
    id,
    fields: PROJECT_FIELDS.filter((f) => f.key !== "clientId"),
    old,
    data,
    userId: user.id,
    divisionId: Number(data.divisionId),
  });
  syncProjectLater(c, id);
  return c.json({ ok: true, changed });
});

/** Status only, changed straight from the projects list (Dad #715). */
/** One field changed straight from the list: Status (#715) and the Elec Qatar division, e.g. Cooling (#781, #783). */
async function quickUpdate(c: Context<AppEnv>, key: "status" | "type" | "trackerDivision", value: string | null) {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT p.*, d.slug AS division_slug FROM projects p JOIN divisions d ON d.id = p.division_id WHERE p.id = ?1").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Project not found" }, 404);
  if (!canEditModule(user, "projects", Number(old.division_id))) return c.json({ error: "You cannot change projects in this division." }, 403);
  if (key === "trackerDivision" && old.division_slug !== "elec-qatar") return c.json({ error: "Only Elec Qatar projects have a sub-division." }, 400);
  const changed = await updateWithAudit(db, {
    table: "projects",
    entityType: "project",
    id,
    fields: PROJECT_FIELDS.filter((f) => f.key === key),
    old,
    data: { [key]: value },
    userId: user.id,
    divisionId: Number(old.division_id),
  });
  syncProjectLater(c, id);
  return c.json({ ok: true, changed });
}

projects.put("/:id{[0-9]+}/status", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { status?: unknown } | null;
  const status = String(body?.status ?? "");
  if (!PROJECT_STATUSES.some((s) => s.value === status)) return c.json({ error: "Unknown status." }, 400);
  return quickUpdate(c, "status", status);
});

/** Type only, set for many projects at once from the list (Dad #951). */
projects.put("/:id{[0-9]+}/type", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { type?: unknown } | null;
  const type = String(body?.type ?? "");
  if (!PROJECT_TYPES.some((t) => t.value === type)) return c.json({ error: "Unknown type." }, 400);
  return quickUpdate(c, "type", type);
});

projects.put("/:id{[0-9]+}/tracker-division", async (c) => {
  const body = (await c.req.json().catch(() => null)) as { trackerDivision?: unknown } | null;
  const v = body?.trackerDivision ? String(body.trackerDivision) : null;
  if (v !== null && !(TRACKER_DIVISIONS as readonly string[]).includes(v)) return c.json({ error: "Unknown division." }, 400);
  return quickUpdate(c, "trackerDivision", v);
});
