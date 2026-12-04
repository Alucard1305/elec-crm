import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { DOC_TYPES } from "../../shared/numbering";
import { configureSequence } from "../lib/numbering";
import { usersAdmin } from "./users-admin";
import { importApi } from "./import";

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
