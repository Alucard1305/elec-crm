import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { SUPPLIER_CONTACT_FIELDS, SUPPLIER_FIELDS } from "../../shared/entities";
import type { CurrentUser } from "../../shared/types";
import { auditStatement, canEditModule, columnsFor, firstIssue, insertStatement, privateRecords, productVisible, schemaFor, supplierVisible, updateWithAudit } from "../lib/entity";

/** Suppliers (shared by all divisions) and their contacts. */
export const suppliers = new Hono<AppEnv>();
privateRecords(suppliers, "suppliers", "supplier");

const supplierSchema = schemaFor(SUPPLIER_FIELDS);
const contactSchema = schemaFor(SUPPLIER_CONTACT_FIELDS);
type Row = Record<string, string | number | boolean | null>;
const NO_EDIT = "You can view suppliers but not change them.";

const SORTABLE: Record<string, string> = {
  code: "s.code",
  name: "s.name",
  country: "s.country",
  city: "s.city",
  currency: "s.currency",
  status: "s.status",
  productCount: "productCount",
  phone: "s.phone",
  updatedAt: "s.updated_at",
};

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("asc"),
  status: z.string().optional(),
  abroad: z.literal("1").optional(),
  local: z.literal("1").optional(),
});

suppliers.get("/", async (c) => {
  const parsed = listQuery.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: "Invalid query" }, 400);
  const p = parsed.data;
  const w = new Where().raw("s.status <> 'deleted'").raw(supplierVisible(c.get("user"), "s"));
  if (p.q) w.add((n) => `(s.code LIKE ${n(likePattern(p.q!, "prefix"))} ESCAPE '\\' OR s.name LIKE ${n(likePattern(p.q!, "contains"))} ESCAPE '\\')`);
  if (p.status) w.add((n) => `s.status = ${n(p.status)}`);
  if (p.abroad) w.raw("UPPER(s.country) <> 'QATAR'"); // the country menu (Dad #1309) saves capitals
  if (p.local) w.raw("UPPER(s.country) = 'QATAR'");
  const order = (p.sort && SORTABLE[p.sort]) || "s.name";
  return c.json(
    await pagedList(c.env.DB, {
      select: `s.id, s.code, s.name, s.country, s.city, s.phone, s.email, s.currency, s.status, s.updated_at AS updatedAt,
               (SELECT COUNT(*) FROM products pr WHERE pr.default_supplier_id = s.id) AS productCount`,
      from: `FROM suppliers s ${w.sql}`,
      params: w.params,
      orderBy: `${order} ${p.dir === "desc" ? "DESC" : "ASC"}, s.id`,
      page: p.page,
      pageSize: p.pageSize,
    }),
  );
});

/** Small list for pickers (product form, import matching). */
suppliers.get("/options", async (c) => {
  const { results } = await c.env.DB.prepare(`SELECT id, code, name FROM suppliers s WHERE status = 'active' AND ${supplierVisible(c.get("user"), "s")} ORDER BY name LIMIT 2000`).all<{ id: number; code: string; name: string }>();
  return c.json(results.map((r) => ({ value: r.id, label: `${r.name} (${r.code})`, code: r.code })));
});

/** Contacts of a supplier, for RFQ / PO forms. */
suppliers.get("/:id{[0-9]+}/contact-options", async (c) => {
  const { results } = await c.env.DB.prepare(
    "SELECT id, title, name FROM supplier_contacts WHERE supplier_id = ?1 AND status = 'active' ORDER BY is_primary DESC, name",
  )
    .bind(Number(c.req.param("id")))
    .all<{ id: number; title: string | null; name: string }>();
  return c.json(
    results.map((r) => ({
      value: r.id,
      label: `${r.title ? r.title + " " : ""}${r.name}`,
    })),
  );
});

suppliers.get("/next-code", async (c) => {
  // Dad #1683: one running number from 0001, four digits.
  const r = await c.env.DB.prepare("SELECT MAX(CAST(code AS INTEGER)) AS m FROM suppliers WHERE code GLOB '[0-9]*'").first<{ m: number | null }>();
  return c.json({ code: String((r?.m ?? 0) + 1).padStart(4, "0") });
});

const isAdmin = (u: CurrentUser) => u.isSuperAdmin || u.isAdmin;

suppliers.get("/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const [s, contacts, products, activity] = await db.batch([
    db.prepare(`SELECT * FROM suppliers s WHERE id = ?1 AND status <> 'deleted' AND ${supplierVisible(c.get("user"), "s")}`).bind(id),
    db.prepare("SELECT id, title, name, role, phone, email, is_primary AS isPrimary FROM supplier_contacts WHERE supplier_id = ?1 AND status = 'active' ORDER BY is_primary DESC, name").bind(id),
    db.prepare(
      `SELECT id, code, description, brand, unit, cost_price AS costPrice, cost_currency AS costCurrency, stock_qty_milli AS stockQty
       FROM products WHERE default_supplier_id = ?1 AND ${productVisible(c.get("user"), "products")} ORDER BY code LIMIT 200`,
    ).bind(id),
    db.prepare(
      `SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
       WHERE a.entity_type = 'supplier' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30`,
    ).bind(id),
  ]);
  const row = s?.results?.[0];
  if (!row) return c.json({ error: "Supplier not found" }, 404);
  return c.json({ supplier: row, contacts: contacts?.results ?? [], products: products?.results ?? [], activity: activity?.results ?? [] });
});

suppliers.post("/", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "suppliers")) return c.json({ error: NO_EDIT }, 403);
  const parsed = supplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  // Dad #1657: what a plain user adds is theirs; an Admin chooses (empty = only Admins see it).
  if (!isAdmin(user)) data.addedBy = user.id;
  const db = c.env.DB;
  const dupe = await db.prepare("SELECT name FROM suppliers WHERE code = ?1").bind(data.code).first<{ name: string }>();
  if (dupe) return c.json({ error: `Supplier code ${data.code} is already used by “${dupe.name}”.` }, 409);
  const { cols, values } = columnsFor(SUPPLIER_FIELDS, data);
  const row = await insertStatement(db, "suppliers", cols, values, user.id).first<{ id: number }>();
  await auditStatement(db, { userId: user.id, entityType: "supplier", entityId: row!.id, action: "create", summary: `Created supplier ${data.code} · ${data.name}` }).run();
  return c.json({ id: row!.id }, 201);
});

suppliers.put("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "suppliers")) return c.json({ error: NO_EDIT }, 403);
  const id = Number(c.req.param("id"));
  const parsed = supplierSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const old = await db.prepare(`SELECT * FROM suppliers s WHERE id = ?1 AND status <> 'deleted' AND ${supplierVisible(user, "s")}`).bind(id).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Supplier not found" }, 404);
  if (!isAdmin(user)) data.addedBy = (old.added_by as number | null) ?? null; // only Admins move a supplier to another user
  if (data.code !== old.code && (await db.prepare("SELECT 1 AS x FROM suppliers WHERE code = ?1 AND id <> ?2").bind(data.code, id).first())) {
    return c.json({ error: `Supplier code ${data.code} is already used.` }, 409);
  }
  const changed = await updateWithAudit(db, { table: "suppliers", entityType: "supplier", id, fields: SUPPLIER_FIELDS, old, data, userId: user.id });
  return c.json({ ok: true, changed });
});

suppliers.delete("/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!user.isSuperAdmin) return c.json({ error: "Only a Super Admin can delete suppliers." }, 403);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT code, name FROM suppliers WHERE id = ?1 AND status <> 'deleted'").bind(id).first<{ code: string; name: string }>();
  if (!old) return c.json({ error: "Supplier not found" }, 404);
  await db.batch([
    db.prepare("UPDATE suppliers SET status = 'deleted', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, entityType: "supplier", entityId: id, action: "delete", summary: `Deleted supplier ${old.code} · ${old.name}` }),
  ]);
  return c.json({ ok: true });
});

// ---- Supplier contacts ----

suppliers.post("/:id{[0-9]+}/contacts", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "suppliers")) return c.json({ error: NO_EDIT }, 403);
  const sid = Number(c.req.param("id"));
  const parsed = contactSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  if (!(await db.prepare("SELECT 1 AS x FROM suppliers WHERE id = ?1 AND status <> 'deleted'").bind(sid).first())) return c.json({ error: "Supplier not found" }, 404);
  const { cols, values } = columnsFor(SUPPLIER_CONTACT_FIELDS, data);
  const row = await insertStatement(db, "supplier_contacts", ["supplier_id", ...cols], [sid, ...values], user.id).first<{ id: number }>();
  if (data.isPrimary) await db.prepare("UPDATE supplier_contacts SET is_primary = 0 WHERE supplier_id = ?1 AND id <> ?2").bind(sid, row!.id).run();
  await auditStatement(db, { userId: user.id, entityType: "supplier", entityId: sid, action: "update", summary: `Added contact ${data.name}` }).run();
  return c.json({ id: row!.id }, 201);
});

suppliers.put("/:id{[0-9]+}/contacts/:cid{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "suppliers")) return c.json({ error: NO_EDIT }, 403);
  const sid = Number(c.req.param("id"));
  const cid = Number(c.req.param("cid"));
  const parsed = contactSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: firstIssue(parsed.error) }, 400);
  const data = parsed.data as Row;
  const db = c.env.DB;
  const old = await db.prepare("SELECT * FROM supplier_contacts WHERE id = ?1 AND supplier_id = ?2").bind(cid, sid).first<Record<string, unknown>>();
  if (!old) return c.json({ error: "Contact not found" }, 404);
  await updateWithAudit(db, { table: "supplier_contacts", entityType: "supplier_contact", id: cid, fields: SUPPLIER_CONTACT_FIELDS, old, data, userId: user.id });
  if (data.isPrimary) await db.prepare("UPDATE supplier_contacts SET is_primary = 0 WHERE supplier_id = ?1 AND id <> ?2").bind(sid, cid).run();
  return c.json({ ok: true });
});

suppliers.delete("/:id{[0-9]+}/contacts/:cid{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canEditModule(user, "suppliers")) return c.json({ error: NO_EDIT }, 403);
  const sid = Number(c.req.param("id"));
  const cid = Number(c.req.param("cid"));
  const db = c.env.DB;
  const old = await db.prepare("SELECT name FROM supplier_contacts WHERE id = ?1 AND supplier_id = ?2").bind(cid, sid).first<{ name: string }>();
  if (!old) return c.json({ error: "Contact not found" }, 404);
  await db.batch([
    db.prepare("UPDATE supplier_contacts SET status = 'inactive', is_primary = 0, updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(Date.now(), user.id, cid),
    auditStatement(db, { userId: user.id, entityType: "supplier", entityId: sid, action: "update", summary: `Removed contact ${old.name}` }),
  ]);
  return c.json({ ok: true });
});
