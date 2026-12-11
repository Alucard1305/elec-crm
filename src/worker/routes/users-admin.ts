import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { hashPassword, passwordProblem } from "../lib/password";
import { destroyAllSessions } from "../lib/sessions";
import type { UserAdminRow } from "../../shared/types";
import { MODULES, SUPER_ADMIN_ONLY } from "../../shared/modules";

/** Admin › Users: the office creates accounts and sets passwords (like the Workforce Tracker). */
export const usersAdmin = new Hono<AppEnv>();

usersAdmin.get("/", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, email, employee_code AS employeeCode, name, job_title AS jobTitle, is_super_admin AS isSuperAdmin, is_admin AS isAdmin, status,
            password_hash IS NOT NULL AS hasPassword, must_change_password AS mustChangePassword, last_login_at AS lastLoginAt
     FROM users ORDER BY status, name LIMIT 500`,
  ).all<Omit<UserAdminRow, "isSuperAdmin" | "isAdmin" | "hasPassword" | "mustChangePassword"> & { isSuperAdmin: number; isAdmin: number; hasPassword: number; mustChangePassword: number }>();
  return c.json(results.map((u) => ({ ...u, isSuperAdmin: !!u.isSuperAdmin, isAdmin: !!u.isAdmin, hasPassword: !!u.hasPassword, mustChangePassword: !!u.mustChangePassword })));
});

const createBody = z.object({
  name: z.string().trim().min(1, "Enter the name").max(120),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  jobTitle: z.string().trim().max(120).optional(),
  employeeCode: z.string().trim().max(40).regex(/^[A-Za-z0-9._-]*$/, "The employee code can only have letters, numbers, dots and dashes").optional(),
  password: z.string().max(200),
  isSuperAdmin: z.boolean().default(false),
});

usersAdmin.post("/", async (c) => {
  const parsed = createBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: parsed.error.issues[0]?.message ?? "Please check the values." }, 400);
  const b = parsed.data;
  const problem = passwordProblem(b.password);
  if (problem) return c.json({ error: problem }, 400);
  const db = c.env.DB;
  const exists = await db.prepare("SELECT 1 AS x FROM users WHERE email = ?1").bind(b.email).first();
  if (exists) return c.json({ error: "A user with this email already exists." }, 409);
  const code = b.employeeCode ? b.employeeCode : null;
  if (code && (await db.prepare("SELECT 1 AS x FROM users WHERE lower(employee_code) = lower(?1)").bind(code).first())) {
    return c.json({ error: "Another user already has this employee code." }, 409);
  }
  const me = c.get("user").id;
  const row = await db
    .prepare(
      `INSERT INTO users (email, name, job_title, is_super_admin, password_hash, password_changed_at, must_change_password, created_by, updated_by, employee_code)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, ?7, ?8) RETURNING id`,
    )
    .bind(b.email, b.name, b.jobTitle ?? null, b.isSuperAdmin ? 1 : 0, await hashPassword(b.password), Date.now(), me, code)
    .first<{ id: number }>();
  await db
    .prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?2, 'create', ?3)")
    .bind(me, row!.id, `Created user ${b.email}${b.isSuperAdmin ? " (Super Admin)" : ""}`)
    .run();
  return c.json({ id: row!.id }, 201);
});

const updateBody = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  jobTitle: z.string().trim().max(120).nullable().optional(),
  isSuperAdmin: z.boolean().optional(),
  isAdmin: z.boolean().optional(),
  status: z.enum(["active", "disabled"]).optional(),
  employeeCode: z.string().trim().max(40).regex(/^[A-Za-z0-9._-]*$/).nullable().optional(),
});

usersAdmin.put("/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const parsed = updateBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Please check the values." }, 400);
  const b = parsed.data;
  const me = c.get("user").id;
  if (id === me && (b.status === "disabled" || b.isSuperAdmin === false)) {
    return c.json({ error: "You cannot disable yourself or remove your own Super Admin role." }, 400);
  }
  const db = c.env.DB;
  if (b.employeeCode !== undefined) {
    const code = b.employeeCode || null;
    if (code && (await db.prepare("SELECT 1 AS x FROM users WHERE lower(employee_code) = lower(?1) AND id <> ?2").bind(code, id).first())) {
      return c.json({ error: "Another user already has this employee code." }, 409);
    }
    await db.prepare("UPDATE users SET employee_code = ?1 WHERE id = ?2").bind(code, id).run();
  }
  await db
    .prepare(
      `UPDATE users SET name = COALESCE(?1, name), job_title = CASE WHEN ?2 = 1 THEN ?3 ELSE job_title END,
         is_super_admin = COALESCE(?4, is_super_admin), status = COALESCE(?5, status), updated_at = ?6, updated_by = ?7,
         is_admin = COALESCE(?9, is_admin) WHERE id = ?8`,
    )
    .bind(b.name ?? null, b.jobTitle !== undefined ? 1 : 0, b.jobTitle ?? null, b.isSuperAdmin === undefined ? null : b.isSuperAdmin ? 1 : 0, b.status ?? null, Date.now(), me, id, b.isAdmin === undefined ? null : b.isAdmin ? 1 : 0)
    .run();
  if (b.status === "disabled") await destroyAllSessions(db, id);
  await db
    .prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, changes) VALUES (?1, 'user', ?2, 'update', ?3)")
    .bind(me, id, JSON.stringify(b))
    .run();
  return c.json({ ok: true });
});

const passwordBody = z.object({ password: z.string().max(200) });

/** Sets a temporary password; the person must choose their own at the next login. */
usersAdmin.post("/:id{[0-9]+}/password", async (c) => {
  const id = Number(c.req.param("id"));
  const parsed = passwordBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Enter a password." }, 400);
  const problem = passwordProblem(parsed.data.password);
  if (problem) return c.json({ error: problem }, 400);
  const db = c.env.DB;
  const me = c.get("user").id;
  await destroyAllSessions(db, id);
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?1, password_changed_at = ?2, must_change_password = 1, failed_logins = 0, locked_until = NULL, updated_at = ?2, updated_by = ?3 WHERE id = ?4")
      .bind(await hashPassword(parsed.data.password), Date.now(), me, id),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?2, 'update', 'Temporary password set by admin')").bind(me, id),
  ]);
  return c.json({ ok: true });
});

/** Permissions matrix for one user: module × division → none / view / edit. A missing row means edit. */
usersAdmin.get("/:id{[0-9]+}/permissions", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT module, division_id AS divisionId, level FROM user_permissions WHERE user_id = ?1").bind(Number(c.req.param("id"))).all();
  return c.json({ rows: results });
});

const permBody = z.object({
  rows: z
    .array(z.object({ module: z.enum(MODULES.filter((m) => !SUPER_ADMIN_ONLY.has(m.key)).map((m) => m.key) as [string, ...string[]]), divisionId: z.number().int().positive(), level: z.enum(["none", "view", "edit"]) }))
    .max(1000),
});

/** Replaces the user's whole matrix in one statement (D1 allows ~100 bound values, so rows travel as JSON). */
usersAdmin.put("/:id{[0-9]+}/permissions", async (c) => {
  const id = Number(c.req.param("id"));
  const b = permBody.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: "Please check the permissions." }, 400);
  const db = c.env.DB;
  const me = c.get("user").id;
  const restricted = b.data.rows.filter((r) => r.level !== "edit").length;
  await db.batch([
    db.prepare("DELETE FROM user_permissions WHERE user_id = ?1").bind(id),
    db
      .prepare(
        `INSERT INTO user_permissions (user_id, division_id, module, level, created_by, updated_by)
         SELECT ?1, json_extract(value, '$.divisionId'), json_extract(value, '$.module'), json_extract(value, '$.level'), ?2, ?2
         FROM json_each(?3) WHERE json_extract(value, '$.divisionId') IN (SELECT id FROM divisions)`,
      )
      .bind(id, me, JSON.stringify(b.data.rows)),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?2, 'update', ?3)").bind(me, id, `Permissions saved (${restricted} restricted)`),
  ]);
  return c.json({ ok: true });
});
