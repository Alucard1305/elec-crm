import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { PROJECT_FIELDS, PROJECT_STATUSES, PROJECT_TYPES, TRACKER_DIVISIONS, type FieldDef } from "../../shared/entities";
import { todayInQatar } from "../../shared/format";
import { syncProjectLater } from "../lib/tracker-sync";
import { auditStatement, canEditModule, canViewModule, columnsFor, notPrivate, firstIssue, schemaFor, updateWithAudit } from "../lib/entity";

/** Projects: code = <client code>-<sequence per client>, e.g. "10357-4". Linked to a division and a client. */
export const projects = new Hono<AppEnv>();

const projectSchema = schemaFor(PROJECT_FIELDS);

/** Dad #1199: the project code is typed freely, on a new project (blank = next number) and on an existing one. */
const CODE_FIELD: FieldDef = { key: "code", col: "code", label: "Project code", kind: "text", max: 30 };
const codeSchema = z.object({ code: z.string().trim().max(30, "The project code is at most 30 characters.").optional() });
const TAKEN = (code: unknown) => `Project code ${String(code)} is already used.`;
type Row = Record<string, string | number | boolean | null>;

const SORTABLE: Record<string, string> = {
  code: "c.code, p.seq",
  description: "p.description",
  client: "c.name",
  division: "d.name",
  type: "p.type",
  status: "p.status",
  startDate: "p.start_date",
  calendarMonth: "p.calendar_month",
  endDate: "p.end_date",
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
  /** Dad #1335: Urban Capital leases ending within this many days (already ended ones too, while open). */
  endingDays: z.coerce.number().int().min(1).max(366).optional(),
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
  // Dad #1232: On hold projects are not open.
  if (p.open) w.raw("p.status IN ('open','in_progress')");
  // AMC projects are often typed Supply; "AMC" in the name counts too (Dad #1021).
  if (p.type === "amc") w.raw("(p.type = 'amc' OR p.description LIKE '%AMC%')");
  else if (p.type) w.add((n) => `p.type = ${n(p.type)}`);
  if (p.endingDays) w.add((n) => `p.end_date IS NOT NULL AND p.end_date <= date(${n(todayInQatar())}, '+' || ${n(p.endingDays)} || ' days') AND p.status IN ('open','in_progress')`);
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
      select: `p.id, p.code, p.description, p.type, p.status, p.amount, p.currency, p.start_date AS startDate, p.end_date AS endDate, p.calendar_month AS calendarMonth, p.updated_at AS updatedAt,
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
 * `code` is a code typed by hand (Dad #1199); without it the code is "<client code>-<seq>".
 */
export function insertProjectStatement(db: D1Database, data: Row, userId: number, forceSeq?: number, code?: string) {
  const fields = PROJECT_FIELDS.filter((f) => f.key !== "clientId");
  const { cols, values } = columnsFor(fields, data);
  const base = 3;
  const seqExpr = `CAST(COALESCE(?3, COALESCE((SELECT MAX(seq) FROM projects WHERE client_id = ?1), 0) + 1) AS INTEGER)`;
  const sql = `INSERT INTO projects (client_id, created_by, updated_by, seq, code, ${cols.join(", ")})
    SELECT ?1, ?2, ?2, ${seqExpr}, COALESCE(?${base + values.length + 1}, cl.code || '-' || (${seqExpr})), ${cols.map((_, i) => `?${i + base + 1}`).join(", ")}
    FROM clients cl WHERE cl.id = ?1 RETURNING id, code`;
  return db.prepare(sql).bind(data.clientId, userId, forceSeq ?? null, ...values, code || null);
}

export function insertProject(db: D1Database, data: Row, userId: number, forceSeq?: number, code?: string) {
  return insertProjectStatement(db, data, userId, forceSeq, code).first<{ id: number; code: string }>();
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
  const body = await c.req.json().catch(() => null);
  const parsed = projectSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const typed = codeSchema.safeParse(body);
  if (!typed.success) return c.json({ error: firstIssue(typed.error) }, 400);
  const code = typed.data.code || undefined;
  const data = parsed.data as Row;
  if (!canEditModule(user, "projects", Number(data.divisionId))) return c.json({ error: "You cannot add projects in this division." }, 403);
  const db = c.env.DB;
  const client = await db.prepare("SELECT code FROM clients WHERE id = ?1 AND status <> 'deleted'").bind(data.clientId).first<{ code: string }>();
  if (!client) return c.json({ error: "Choose a client." }, 400);
  data.description = stripProjectCode(client.code, data.description);
  if (data.contactId && !(await db.prepare("SELECT 1 AS x FROM contacts WHERE id = ?1 AND client_id = ?2").bind(data.contactId, data.clientId).first())) {
    return c.json({ error: "That contact belongs to another client." }, 400);
  }
  if (code && (await db.prepare("SELECT 1 AS x FROM projects WHERE code = ?1").bind(code).first())) return c.json({ error: TAKEN(code) }, 409);
  let row: { id: number; code: string } | null = null;
  for (let attempt = 0; attempt < 3 && !row; attempt++) {
    try {
      row = await insertProject(db, data, user.id, undefined, code);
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
  const body = await c.req.json().catch(() => null);
  const parsed = projectSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const typed = codeSchema.safeParse(body);
  if (!typed.success) return c.json({ error: firstIssue(typed.error) }, 400);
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
  data.code = typed.data.code || String(old.code); // left out or blank: keep the code
  if (data.code !== old.code && (await db.prepare("SELECT 1 AS x FROM projects WHERE code = ?1 AND id <> ?2").bind(data.code, id).first())) {
    return c.json({ error: TAKEN(data.code) }, 409);
  }
  const changed = await updateWithAudit(db, {
    table: "projects",
    entityType: "project",
    id,
    fields: [...PROJECT_FIELDS.filter((f) => f.key !== "clientId"), CODE_FIELD],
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

/**
 * Dad #1090, #1097, #1110: a Jan-Dec calendar of every open project (not the Urban Capital units), with a free cell per month
 * for that month's orders and a free Division column at the end. Cells are plain text typed by hand.
 */
projects.get("/calendar", async (c) => {
  const year = Number(c.req.query("year"));
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return c.json({ error: "Invalid year" }, 400);
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can open the project calendar." }, 403); // Dad #1115
  const w = new Where();
  w.raw("d.slug <> 'urban-capital'");
  // Dad #1110: open projects; Dad #1671: a project with a Calendar month shows in that year only, whatever its status.
  w.raw(`((p.calendar_month IS NULL AND p.status = 'open') OR substr(p.calendar_month, 1, 4) = '${year}')`);
  w.raw(notPrivate(user, "c"));
  if (!user.isSuperAdmin && user.permissions.projects) {
    const hidden = Object.entries(user.permissions.projects).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`p.division_id NOT IN (${hidden.join(",")})`);
  }
  const db = c.env.DB;
  const [rows, cells] = await db.batch([
    db.prepare(
      `SELECT p.id, p.code, p.description, p.division_id AS divisionId, p.calendar_division AS calendarDivision, d.name AS divisionName, c.name AS clientName,
              p.amount, p.start_date AS startDate, p.calendar_month AS calendarMonth, p.tracker_division AS trackerDivision, d.slug AS divisionSlug
       FROM projects p JOIN clients c ON c.id = p.client_id JOIN divisions d ON d.id = p.division_id ${w.sql}
       ORDER BY c.code, p.seq, p.id`,
    ).bind(...w.params),
    db.prepare("SELECT project_id AS projectId, month, text FROM project_calendar WHERE year = ?1").bind(year),
  ]);
  const months = new Map<number, Record<number, string>>();
  for (const r of (cells?.results ?? []) as { projectId: number; month: number; text: string }[]) {
    months.set(r.projectId, { ...months.get(r.projectId), [r.month]: r.text });
  }
  return c.json({
    rows: ((rows?.results ?? []) as Record<string, unknown>[]).map(({ amount, startDate, calendarMonth, trackerDivision, divisionSlug, ...r }) => {
      const m: Record<number, string> = { ...months.get(Number(r.id)) };
      // Dad #1175: the contract Amount shows by itself in the Start date month (#1671: the Calendar month when set), unless that cell was typed.
      const when = typeof calendarMonth === "string" ? calendarMonth : startDate;
      const start = typeof when === "string" && when.startsWith(`${year}-`) ? Number(when.slice(5, 7)) : 0;
      if (start && amount != null && m[start] === undefined) m[start] = (Number(amount) / 100).toFixed(2);
      // Dad #1665: an empty Division cell shows the project's own division (EQ Technical, or an Elec Qatar project's Tracker division).
      const calendarDivision = r.calendarDivision ?? CALENDAR_DIVISION[String(trackerDivision)] ?? (divisionSlug === "eq-technical" ? "Technical" : null);
      return { ...r, calendarDivision, months: m, canEdit: canEditModule(user, "projects", Number(r.divisionId)) };
    }),
  });
});

/** Dad #1665: Tracker division -> the calendar's Division menu (MEP, Cooling, Technical, Metal). */
const CALENDAR_DIVISION: Record<string, string> = { "MEP DIVISION": "MEP", "COOLING DIVISION": "Cooling", "TECHNICAL DIVISION": "Technical", "METAL DIVISION": "Metal" };

const calendarCell = z.object({
  year: z.number().int().min(2000).max(2100),
  /** 1-12 for a month; 0 for the free Division column. */
  month: z.number().int().min(0).max(12),
  text: z.string().trim().max(200),
});

projects.put("/:id{[0-9]+}/calendar", async (c) => {
  const parsed = calendarCell.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const { year, month, text } = parsed.data;
  const id = Number(c.req.param("id"));
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can change the project calendar." }, 403); // Dad #1115
  const db = c.env.DB;
  const p = await db.prepare("SELECT division_id FROM projects WHERE id = ?1").bind(id).first<{ division_id: number }>();
  if (!p) return c.json({ error: "Project not found" }, 404);
  if (!canEditModule(user, "projects", p.division_id)) return c.json({ error: "You cannot change projects in this division." }, 403);
  if (month === 0) {
    await db.prepare("UPDATE projects SET calendar_division = ?2 WHERE id = ?1").bind(id, text || null).run();
  } else if (!text) {
    await db.prepare("DELETE FROM project_calendar WHERE project_id = ?1 AND year = ?2 AND month = ?3").bind(id, year, month).run();
  } else {
    await db
      .prepare(
        `INSERT INTO project_calendar (project_id, year, month, text, updated_by) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (project_id, year, month) DO UPDATE SET text = excluded.text, updated_by = excluded.updated_by, updated_at = unixepoch() * 1000`,
      )
      .bind(id, year, month, text, user.id)
      .run();
  }
  return c.json({ ok: true });
});

/** What can point at a project (except its calendar cells, deleted with it); one link blocks the delete. */
const PROJECT_LINKS: [table: string, label: string][] = [
  ["estimates", "estimates"], ["client_purchase_orders", "client POs"], ["invoices", "invoices"], ["delivery_notes", "delivery notes"],
  ["rfqs", "RFQs"], ["supplier_purchase_orders", "supplier POs"], ["letters", "letters"], ["payments_received", "payments"],
  ["bank_transactions", "bank transactions"], ["expenses", "cash expenses"], ["amc_contracts", "AMC contracts"], ["uc_units", "units"], ["uc_furniture", "furniture"],
];

/** Dad #1184: delete a project typed by mistake. Super Admin only, and only when nothing is linked to it. */
projects.delete("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can delete projects." }, 403);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const p = await db.prepare("SELECT code, description, division_id FROM projects WHERE id = ?1").bind(id).first<{ code: string; description: string; division_id: number }>();
  if (!p) return c.json({ error: "Project not found" }, 404);
  const counts = await db.batch(PROJECT_LINKS.map(([t]) => db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE project_id = ?1`).bind(id)));
  const linked = PROJECT_LINKS.flatMap(([, label], i) => {
    const n = Number((counts[i]?.results?.[0] as { n: number } | undefined)?.n ?? 0);
    return n ? [`${n} ${label}`] : [];
  });
  if (linked.length) return c.json({ error: `${p.code} cannot be deleted: it has ${linked.join(", ")}.` }, 409);
  await db.batch([
    db.prepare("DELETE FROM project_calendar WHERE project_id = ?1").bind(id),
    db.prepare("DELETE FROM projects WHERE id = ?1").bind(id),
    auditStatement(db, { userId: user.id, divisionId: p.division_id, entityType: "project", entityId: id, action: "delete", summary: `Deleted project ${p.code} · ${p.description}` }),
  ]);
  return c.json({ ok: true });
});
