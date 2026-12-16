import { Hono } from "hono";
import type { AppEnv } from "../env";
import { auditStatement, canEditModule, canViewModule } from "../lib/entity";
import { SUPER_ADMIN_ONLY } from "../../shared/modules";

/**
 * Uploaded files (scans, signed copies, cheque photos, …) on any record (SPEC §6 attachments).
 * Files live in R2; the `attachments` table lists them. Files are never deleted: "Remove" hides them.
 */
export const attachmentsApi = new Hono<AppEnv>();

export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ENTITY_TYPES = ["client", "project", "supplier", "product", "estimate", "client_po", "invoice", "delivery_note", "payment", "rfq", "supplier_po", "expense", "amc", "employee", "salary_run", "letter", "deal", "uc_unit", "uc_lease", "employee_photo", "product_photo"] as const;
/** Record type → [permission module, table holding division_id or null for shared records]. */
const ACCESS: Record<(typeof ENTITY_TYPES)[number], [string, string | null]> = {
  client: ["clients", null],
  supplier: ["suppliers", null],
  product: ["products", null],
  project: ["projects", "projects"],
  estimate: ["estimates", "estimates"],
  client_po: ["client_pos", "client_purchase_orders"],
  invoice: ["invoices", "invoices"],
  delivery_note: ["delivery_notes", "delivery_notes"],
  payment: ["payments", "payments_received"],
  rfq: ["rfqs", "rfqs"],
  supplier_po: ["supplier_pos", "supplier_purchase_orders"],
  expense: ["expenses", "expenses"],
  amc: ["amc", "amc_contracts"],
  employee: ["employees", "employees"],
  employee_photo: ["employees", "employees"], // Dad #1287
  product_photo: ["products", null], // Dad #1291: Photo 1 and Photo 2
  salary_run: ["employees", "salary_runs"],
  letter: ["letters", "letters"],
  deal: ["deals", null],
  // Urban Capital rentals photos (#498): unit = maintenance, contract = check-in / check-out. Division = Urban Capital.
  uc_unit: ["rentals", "uc_units"],
  uc_lease: ["rentals", "uc_leases"],
};

/** True when the user may see (or, with edit, change) files on this record. */
async function allowed(db: D1Database, user: AppEnv["Variables"]["user"], type: string, id: number, edit: boolean): Promise<boolean> {
  const [module, table] = ACCESS[type as keyof typeof ACCESS] ?? [];
  if (!module) return false;
  if (SUPER_ADMIN_ONLY.has(module)) return user.isSuperAdmin;
  let divisionId: number | null = null;
  if (table) {
    // Rentals rows carry no division_id: it is the Urban Capital division of the unit's project.
    const sql =
      module === "rentals"
        ? `SELECT p.division_id FROM uc_units u JOIN projects p ON p.id = u.project_id WHERE u.id = ${type === "uc_lease" ? "(SELECT unit_id FROM uc_leases WHERE id = ?1)" : "?1"}`
        : `SELECT division_id FROM ${table} WHERE id = ?1`;
    const row = await db.prepare(sql).bind(id).first<{ division_id: number }>();
    if (!row) return false;
    divisionId = row.division_id;
  }
  return edit ? canEditModule(user, module, divisionId) : canViewModule(user, module, divisionId);
}

const ALLOWED = /^(application\/pdf|image\/(png|jpeg|gif|webp|heic|heif)|application\/(msword|vnd\.openxmlformats-officedocument\.[a-z.]+|vnd\.ms-excel)|text\/(plain|csv))$/;

const entityOf = (c: { req: { query: (k: string) => string | undefined } }) => {
  const type = c.req.query("entityType") ?? "";
  const id = Number(c.req.query("entityId"));
  return (ENTITY_TYPES as readonly string[]).includes(type) && Number.isInteger(id) && id > 0 ? { type, id } : null;
};

attachmentsApi.get("/attachments", async (c) => {
  const e = entityOf(c);
  if (!e) return c.json({ error: "Unknown record." }, 400);
  if (!(await allowed(c.env.DB, c.get("user"), e.type, e.id, false))) return c.json({ error: "Record not found." }, 404);
  const { results } = await c.env.DB.prepare(
    `SELECT a.id, a.file_name AS fileName, a.content_type AS contentType, a.size_bytes AS sizeBytes, a.description, a.created_at AS createdAt, u.name AS userName
     FROM attachments a LEFT JOIN users u ON u.id = a.created_by
     WHERE a.entity_type = ?1 AND a.entity_id = ?2 AND a.status = 'active' ORDER BY a.id DESC`,
  )
    .bind(e.type, e.id)
    .all();
  return c.json({ rows: results, storage: !!c.env.FILES });
});

attachmentsApi.post("/attachments", async (c) => {
  const e = entityOf(c);
  if (!e) return c.json({ error: "Unknown record." }, 400);
  if (!(await allowed(c.env.DB, c.get("user"), e.type, e.id, true))) return c.json({ error: "You cannot add files to this record." }, 403);
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "File storage (R2) is not switched on yet." }, 503);
  const type = (c.req.header("Content-Type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (!ALLOWED.test(type)) return c.json({ error: "Upload a PDF, a photo, or a Word, Excel or text file." }, 415);
  const size = Number(c.req.header("Content-Length") ?? 0);
  if (size > MAX_UPLOAD_BYTES) return c.json({ error: "The file is bigger than 10 MB." }, 413);
  const rawName = decodeURIComponent(c.req.header("X-File-Name") ?? "file");
  // eslint-disable-next-line no-control-regex
  const fileName = rawName.replace(/[\\/\u0000-\u001f]/g, "_").slice(0, 180) || "file";
  const body = await c.req.arrayBuffer();
  if (!body.byteLength) return c.json({ error: "The file is empty." }, 400);
  if (body.byteLength > MAX_UPLOAD_BYTES) return c.json({ error: "The file is bigger than 10 MB." }, 413);
  const key = `${e.type}/${e.id}/${crypto.randomUUID()}-${fileName.replace(/[^A-Za-z0-9._-]+/g, "_")}`;
  await bucket.put(key, body, { httpMetadata: { contentType: type } });
  const user = c.get("user");
  const db = c.env.DB;
  const [row] = await db.batch([
    db
      .prepare("INSERT INTO attachments (entity_type, entity_id, r2_key, file_name, content_type, size_bytes, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) RETURNING id")
      .bind(e.type, e.id, key, fileName, type, body.byteLength, user.id),
    auditStatement(db, { userId: user.id, entityType: e.type, entityId: e.id, action: "attach", summary: `Added file ${fileName}` }),
  ]);
  return c.json({ id: (row?.results?.[0] as { id: number } | undefined)?.id }, 201);
});

attachmentsApi.get("/attachments/:id{[0-9]+}/file", async (c) => {
  const bucket = c.env.FILES;
  if (!bucket) return c.json({ error: "File storage (R2) is not switched on yet." }, 503);
  const a = await c.env.DB.prepare("SELECT r2_key, file_name, content_type, entity_type, entity_id FROM attachments WHERE id = ?1 AND status = 'active'").bind(Number(c.req.param("id"))).first<{ r2_key: string; file_name: string; content_type: string | null; entity_type: string; entity_id: number }>();
  if (!a || !(await allowed(c.env.DB, c.get("user"), a.entity_type, a.entity_id, false))) return c.json({ error: "File not found." }, 404);
  const obj = await bucket.get(a.r2_key);
  if (!obj) return c.json({ error: "File not found in storage." }, 404);
  const download = c.req.query("download") === "1";
  return new Response(obj.body, {
    headers: {
      "Content-Type": a.content_type ?? "application/octet-stream",
      "Content-Disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(a.file_name)}`,
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

/** Hides the file from the record. The file stays in storage (nothing is ever hard-deleted). */
attachmentsApi.post("/attachments/:id{[0-9]+}/remove", async (c) => {
  const db = c.env.DB;
  const id = Number(c.req.param("id"));
  const a = await db.prepare("SELECT entity_type, entity_id, file_name FROM attachments WHERE id = ?1 AND status = 'active'").bind(id).first<{ entity_type: string; entity_id: number; file_name: string }>();
  if (!a) return c.json({ error: "File not found." }, 404);
  const user = c.get("user");
  if (!(await allowed(db, user, a.entity_type, a.entity_id, true))) return c.json({ error: "You cannot remove files from this record." }, 403);
  await db.batch([
    db.prepare("UPDATE attachments SET status = 'removed', updated_at = ?2, updated_by = ?3 WHERE id = ?1").bind(id, Date.now(), user.id),
    auditStatement(db, { userId: user.id, entityType: a.entity_type, entityId: a.entity_id, action: "detach", summary: `Removed file ${a.file_name}` }),
  ]);
  return c.json({ ok: true });
});
