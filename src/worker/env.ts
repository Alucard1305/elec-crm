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
}

export interface AppVariables {
  user: CurrentUser;
}

export type AppEnv = { Bindings: Env; Variables: AppVariables };
