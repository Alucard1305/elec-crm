import type { CurrentUser } from "../../shared/types";
import { AuthError } from "./auth";

interface UserRow {
  id: number;
  email: string;
  name: string | null;
  is_super_admin: number;
  status: string;
  default_division_id: number | null;
  last_login_at: number | null;
}

const LOGIN_TOUCH_MS = 10 * 60 * 1000;

/**
 * Finds (or creates) the users row for a verified email.
 * Cloudflare Access already decides who may reach the app; anyone it lets in gets a user row
 * with the default permissions (view + edit everything, SPEC §5).
 * The very first person to sign in becomes the Group Super Admin (see docs/DECISIONS.md).
 */
export async function loadCurrentUser(db: D1Database, email: string): Promise<CurrentUser> {
  let user = await db.prepare("SELECT * FROM users WHERE email = ?1").bind(email).first<UserRow>();
  const now = Date.now();
  if (!user) {
    const hasAdmin = await db.prepare("SELECT 1 AS x FROM users WHERE is_super_admin = 1 LIMIT 1").first();
    user = await db
      .prepare(
        "INSERT INTO users (email, name, is_super_admin, last_login_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(email) DO UPDATE SET last_login_at = ?4 RETURNING *",
      )
      .bind(email, nameFromEmail(email), hasAdmin ? 0 : 1, now)
      .first<UserRow>();
    if (!user) throw new Error("Could not create user");
    await db
      .prepare("INSERT INTO audit_log (user_id, entity_type, entity_id, action, summary) VALUES (?1, 'user', ?1, 'create', ?2)")
      .bind(user.id, hasAdmin ? "User created at first sign-in" : "First sign-in: made Group Super Admin")
      .run();
  } else if (!user.last_login_at || now - user.last_login_at > LOGIN_TOUCH_MS) {
    await db.prepare("UPDATE users SET last_login_at = ?1 WHERE id = ?2").bind(now, user.id).run();
  }
  if (user.status !== "active") {
    throw new AuthError("disabled", "Your account is disabled. Please contact the administrator.");
  }

  const [perms, approvers] = await db.batch([
    db.prepare("SELECT module, division_id, level FROM user_permissions WHERE user_id = ?1").bind(user.id),
    db.prepare("SELECT division_id FROM division_approvers WHERE user_id = ?1").bind(user.id),
  ]);
  const permissions: CurrentUser["permissions"] = {};
  for (const p of (perms?.results ?? []) as { module: string; division_id: number; level: "none" | "view" | "edit" }[]) {
    (permissions[p.module] ??= {})[String(p.division_id)] = p.level;
  }
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    isSuperAdmin: !!user.is_super_admin,
    defaultDivisionId: user.default_division_id,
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
