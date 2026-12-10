import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { DOC_TYPES } from "../../shared/numbering";
import { configureSequence } from "../lib/numbering";
import { usersAdmin } from "./users-admin";
import { importApi } from "./import";
import { DEFAULT_BODY, DEFAULT_SUBJECT } from "./email";
import { salaryRules } from "./people";
import { sendToTracker, trackerProjects } from "../lib/tracker-sync";

/** Admin endpoints available in Phase 0: number sequences (view + continue numbering). */
export const admin = new Hono<AppEnv>();

admin.use("*", async (c, next) => {
  if (!c.get("user").isSuperAdmin) return c.json({ error: "Only the Group Super Admin can do this." }, 403);
  await next();
});

admin.get("/number-sequences", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT s.id, s.division_id AS divisionId, d.name AS divisionName, s.doc_type AS docType, s.year, s.next_number AS nextNumber, s.padding
     FROM number_sequences s JOIN divisions d ON d.id = s.division_id ORDER BY d.sort_order, s.doc_type, s.year DESC LIMIT 500`,
  ).all();
  return c.json(results);
});

const seqBody = z.object({
  divisionId: z.number().int().positive(),
  docType: z.enum(DOC_TYPES),
  year: z.number().int().min(2000).max(2999),
  nextNumber: z.number().int().min(1).max(99_999_999),
  padding: z.number().int().min(1).max(8),
});

admin.put("/number-sequences", async (c) => {
  const parsed = seqBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Please check the values.", issues: parsed.error.issues }, 400);
  const b = parsed.data;
  try {
    await configureSequence(c.env.DB, b.divisionId, b.docType, b.year, b.nextNumber, b.padding);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 409);
  }
  await c.env.DB.prepare(
    "INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'number_sequence', 0, 'update', ?3)",
  )
    .bind(c.get("user").id, b.divisionId, `${b.docType} ${b.year}: next number ${b.nextNumber}, padding ${b.padding}`)
    .run();
  return c.json({ ok: true });
});

admin.route("/users", usersAdmin);
admin.route("/import", importApi);

/** Exchange rates: value of 1 unit of a currency in QAR (used for product margins now, documents later). */
admin.get("/exchange-rates", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT currency, rate_micros AS rateMicros, effective_date AS effectiveDate FROM exchange_rates fx
     WHERE id = (SELECT id FROM exchange_rates x WHERE x.currency = fx.currency ORDER BY effective_date DESC, id DESC LIMIT 1) ORDER BY currency`,
  ).all();
  return c.json(results);
});

const fxBody = z.object({
  currency: z.string().regex(/^[A-Z]{3}$/).refine((v) => v !== "QAR"),
  rateMicros: z.number().int().positive().max(1_000_000_000),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

admin.post("/exchange-rates", async (c) => {
  const b = fxBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Enter a currency and a rate, e.g. 1 EUR = 3.9500 QAR." }, 400);
  const userId = c.get("user").id;
  await c.env.DB.prepare("INSERT INTO exchange_rates (currency, rate_micros, effective_date, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?4)")
    .bind(b.data.currency, b.data.rateMicros, b.data.effectiveDate, userId)
    .run();
  return c.json({ ok: true }, 201);
});

/** Approvers per division (SPEC §5: two per division, either can approve; the Super Admin approves everything). */
admin.get("/approvers", async (c) => {
  const db = c.env.DB;
  const [divs, appr, users, vat] = await db.batch([
    db.prepare("SELECT id, name FROM divisions WHERE status = 'active' ORDER BY sort_order, id"),
    db.prepare("SELECT division_id AS divisionId, user_id AS userId FROM division_approvers"),
    db.prepare("SELECT id, name, email, is_super_admin AS isSuperAdmin FROM users WHERE status = 'active' ORDER BY name"),
    db.prepare("SELECT value FROM settings WHERE key = 'vat_default_bp'"),
  ]);
  const map = new Map<number, number[]>();
  for (const a of (appr?.results ?? []) as { divisionId: number; userId: number }[]) map.set(a.divisionId, [...(map.get(a.divisionId) ?? []), a.userId]);
  return c.json({
    divisions: ((divs?.results ?? []) as { id: number; name: string }[]).map((d) => ({ ...d, approverIds: map.get(d.id) ?? [] })),
    users: users?.results ?? [],
    vatBp: Number((vat?.results?.[0] as { value: string } | undefined)?.value ?? 0) || 0,
  });
});

const approversBody = z.object({ divisionId: z.number().int().positive(), userIds: z.array(z.number().int().positive()).max(4) });

admin.put("/approvers", async (c) => {
  const b = approversBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Choose up to four approvers." }, 400);
  const db = c.env.DB;
  const userId = c.get("user").id;
  await db.batch([
    db.prepare("DELETE FROM division_approvers WHERE division_id = ?1").bind(b.data.divisionId),
    ...b.data.userIds.map((u) => db.prepare("INSERT INTO division_approvers (division_id, user_id, created_by, updated_by) VALUES (?1, ?2, ?3, ?3)").bind(b.data.divisionId, u, userId)),
    db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'division', ?2, 'update', ?3)")
      .bind(userId, b.data.divisionId, `Approvers set: ${b.data.userIds.length ? b.data.userIds.join(", ") : "none (Super Admins approve)"}`),
  ]);
  return c.json({ ok: true });
});

admin.put("/vat", async (c) => {
  const b = z.object({ vatBp: z.number().int().min(0).max(10000) }).safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Enter a VAT rate between 0 and 100%." }, 400);
  await c.env.DB.prepare("INSERT INTO settings (key, value) VALUES ('vat_default_bp', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1, updated_at = (unixepoch() * 1000)")
    .bind(String(b.data.vatBp))
    .run();
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Divisions: letterhead text and colours (logo and stamp files stay as deployed).
// ---------------------------------------------------------------------------

const opt = (max: number) => z.string().trim().max(max).nullable().optional().transform((v) => v || null);
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Colours look like #1A1A1A");
const divisionBody = z.object({
  legalName: z.string().trim().min(1, "Enter the legal name").max(150),
  tagline: opt(150),
  activityLine: opt(200),
  address: opt(200),
  poBox: opt(20),
  city: opt(60),
  phone: opt(40),
  email: z.string().trim().email("Enter a valid email").max(120).nullable().optional().or(z.literal("")).transform((v) => v || null),
  website: opt(120),
  crNumber: opt(40),
  vatNumber: opt(40),
  footerText: opt(300),
  defaultPaymentTerms: opt(300),
  primaryColor: hex,
  accentColor: hex,
});

admin.put("/divisions/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const b = divisionBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Please check the values." }, 400);
  const v = b.data;
  const db = c.env.DB;
  const me = c.get("user").id;
  if (!(await db.prepare("SELECT 1 AS x FROM divisions WHERE id = ?1").bind(id).first())) return c.json({ error: "Division not found." }, 404);
  await db.batch([
    db
      .prepare(
        `UPDATE divisions SET legal_name = ?2, tagline = ?3, activity_line = ?4, address = ?5, po_box = ?6, city = ?7, phone = ?8, email = ?9, website = ?10,
           cr_number = ?11, vat_number = ?12, footer_text = ?13, default_payment_terms = ?14, primary_color = ?15, accent_color = ?16, updated_at = ?17, updated_by = ?18
         WHERE id = ?1`,
      )
      .bind(id, v.legalName, v.tagline, v.activityLine, v.address, v.poBox, v.city, v.phone, v.email, v.website, v.crNumber, v.vatNumber, v.footerText, v.defaultPaymentTerms, v.primaryColor, v.accentColor, Date.now(), me),
    db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, changes) VALUES (?1, ?2, 'division', ?2, 'update', ?3)").bind(me, id, JSON.stringify(v)),
  ]);
  return c.json({ ok: true });
});

/** Sender addresses per division. The domain must be verified in Resend before mail goes out. */
admin.get("/sender-emails", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, division_id AS divisionId, address, display_name AS displayName, is_default AS isDefault FROM division_sender_emails ORDER BY division_id, is_default DESC, id",
  ).all();
  return c.json({ rows: results });
});

const senderBody = z.object({
  divisionId: z.number().int().positive(),
  address: z.string().trim().toLowerCase().email("Enter a valid email").max(120),
  displayName: z.string().trim().min(1, "Enter the name people see").max(80),
  isDefault: z.boolean().default(false),
});

admin.post("/sender-emails", async (c) => {
  const b = senderBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Please check the values." }, 400);
  const v = b.data;
  const db = c.env.DB;
  const me = c.get("user").id;
  if (await db.prepare("SELECT 1 AS x FROM division_sender_emails WHERE division_id = ?1 AND address = ?2").bind(v.divisionId, v.address).first()) {
    return c.json({ error: "This address is already listed for the division." }, 409);
  }
  const first = !(await db.prepare("SELECT 1 AS x FROM division_sender_emails WHERE division_id = ?1").bind(v.divisionId).first());
  const isDefault = v.isDefault || first;
  await db.batch([
    ...(isDefault ? [db.prepare("UPDATE division_sender_emails SET is_default = 0 WHERE division_id = ?1").bind(v.divisionId)] : []),
    db
      .prepare("INSERT INTO division_sender_emails (division_id, address, display_name, is_default, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?5)")
      .bind(v.divisionId, v.address, v.displayName, isDefault ? 1 : 0, me),
    db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'division', ?2, 'update', ?3)").bind(me, v.divisionId, `Sender email added: ${v.address}`),
  ]);
  return c.json({ ok: true }, 201);
});

admin.post("/sender-emails/:id{[0-9]+}/default", async (c) => {
  const db = c.env.DB;
  const s = await db.prepare("SELECT division_id FROM division_sender_emails WHERE id = ?1").bind(Number(c.req.param("id"))).first<{ division_id: number }>();
  if (!s) return c.json({ error: "Sender not found." }, 404);
  await db.batch([
    db.prepare("UPDATE division_sender_emails SET is_default = 0 WHERE division_id = ?1").bind(s.division_id),
    db.prepare("UPDATE division_sender_emails SET is_default = 1, updated_at = ?2, updated_by = ?3 WHERE id = ?1").bind(Number(c.req.param("id")), Date.now(), c.get("user").id),
  ]);
  return c.json({ ok: true });
});

/** Email history keeps the address as text, so a sender row can be removed; the log only points at it. */
admin.delete("/sender-emails/:id{[0-9]+}", async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param("id"));
  const s = await db.prepare("SELECT division_id, address FROM division_sender_emails WHERE id = ?1").bind(id).first<{ division_id: number; address: string }>();
  if (!s) return c.json({ error: "Sender not found." }, 404);
  await db.batch([
    db.prepare("UPDATE email_log SET sender_email_id = NULL WHERE sender_email_id = ?1").bind(id),
    db.prepare("DELETE FROM division_sender_emails WHERE id = ?1").bind(id),
    db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'division', ?2, 'update', ?3)").bind(c.get("user").id, s.division_id, `Sender email removed: ${s.address}`),
  ]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Email templates: one per document type, for all divisions or one division.
// ---------------------------------------------------------------------------

const TEMPLATE_DOC_TYPES = ["estimate", "client_po", "invoice", "delivery_note", "rfq", "supplier_po", "letter"] as const;

admin.get("/email-templates", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, division_id AS divisionId, doc_type AS docType, subject, body FROM email_templates ORDER BY doc_type, division_id IS NOT NULL, division_id",
  ).all();
  return c.json({ rows: results, defaults: { subject: DEFAULT_SUBJECT, body: DEFAULT_BODY } });
});

const templateBody = z.object({
  divisionId: z.number().int().positive().nullable(),
  docType: z.enum(TEMPLATE_DOC_TYPES),
  subject: z.string().trim().min(1, "Write the subject").max(300),
  body: z.string().trim().min(1, "Write the text").max(5000),
});

/** Saves the template for (document type, division); there is at most one, so saving replaces it. */
admin.put("/email-templates", async (c) => {
  const b = templateBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: b.error.issues[0]?.message ?? "Please check the values." }, 400);
  const v = b.data;
  const db = c.env.DB;
  const me = c.get("user").id;
  await db.batch([
    db.prepare("DELETE FROM email_templates WHERE doc_type = ?1 AND division_id IS ?2").bind(v.docType, v.divisionId),
    db
      .prepare("INSERT INTO email_templates (division_id, doc_type, name, subject, body, is_default, created_by, updated_by) VALUES (?1, ?2, ?2, ?3, ?4, 1, ?5, ?5)")
      .bind(v.divisionId, v.docType, v.subject, v.body, me),
    db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'email_template', 0, 'update', ?3)").bind(me, v.divisionId, `Email template for ${v.docType} saved`),
  ]);
  return c.json({ ok: true });
});

admin.delete("/email-templates/:id{[0-9]+}", async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param("id"));
  const t = await db.prepare("SELECT division_id, doc_type FROM email_templates WHERE id = ?1").bind(id).first<{ division_id: number | null; doc_type: string }>();
  if (!t) return c.json({ error: "Template not found." }, 404);
  await db.batch([
    db.prepare("DELETE FROM email_templates WHERE id = ?1").bind(id),
    db.prepare("INSERT INTO audit_log (user_id, division_id, entity_type, entity_id, action, summary) VALUES (?1, ?2, 'email_template', ?3, 'delete', ?4)").bind(c.get("user").id, t.division_id, id, `Email template for ${t.doc_type} removed (back to the standard text)`),
  ]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Audit log (read only) and salary rules
// ---------------------------------------------------------------------------

const auditQuery = z.object({
  page: z.coerce.number().int().min(1).max(10000).default(1),
  userId: z.coerce.number().int().positive().optional(),
  divisionId: z.coerce.number().int().positive().optional(),
  entityType: z.string().regex(/^[a-z_]{1,40}$/).optional(),
  action: z.string().regex(/^[a-z_]{1,40}$/).optional(),
});
const AUDIT_PAGE = 50;

admin.get("/audit", async (c) => {
  const q = auditQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid filter." }, 400);
  const f = q.data;
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.at, a.entity_type AS entityType, a.entity_id AS entityId, a.action, a.summary, a.changes, u.name AS userName, u.email AS userEmail, d.name AS divisionName
     FROM audit_log a LEFT JOIN users u ON u.id = a.user_id LEFT JOIN divisions d ON d.id = a.division_id
     WHERE (?1 IS NULL OR a.user_id = ?1) AND (?2 IS NULL OR a.division_id = ?2) AND (?3 IS NULL OR a.entity_type = ?3) AND (?4 IS NULL OR a.action = ?4)
     ORDER BY a.at DESC, a.id DESC LIMIT ?5 OFFSET ?6`,
  )
    .bind(f.userId ?? null, f.divisionId ?? null, f.entityType ?? null, f.action ?? null, AUDIT_PAGE + 1, (f.page - 1) * AUDIT_PAGE)
    .all();
  return c.json({ rows: results.slice(0, AUDIT_PAGE), hasMore: results.length > AUDIT_PAGE });
});

admin.get("/salary-rules", async (c) => c.json(await salaryRules(c.env.DB)));

const rulesBody = z.object({
  daysPerMonth: z.number().int().min(20).max(31),
  hoursPerDay: z.number().int().min(1).max(12),
  overtimeBp: z.number().int().min(10000).max(30000),
  holidayOvertimeBp: z.number().int().min(10000).max(30000),
});

admin.put("/salary-rules", async (c) => {
  const b = rulesBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Check the rules: days 20–31, hours 1–12, overtime between 100% and 300%." }, 400);
  const db = c.env.DB;
  const me = c.get("user").id;
  await db.batch([
    db
      .prepare("INSERT INTO settings (key, value, created_by, updated_by) VALUES ('salary_rules', ?1, ?2, ?2) ON CONFLICT (key) DO UPDATE SET value = ?1, updated_at = (unixepoch() * 1000), updated_by = ?2")
      .bind(JSON.stringify(b.data), me),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, changes) VALUES (?1, 'setting', 0, 'update', ?2)").bind(me, JSON.stringify({ salary_rules: b.data })),
  ]);
  return c.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Export everything: every table, page by page, for the "Export to Excel" button.
// Login sessions and password / link secrets are left out.
// ---------------------------------------------------------------------------

const EXPORT_PAGE = 1000;
const SECRET_COLUMN = /password|token|secret/i;

async function exportTables(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT IN ('sessions', 'd1_migrations') ORDER BY name")
    .all<{ name: string }>();
  return results.map((r) => r.name);
}

/** Sends every project (not the demo ones) to the Workforce Tracker: the first time, and to catch up after a failure. */
admin.post("/tracker-sync", async (c) => {
  const r = await sendToTracker(c.env, await trackerProjects(c.env.DB));
  return r.ok ? c.json(r) : c.json({ error: r.error }, 502);
});

admin.get("/export", async (c) => c.json({ tables: await exportTables(c.env.DB) }));

admin.get("/export/:table{[a-z_]+}", async (c) => {
  const table = c.req.param("table");
  const db = c.env.DB;
  // The name is checked against the real table list before it goes into the SQL.
  if (!(await exportTables(db)).includes(table)) return c.json({ error: "Unknown table." }, 404);
  const offset = Math.max(0, Number(c.req.query("offset")) || 0);
  const { results } = await db.prepare(`SELECT * FROM "${table}" ORDER BY rowid LIMIT ?1 OFFSET ?2`).bind(EXPORT_PAGE + 1, offset).all<Record<string, unknown>>();
  const rows = results.slice(0, EXPORT_PAGE).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !SECRET_COLUMN.test(k))));
  if (offset === 0) {
    await db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'export', 0, 'export', ?2)").bind(c.get("user").id, `Exported ${table}`).run();
  }
  return c.json({ rows, nextOffset: results.length > EXPORT_PAGE ? offset + EXPORT_PAGE : null });
});
