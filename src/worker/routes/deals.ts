import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import type { AppEnv } from "../env";
import { auditStatement } from "../lib/entity";
import { DEAL_SOURCES, DEAL_STAGES } from "../../shared/deals";

/** Deals area (#791/#797): Group Super Admin only. Requests, urgency reminders, notes; files via /attachments (entity "deal"). */
export const deals = new Hono<AppEnv>();

const superAdminOnly = createMiddleware<AppEnv>(async (c, next) => {
  if (!c.get("user").isSuperAdmin) return c.json({ error: "Only the Group Super Admin can do this." }, 403);
  await next();
});
// Mounted at "/", so guard only the /deals paths.
deals.use("/deals", superAdminOnly);
deals.use("/deals/*", superAdminOnly);

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const body = z.object({
  receivedDate: date,
  company: z.string().trim().min(1).max(200),
  contact: z.string().trim().max(200).nullish(),
  client: z.string().trim().max(200).nullish(),
  project: z.string().trim().max(200).nullish(),
  margin: z.string().trim().max(100).nullish(),
  source: z.enum(DEAL_SOURCES),
  subject: z.string().trim().min(1).max(300),
  stage: z.enum(DEAL_STAGES),
  urgent: z.boolean(),
  reminderDate: date.nullish().or(z.literal("")),
  notes: z.string().max(20_000).nullish(),
});

const COLS = `id, received_date AS receivedDate, company, contact, client, project, margin, source, subject, stage, urgent, reminder_date AS reminderDate, notes, updated_at AS updatedAt`;

deals.get("/deals", async (c) => {
  // Open deals first, urgent and earliest reminder on top; closed (won/lost) at the bottom.
  const { results } = await c.env.DB.prepare(
    `SELECT ${COLS} FROM deals ORDER BY stage IN ('won', 'lost'), urgent DESC, reminder_date IS NULL, reminder_date, received_date DESC, id DESC LIMIT 1000`,
  ).all();
  return c.json(results.map((r) => ({ ...r, urgent: !!r.urgent })));
});

const values = (b: z.infer<typeof body>) => [b.receivedDate, b.company, b.contact || null, b.source, b.subject, b.stage, b.urgent ? 1 : 0, b.reminderDate || null, b.notes || null, b.client || null, b.project || null, b.margin || null];

deals.post("/deals", async (c) => {
  const parsed = body.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Please check the values.", issues: parsed.error.issues }, 400);
  const user = c.get("user");
  const db = c.env.DB;
  const row = await db
    .prepare(
      "INSERT INTO deals (received_date, company, contact, source, subject, stage, urgent, reminder_date, notes, client, project, margin, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13) RETURNING id",
    )
    .bind(...values(parsed.data), user.id)
    .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, entityType: "deal", entityId: row!.id, action: "create", summary: `Deal ${parsed.data.company}: ${parsed.data.subject}` }).run();
  return c.json({ id: row!.id }, 201);
});

deals.put("/deals/:id{[0-9]+}", async (c) => {
  const parsed = body.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Please check the values.", issues: parsed.error.issues }, 400);
  const id = Number(c.req.param("id"));
  const user = c.get("user");
  const db = c.env.DB;
  const res = await db
    .prepare(
      "UPDATE deals SET received_date = ?1, company = ?2, contact = ?3, source = ?4, subject = ?5, stage = ?6, urgent = ?7, reminder_date = ?8, notes = ?9, client = ?10, project = ?11, margin = ?12, updated_by = ?13, updated_at = ?14 WHERE id = ?15 RETURNING id",
    )
    .bind(...values(parsed.data), user.id, Date.now(), id)
    .first<{ id: number }>();
  if (!res) return c.json({ error: "Deal not found." }, 404);
  await auditStatement(db, { userId: user.id, entityType: "deal", entityId: id, action: "update", summary: `Deal ${parsed.data.company}: ${parsed.data.stage}` }).run();
  return c.json({ ok: true });
});

/** Dad #1386: DELETE at the end of a deal row. Refused while the deal has files, which the app never deletes (as for AMC contracts). */
deals.delete("/deals/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const user = c.get("user");
  const db = c.env.DB;
  const d = await db
    .prepare("SELECT company, subject, (SELECT COUNT(*) FROM attachments f WHERE f.entity_type = 'deal' AND f.entity_id = deals.id AND f.status = 'active') AS files FROM deals WHERE id = ?1")
    .bind(id)
    .first<{ company: string; subject: string; files: number }>();
  if (!d) return c.json({ error: "Deal not found." }, 404);
  if (d.files) return c.json({ error: `This deal cannot be deleted: it has ${d.files} file${d.files === 1 ? "" : "s"}. Delete the files first.` }, 409);
  await db.batch([
    db.prepare("DELETE FROM deals WHERE id = ?1").bind(id),
    auditStatement(db, { userId: user.id, entityType: "deal", entityId: id, action: "delete", summary: `Deleted deal ${d.company}: ${d.subject}` }),
  ]);
  return c.json({ ok: true });
});
