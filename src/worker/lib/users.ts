import type { CurrentUser } from "../../shared/types";
import { AuthError } from "./auth";

interface UserRow {
  id: number;
  email: string;
  name: string | null;
  is_super_admin: number;
  is_admin: number;
  status: string;
  default_division_id: number | null;
  last_login_at: number | null;
  password_hash: string | null;
  must_change_password: number;
}

const LOGIN_TOUCH_MS = 10 * 60 * 1000;

/**
 * Cloudflare Access sign-in (optional extra gate): finds or creates the user for a verified email.
 * The very first person to sign in this way becomes the Group Super Admin (docs/DECISIONS.md).
 */
export async function userIdFromAccessEmail(db: D1Database, email: string): Promise<number> {
  const existing = await db.prepare("SELECT id FROM users WHERE email = ?1").bind(email).first<{ id: number }>();
  if (existing) return existing.id;
  const hasAdmin = await db.prepare("SELECT 1 AS x FROM users WHERE is_super_admin = 1 LIMIT 1").first();
  const created = await db
    .prepare("INSERT INTO users (email, name, is_super_admin) VALUES (?1, ?2, ?3) ON CONFLICT(email) DO UPDATE SET email = email RETURNING id")
    .bind(email, nameFromEmail(email), hasAdmin ? 0 : 1)
    .first<{ id: number }>();
  if (!created) throw new Error("Could not create user");
  await db
    .prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?1, 'create', ?2)")
    .bind(created.id, hasAdmin ? "User created at first sign-in" : "First sign-in: made Group Super Admin")
    .run();
  return created.id;
}

/** Loads the signed-in user with permissions. Throws if the account is disabled. */
export async function loadCurrentUser(db: D1Database, userId: number): Promise<CurrentUser> {
  const user = await db.prepare("SELECT * FROM users WHERE id = ?1").bind(userId).first<UserRow>();
  if (!user) throw new AuthError("unauthenticated", "Please log in.");
  if (user.status !== "active") throw new AuthError("disabled", "Your account is disabled. Please contact the office.");
  const now = Date.now();
  if (!user.last_login_at || now - user.last_login_at > LOGIN_TOUCH_MS) {
    await db.prepare("UPDATE users SET last_login_at = ?1 WHERE id = ?2").bind(now, user.id).run();
  }

  const [perms, approvers] = await db.batch([
    db.prepare("SELECT module, division_id, level FROM user_permissions WHERE user_id = ?1").bind(user.id),
    db.prepare("SELECT division_id FROM division_approvers WHERE user_id = ?1").bind(user.id),
  ]);
  const permissions: CurrentUser["permissions"] = {};
  // Admins (#776) edit everything: their permission rows are ignored (missing = edit).
  if (!user.is_admin) for (const p of (perms?.results ?? []) as { module: string; division_id: number; level: "none" | "view" | "edit" }[]) {
    (permissions[p.module] ??= {})[String(p.division_id)] = p.level;
  }
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isSuperAdmin: !!user.is_super_admin,
    isAdmin: !!user.is_admin,
    defaultDivisionId: user.default_division_id,
    hasPassword: !!user.password_hash,
    mustChangePassword: !!user.must_change_password,
    permissions,
    approverDivisionIds: ((approvers?.results ?? []) as { division_id: number }[]).map((a) => a.division_id),
  };
}

/** "mario.rossi@x.com" → "Mario Rossi" */
export function nameFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email;
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}
