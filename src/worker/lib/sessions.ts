/** Cookie sessions for password sign-in. The cookie holds a random token; D1 stores only its SHA-256. */
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { Context } from "hono";

export const SESSION_COOKIE = "eq_session";
const SESSION_DAYS = 30;
const TOUCH_MS = 10 * 60 * 1000;

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function createSession(c: Context, db: D1Database, userId: number): Promise<void> {
  const token = randomToken();
  const expiresAt = Date.now() + SESSION_DAYS * 86_400_000;
  await db
    .prepare("INSERT INTO sessions (token_hash, user_id, expires_at, last_seen_at, user_agent) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(await sha256(token), userId, expiresAt, Date.now(), (c.req.header("user-agent") ?? "").slice(0, 200))
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_DAYS * 86_400,
  });
}

/** Returns the user id of a valid session cookie, or null. */
export async function sessionUserId(c: Context, db: D1Database): Promise<number | null> {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const row = await db
    .prepare("SELECT id, user_id, expires_at, last_seen_at FROM sessions WHERE token_hash = ?1")
    .bind(await sha256(token))
    .first<{ id: number; user_id: number; expires_at: number; last_seen_at: number | null }>();
  const now = Date.now();
  if (!row || row.expires_at < now) return null;
  if (!row.last_seen_at || now - row.last_seen_at > TOUCH_MS) {
    await db.prepare("UPDATE sessions SET last_seen_at = ?1 WHERE id = ?2").bind(now, row.id).run();
  }
  return row.user_id;
}

export async function destroySession(c: Context, db: D1Database): Promise<void> {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?1").bind(await sha256(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

/** Signs a user out everywhere (after a password reset or when the account is disabled). */
export async function destroyAllSessions(db: D1Database, userId: number): Promise<void> {
  await db.prepare("DELETE FROM sessions WHERE user_id = ?1").bind(userId).run();
}
