import { Hono, type Context } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { PRODUCT_FIELDS } from "../../shared/entities";
import { todayInQatar } from "../../shared/format";
import { auditStatement, canEditModule, columnsFor, firstIssue, insertStatement, productVisible, schemaFor, updateWithAudit } from "../lib/entity";
import type { CurrentUser } from "../../shared/types";

/** Products (shared by all divisions): prices, stock, brands, fast search for line items. */
export const products = new Hono<AppEnv>();

const productSchema = schemaFor(PRODUCT_FIELDS);
type Row = Record<string, string | number | boolean | null>;
const NO_EDIT = "You can view products but not change them.";

/** Cost converted to QAR minor units with the latest exchange rate (null when no rate is set). */
export const COST_QAR_SQL = `CASE WHEN p.cost_currency = 'QAR' THEN p.cost_price
  WHEN p.rate_qar_milli > 0 THEN CAST(ROUND(p.cost_price * p.rate_qar_milli / 1000.0) AS INTEGER) -- the product's own Rate QAR (Dad #1593)
  ELSE (SELECT p.cost_price * fx.rate_micros / 1000000 FROM exchange_rates fx WHERE fx.currency = p.cost_currency ORDER BY fx.effective_date DESC LIMIT 1) END`;

const SELECT_ROW = `p.id, p.code, p.description, p.brand, p.category, p.unit, p.cost_price AS costPrice, p.cost_currency AS costCurrency,
  (${COST_QAR_SQL}) AS costQar, p.selling_price AS sellingPrice, p.stock_qty_milli AS stockQty, p.reorder_level_milli AS reorderLevel,
  p.is_active AS isActive, p.super_admin_only AS superAdminOnly, p.notes, p.supplier_product_code AS supplierProductCode, p.updated_at AS updatedAt, s.name AS supplierName, p.default_supplier_id AS supplierId,
  p.added_by AS addedBy, p.rate_qar_milli AS rateQar`;

const SORTABLE: Record<string, string> = {
  code: "p.code",
  description: "p.description",
  // The Supplier column shows the supplier, or the brand when there is none: sort by that (Dad #1376).
  brand: "COALESCE(s.name, p.brand) COLLATE NOCASE",
  category: "p.category",
  sellingPrice: "p.selling_price",
  costPrice: "p.cost_price",
  rateQar: "p.rate_qar_milli",
  costQar: "costQar",
  supplier: "s.name",
  margin: "CASE WHEN p.selling_price > 0 THEN (p.selling_price - costQar) * 1.0 / p.selling_price END",
  stockQty: "p.stock_qty_milli",
  updatedAt: "p.updated_at",
};

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  brand: z.string().trim().max(80).optional(),
  inStock: z.literal("1").optional(),
  lowStock: z.literal("1").optional(),
  inactive: z.literal("1").optional(),
  noPrice: z.literal("1").optional(),
  supplierId: z.coerce.number().int().optional(),
  currency: z.enum(["EUR", "USD", "AED"]).optional(),
});

function searchWhere(w: Where, q: string) {
  // Every word must match the code, description, brand or supplier (Dad #1370): "riello 40" finds "RIELLO GULLIVER RS 40".
  const words = q.split(/\s+/).filter(Boolean).slice(0, 5);
  for (const word of words) {
    w.add((n) => {
      const pat = n(likePattern(word, "contains"));
      return `(p.code LIKE ${pat} ESCAPE '\\' OR p.supplier_product_code LIKE ${pat} ESCAPE '\\' OR p.description LIKE ${pat} ESCAPE '\\' OR p.brand LIKE ${pat} ESCAPE '\\' OR s.name LIKE ${pat} ESCAPE '\\')`;
    });
  }
}

products.get("/", async (c) => {
  const parsed = listQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "Invalid query" }, 400);
  const p = parsed.data;
  const w = new Where();
  w.raw(p.inactive ? "p.is_active = 0" : "p.is_active = 1");
  w.raw(productVisible(c.get("user"), "p"));
  if (p.q) searchWhere(w, p.q);
  if (p.brand) w.add((n) => `p.brand = ${n(p.brand)}`);
  if (p.inStock) w.raw("p.stock_qty_milli > 0");
  if (p.lowStock) w.raw("p.reorder_level_milli > 0 AND p.stock_qty_milli <= p.reorder_level_milli");
  if (p.noPrice) w.raw("p.selling_price = 0");
  if (p.supplierId) w.add((n) => `p.default_supplier_id = ${n(p.supplierId)}`);
  if (p.currency) w.add((n) => `p.cost_currency = ${n(p.currency)}`); // Dad #1597, #1659: purchase prices in EUR / USD / AED
  const order = (p.sort && SORTABLE[p.sort]) || "p.code";
  return c.json(
    await pagedList(c.env.DB, {
      select: SELECT_ROW,
      from: `FROM products p LEFT JOIN suppliers s ON s.id = p.default_supplier_id ${w.sql}`,
      params: w.params,
      orderBy: `${order} ${p.dir === "desc" ? "DESC" : "ASC"}, p.id`,
      page: p.page,
      pageSize: p.pageSize,
    }),
  );
});

/**
 * Fast search-as-you-type for line-item grids (estimates, POs, …): exact code first, then code prefix,
 * then description matches. Returns at most 20 active products.
 */
products.get("/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 80);
  if (!q) return c.json({ results: [] });
  const w = new Where().raw("p.is_active = 1").raw(productVisible(c.get("user"), "p"));
  searchWhere(w, q);
  const exact = w.params.length + 1;
  const prefix = w.params.length + 2;
  const { results } = await c.env.DB.prepare(
    `SELECT ${SELECT_ROW} FROM products p LEFT JOIN suppliers s ON s.id = p.default_supplier_id ${w.sql}
     ORDER BY CASE WHEN p.code = ?${exact} COLLATE NOCASE THEN 0 WHEN p.code LIKE ?${prefix} ESCAPE '\\' THEN 1 ELSE 2 END, p.code LIMIT 20`,
  )
    .bind(...w.params, q, likePattern(q, "prefix"))
    .all();
  return c.json({ results });
});

/** Brands and categories in use (filters and form suggestions). */
products.get("/facets", async (c) => {
  const db = c.env.DB;
  const [b, cat] = await db.batch([
    db.prepare("SELECT brand AS v, COUNT(*) AS n FROM products WHERE brand IS NOT NULL AND brand <> '' AND is_active = 1 GROUP BY brand ORDER BY n DESC LIMIT 100"),
    db.prepare("SELECT category AS v, COUNT(*) AS n FROM products WHERE category IS NOT NULL AND category <> '' AND is_active = 1 GROUP BY category ORDER BY n DESC LIMIT 100"),
  ]);
  return c.json({ brands: b?.results ?? [], categories: cat?.results ?? [] });
});

const isAdmin = (u: CurrentUser) => u.isSuperAdmin || u.isAdmin;

/** Users who can own a product (Dad #1586), for the User added menu; Admins only, like the field. */
products.get("/users", async (c) => {
  if (!isAdmin(c.get("user"))) return c.json({ error: "Only an Admin can see this." }, 403);
  const { results } = await c.env.DB.prepare("SELECT id, name FROM users WHERE status = 'active' ORDER BY name LIMIT 500").all<{ id: number; name: string }>();
  return c.json(results.map((u) => ({ value: u.id, label: u.name })));
});

/** Dad #879, #1571: a product the user may not see (Super Admin only, or another user's) answers 404. */
async function hidden(c: Context<AppEnv>) {
  const row = await c.env.DB.prepare(`SELECT (${productVisible(c.get("user"), "p")}) AS ok FROM products p WHERE p.id = ?1`).bind(Number(c.req.param("id"))).first<{ ok: number }>();
  return !!row && !row.ok;
}
products.use("/:id{[0-9]+}/*", async (c, next) => {
  if (await hidden(c)) return c.json({ error: "Product not found" }, 404);
  await next();
});
products.use("/:id{[0-9]+}", async (c, next) => {
  if (await hidden(c)) return c.json({ error: "Product not found" }, 404);
  await next();
});
/** Dad #1678: Admins type the day's Rate QAR straight into the Products list. Value in thousandths, null clears it. */
products.put("/:id{[0-9]+}/rate-qar", async (c) => {
  const user = c.get("user");
  if (!isAdmin(user)) return c.json({ error: "Only an Admin can change the Rate QAR." }, 403);
  const body = z.object({ value: z.number().int().positive().max(1_000_000_000).nullable() }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "Rate QAR must be a number above 0" }, 400);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM products WHERE id = ?1").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Product not found" }, 404);
  const rateField = PRODUCT_FIELDS.filter((f) => f.key === "rateQar");
  const changed = await updateWithAudit(db, { table: "products", entityType: "product", id, fields: rateField, old, data: { rateQar: body.data.value }, userId: user.id });
  return c.json({ ok: true, changed });
});
products.put("/:id{[0-9]+}/private", async (c) => {
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can change this." }, 403);
  const body = (await c.req.json().catch(() => null)) as { value?: unknown } | null;
  if (typeof body?.value !== "boolean") return c.json({ error: "value must be true or false" }, 400);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT code, description FROM products WHERE id = ?1").bind(id).first<{ code: string; description: string }>();
  if (!old) return c.json({ error: "Product not found" }, 404);
  await db.batch([
    db.prepare("UPDATE products SET super_admin_only = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(body.value ? 1 : 0, Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, entityType: "product", entityId: id, action: "update", summary: `${body.value ? "Made" : "Unmade"} Super Admin only: ${old.code} · ${old.description}` }),
  ]);
  return c.json({ ok: true });
});

/** Dad #1589: the description edited straight in the products list. */
products.put("/:id{[0-9]+}/description", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "products")) return c.json({ error: NO_EDIT }, 403);
  const body = (await c.req.json().catch(() => null)) as { value?: unknown } | null;
  const value = typeof body?.value === "string" ? body.value.trim() : "";
  if (!value) return c.json({ error: "Enter the description" }, 400);
  if (value.length > 500) return c.json({ error: "Description is too long" }, 400);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT code, description FROM products WHERE id = ?1").bind(id).first<{ code: string; description: string }>();
  if (!old) return c.json({ error: "Product not found" }, 404);
  if (old.description === value) return c.json({ ok: true, changed: false });
  await db.batch([
    db.prepare("UPDATE products SET description = ?1, updated_at = ?2, updated_by = ?3 WHERE id = ?4").bind(value, Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, entityType: "product", entityId: id, action: "update", summary: `Description of ${old.code}: ${old.description} → ${value}` }),
  ]);
  return c.json({ ok: true, changed: true });
});

products.get("/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [p, moves, activity] = await db.batch([
    db.prepare(`SELECT ${SELECT_ROW}, s.code AS supplierCode FROM products p LEFT JOIN suppliers s ON s.id = p.default_supplier_id WHERE p.id = ?1`).bind(id),
    db.prepare(
      `SELECT m.id, m.qty_milli AS qty, m.reason, m.movement_date AS date, m.notes, d.name AS divisionName
       FROM stock_movements m LEFT JOIN divisions d ON d.id = m.division_id WHERE m.product_id = ?1 ORDER BY m.movement_date DESC, m.id DESC LIMIT 30`,
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity_type = 'product' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30`,
    ).bind(id),
  ]);
  const row = p?.results?.[0];
  if (!row) return c.json({ error: "Product not found" }, 404);
  return c.json({ product: row, movements: moves?.results ?? [], activity: activity?.results ?? [] });
});

products.post("/", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "products")) return c.json({ error: NO_EDIT }, 403);
  const parsed = productSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  // Dad #1571, #1647: what a plain user adds is theirs; an Admin chooses (empty = only Admins see it).
  if (!isAdmin(user)) Object.assign(data, { addedBy: user.id, isActive: true }); // Dad #1645: only Admins set Active
  const db = c.env.DB;
  const dupe = await db.prepare("SELECT description FROM products WHERE code = ?1 COLLATE NOCASE").bind(data.code).first<{ description: string }>();
  if (dupe) return c.json({ error: `Product code ${data.code} already exists (${dupe.description}).` }, 409);
  const { cols, values } = columnsFor(PRODUCT_FIELDS, data);
  const row = await insertStatement(db, "products", cols, values, user.id).first<{ id: number }>();
  const stmts = [auditStatement(db, { userId: user.id, entityType: "product", entityId: row!.id, action: "create", summary: `Created product ${data.code}` })];
  if (Number(data.stockQty) > 0) {
    stmts.push(
      db.prepare("INSERT INTO stock_movements (product_id, qty_milli, reason, movement_date, notes, created_by, updated_by) VALUES (?1, ?2, 'opening', ?3, 'Opening stock', ?4, ?4)")
        .bind(row!.id, data.stockQty, todayInQatar(), user.id),
    );
  }
  await db.batch(stmts);
  return c.json({ id: row!.id }, 201);
});

products.put("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "products")) return c.json({ error: NO_EDIT }, 403);
  const id = Number(c.req.param("id"));
  const parsed = productSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM products WHERE id = ?1").bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Product not found" }, 404);
  // Only Admins move a product to another user or change Active (Dad #1645).
  if (!isAdmin(user)) Object.assign(data, { addedBy: (old.added_by as number | null) ?? null, isActive: Boolean(old.is_active) });
  if (String(data.code).toLowerCase() !== String(old.code).toLowerCase() && (await db.prepare("SELECT 1 AS x FROM products WHERE code = ?1 COLLATE NOCASE AND id <> ?2").bind(data.code, id).first())) {
    return c.json({ error: `Product code ${data.code} already exists.` }, 409);
  }
  const delta = Number(data.stockQty ?? 0) - Number(old.stock_qty_milli ?? 0);
  const extra = delta
    ? [
        db.prepare("INSERT INTO stock_movements (product_id, qty_milli, reason, movement_date, notes, created_by, updated_by) VALUES (?1, ?2, 'adjustment', ?3, 'Stock corrected by hand', ?4, ?4)")
          .bind(id, delta, todayInQatar(), user.id),
      ]
    : [];
  const changed = await updateWithAudit(db, { table: "products", entityType: "product", id, fields: PRODUCT_FIELDS, old, data, userId: user.id, extra });
  return c.json({ ok: true, changed });
});
