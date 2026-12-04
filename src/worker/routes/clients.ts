import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pageQuery } from "../lib/http";
import type { ClientListRow, Paged } from "../../shared/types";

/**
 * Read-only client endpoints used by the Phase 0 shell to demonstrate list views and record pages.
 * Phase 1 adds create/edit, saved filters and the full Client 360° page.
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
  const where: string[] = [];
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
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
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
  if (!row) return c.json({ error: "Client not found" }, 404);
  return c.json({ client: row, contacts: contacts?.results ?? [], projects: projects?.results ?? [], activity: activity?.results ?? [] });
});
