import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { passwordProblem, verifyPassword, hashPassword } from "../lib/password";
import { createSession, destroySession, destroyAllSessions } from "../lib/sessions";

/** Email + password login (same style as the Elec Qatar Workforce Tracker). */
export const authPublic = new Hono<AppEnv>();

const MAX_FAILS = 5;
const LOCK_MINUTES = 15;
const WRONG = "The employee code, email or password is wrong.";

/** "login" is an email or an employee code (like the Workforce Tracker). "email" is accepted for older clients. */
const loginBody = z
  .object({ login: z.string().optional(), email: z.string().optional(), password: z.string().min(1).max(200) })
  .transform((b) => ({ login: (b.login ?? b.email ?? "").trim().toLowerCase(), password: b.password }))
  .refine((b) => b.login.length >= 1 && b.login.length <= 200);

authPublic.post("/login", async (c) => {
  const parsed = loginBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Enter your employee code or email, and your password." }, 400);
  const { login, password } = parsed.data;
  const db = c.env.DB;
  const user = await db
    .prepare("SELECT id, password_hash, status, failed_logins, locked_until FROM users WHERE email = ?1 OR lower(employee_code) = ?1 LIMIT 1")
    .bind(login)
    .first<{ id: number; password_hash: string | null; status: string; failed_logins: number; locked_until: number | null }>();
  const now = Date.now();

  if (user?.locked_until && user.locked_until > now) {
    const minutes = Math.ceil((user.locked_until - now) / 60_000);
    return c.json({ error: `Too many wrong attempts. Try again in ${minutes} minute${minutes === 1 ? "" : "s"}.` }, 429);
  }
  // Always run one hash, even for unknown emails, so timing does not reveal which emails exist.
  const ok = await verifyPassword(password, user?.password_hash ?? "pbkdf2$50000$AAAAAAAAAAAAAAAAAAAAAA==$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=");
  if (!user || !ok) {
    if (user) {
      const fails = user.failed_logins + 1;
      await db
        .prepare("UPDATE users SET failed_logins = ?1, locked_until = ?2 WHERE id = ?3")
        .bind(fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? now + LOCK_MINUTES * 60_000 : null, user.id)
        .run();
    }
    return c.json({ error: WRONG }, 401);
  }
  if (user.status !== "active") return c.json({ error: "Your account is disabled. Please contact the office." }, 403);

  await db.batch([
    db.prepare("UPDATE users SET failed_logins = 0, locked_until = NULL, last_login_at = ?1 WHERE id = ?2").bind(now, user.id),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?1, 'login', 'Logged in')").bind(user.id),
  ]);
  await createSession(c, db, user.id);
  return c.json({ ok: true });
});

authPublic.post("/logout", async (c) => {
  await destroySession(c, c.env.DB);
  return c.json({ ok: true });
});

/** Signed-in routes for the user's own password. */
export const account = new Hono<AppEnv>();

const changeBody = z.object({ currentPassword: z.string().max(200).optional(), newPassword: z.string().max(200) });

account.post("/password", async (c) => {
  const parsed = changeBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "Enter the new password." }, 400);
  const me = c.get("user");
  const db = c.env.DB;
  const row = await db.prepare("SELECT password_hash, must_change_password FROM users WHERE id = ?1").bind(me.id).first<{ password_hash: string | null; must_change_password: number }>();
  // The current password is needed, except the first time a password is set or after a temporary one.
  if (row?.password_hash && !row.must_change_password) {
    if (!(await verifyPassword(parsed.data.currentPassword ?? "", row.password_hash))) {
      return c.json({ error: "The current password is wrong." }, 400);
    }
  }
  const problem = passwordProblem(parsed.data.newPassword);
  if (problem) return c.json({ error: problem }, 400);
  await destroyAllSessions(db, me.id);
  await db.batch([
    db.prepare("UPDATE users SET password_hash = ?1, password_changed_at = ?2, must_change_password = 0, updated_at = ?2, updated_by = ?3 WHERE id = ?3")
      .bind(await hashPassword(parsed.data.newPassword), Date.now(), me.id),
    db.prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?1, 'update', 'Changed own password')").bind(me.id),
  ]);
  await createSession(c, db, me.id);
  return c.json({ ok: true });
});
