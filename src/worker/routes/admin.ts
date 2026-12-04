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
