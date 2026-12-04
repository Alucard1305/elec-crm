/**
 * Authentication via Cloudflare Access (SPEC §2).
 *
 * Cloudflare Access sits in front of the whole app and asks for a one-time code sent by email.
 * After login, every request carries a signed token (JWT) in the "Cf-Access-Jwt-Assertion" header.
 * We verify that token here and map its email to a row in the users table.
 */
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "../env";

export class AuthError extends Error {
  constructor(
    public code: "access_not_configured" | "unauthenticated" | "disabled",
    message: string,
  ) {
    super(message);
  }
}

const jwksCache = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

/** Accepts "team", "team.cloudflareaccess.com" or "https://team.cloudflareaccess.com/". */
export function normalizeTeamDomain(value: string): string {
  let v = value.trim().replace(/^https?:\/\//, "").replace(/\/+$/, "");
  if (v && !v.includes(".")) v = `${v}.cloudflareaccess.com`;
  return v;
}

function isLocalhost(url: string): boolean {
  const host = new URL(url).hostname;
  return host === "localhost" || host === "127.0.0.1";
}

/** Identity that Cloudflare provides when the Worker is protected with "Protect this Worker behind Access". */
interface WorkerAccessContext {
  aud?: string;
  getIdentity?: () => Promise<{ email?: string } | undefined>;
}

/**
 * Returns the verified, lower-cased email of the person making the request.
 * 1. Worker-level Access (Worker > Access tab): Cloudflare hands us the identity directly (ctx.access).
 * 2. Otherwise, a hostname-based Access application: we verify the JWT with ACCESS_TEAM_DOMAIN + ACCESS_AUD.
 */
export async function getVerifiedEmail(request: Request, env: Env, ctx?: { access?: WorkerAccessContext }): Promise<string> {
  if (env.DEV_AUTH_EMAIL && isLocalhost(request.url)) {
    return env.DEV_AUTH_EMAIL.toLowerCase();
  }
  if (ctx?.access?.getIdentity) {
    const identity = await ctx.access.getIdentity().catch(() => undefined);
    if (identity?.email) return identity.email.toLowerCase();
  }
  const team = env.ACCESS_TEAM_DOMAIN ? normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN) : "";
  const aud = env.ACCESS_AUD?.trim();
  if (!team || !aud) {
    throw new AuthError("access_not_configured", "Cloudflare Access is not configured yet.");
  }
  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token) throw new AuthError("unauthenticated", "Please sign in.");

  let jwks = jwksCache.get(team);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`));
    jwksCache.set(team, jwks);
  }
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: `https://${team}`, audience: aud });
    const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
    if (!email) throw new Error("no email in token");
    return email;
  } catch {
    throw new AuthError("unauthenticated", "Your sign-in could not be verified. Please sign in again.");
  }
}
