import type { CurrentUser } from "../shared/types";

export interface Env {
  DB: D1Database;
  /** Optional until R2 is switched on in the Cloudflare account (see docs/DECISIONS.md). */
  FILES?: R2Bucket;
  ASSETS: Fetcher;
  /** e.g. "elecqatar.cloudflareaccess.com" — shown in Zero Trust > Settings. */
  ACCESS_TEAM_DOMAIN?: string;
  /** "Application Audience (AUD) Tag" of the Access application protecting the app. */
  ACCESS_AUD?: string;
  /** Local development only (.dev.vars): pretend to be this user. Ignored unless the host is localhost. */
  DEV_AUTH_EMAIL?: string;
  /** Email provider (Resend) API key, a Worker secret. Without it emails open in the user's own email app. */
  RESEND_API_KEY?: string;
  /** Workforce Tracker address (wrangler.jsonc vars). New and edited projects are sent there (lib/tracker-sync.ts). */
  TRACKER_URL?: string;
  /** Shared secret, the same value as the tracker's CRM_SYNC_SECRET. A Worker secret; without it nothing is sent. */
  TRACKER_SYNC_SECRET?: string;
}

export interface AppVariables {
  user: CurrentUser;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };
