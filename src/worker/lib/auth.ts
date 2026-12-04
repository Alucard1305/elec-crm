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
    public code: "login_required" | "unauthenticated" | "disabled",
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
 * Returns the verified, lower-cased email from Cloudflare Access, or null when the request did not
 * come through Access (then the email + password session is used instead).
 * 1. Worker-level Access identity (ctx.access), when Cloudflare provides it.
 * 2. The Access JWT, verified with ACCESS_TEAM_DOMAIN + ACCESS_AUD.
 * Locally (.dev.vars) DEV_AUTH_EMAIL stands in for Access.
 */
export async function getAccessEmail(request: Request, env: Env, ctx?: { access?: WorkerAccessContext }): Promise<string | null> {
  if (env.DEV_AUTH_EMAIL && isLocalhost(request.url)) {
    return env.DEV_AUTH_EMAIL.toLowerCase();
  }
  if (ctx?.access?.getIdentity) {
    const identity = await ctx.access.getIdentity().catch(() => undefined);
    if (identity?.email) return identity.email.toLowerCase();
  }
  const token = request.headers.get("cf-access-jwt-assertion");
  const team = env.ACCESS_TEAM_DOMAIN ? normalizeTeamDomain(env.ACCESS_TEAM_DOMAIN) : "";
  const aud = env.ACCESS_AUD?.trim();
  if (!token || !team || !aud) return null;

  let jwks = jwksCache.get(team);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`));
    jwksCache.set(team, jwks);
  }
  try {
    const { payload } = await jwtVerify(token, jwks, { issuer: `https://${team}`, audience: aud });
    return typeof payload.email === "string" && payload.email ? payload.email.toLowerCase() : null;
  } catch {
    return null;
  }
}
