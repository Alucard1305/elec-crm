import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";

/** Dad #1372, #1465: the cost sheet of an estimate. Super Admin only; it never changes the estimate's prices. */
export const estimateCosts = new Hono<AppEnv>();

const line = z.object({
  ref: z.string().trim().max(20),
  productId: z.number().int().positive().nullable(),
  description: z.string().trim().max(500),
  unit: z.string().trim().max(20),
  /** Quantity in thousandths, unit cost in QAR minor units (fils), as everywhere else in the app. */
  qtyMilli: z.number().int().min(0).max(1e12),
  unitCost: z.number().int().min(0).max(1e13),
});
const sheet = z.object({ lines: z.array(line).max(500) });

estimateCosts.use("/estimates/:id{[0-9]+}/cost-sheet", async (c, next) => {
  if (!c.get("user").isSuperAdmin) return c.json({ error: "Only a Super Admin can open the cost sheet." }, 403);
  await next();
});

estimateCosts.get("/estimates/:id{[0-9]+}/cost-sheet", async (c) => {
  const row = await c.env.DB.prepare("SELECT lines FROM estimate_cost_sheets WHERE estimate_id = ?1").bind(Number(c.req.param("id"))).first<{ lines: string }>();
  return c.json({ lines: row ? JSON.parse(row.lines) : [] });
});

estimateCosts.put("/estimates/:id{[0-9]+}/cost-sheet", async (c) => {
  const parsed = sheet.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Please check the values." }, 400);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  if (!(await db.prepare("SELECT 1 AS x FROM estimates WHERE id = ?1").bind(id).first())) return c.json({ error: "Estimate not found" }, 404);
  await db
    .prepare(
      `INSERT INTO estimate_cost_sheets (estimate_id, lines, updated_by) VALUES (?1, ?2, ?3)
       ON CONFLICT (estimate_id) DO UPDATE SET lines = excluded.lines, updated_by = excluded.updated_by, updated_at = unixepoch() * 1000`,
    )
    .bind(id, JSON.stringify(parsed.data.lines), c.get("user").id)
    .run();
  return c.json({ ok: true });
});
