/**
 * Projects → Workforce Tracker (Alberto, 10 Dec 2026). When a project is created or edited here, its code, client and
 * division are sent to the tracker, which adds it to its ongoing projects (or updates client and division if the code is
 * already there). Elec Qatar projects also send their Tracker division (MEP, Cooling…); the other companies match the
 * tracker's divisions by name. Demo projects (clients 9xxxx / "(Demo)") and prospects (EST-…) are never sent.
 * Needs TRACKER_URL and the secret TRACKER_SYNC_SECRET; without them nothing is sent.
 */
import type { Context } from "hono";
import type { AppEnv, Env } from "../env";

export interface TrackerProject {
  code: string;
  client: string;
  division: string;
  tracker_division: string | null;
  description: string;
  site: string | null;
  status: string;
}

// Prospects (EST-…, #704) are not sent either: their projects go over with the new codes once the client gets a real code.
const isDemo = (clientCode: string, clientName: string) => /^9\d{4}$/.test(clientCode) || /^EST-/.test(clientCode) || /\(demo\)/i.test(clientName);

/** The projects to send: the given ids, or every project. */
export async function trackerProjects(db: D1Database, ids?: number[]): Promise<TrackerProject[]> {
  const where = ids ? `WHERE p.id IN (${ids.map(() => "?").join(",") || "NULL"})` : "";
  const { results } = await db
    .prepare(
      `SELECT p.code, cl.code AS client_code, cl.name AS client, d.name AS division, d.slug, p.tracker_division,
         p.description, p.site_location AS site, p.status
       FROM projects p JOIN clients cl ON cl.id = p.client_id JOIN divisions d ON d.id = p.division_id ${where} ORDER BY p.id`,
    )
    .bind(...(ids ?? []))
    .all<TrackerProject & { client_code: string; slug: string }>();
  return results
    .filter((r) => !isDemo(String(r.client_code), String(r.client)))
    .map(({ client_code: _c, slug, ...r }) => ({ ...r, tracker_division: slug === "elec-qatar" ? r.tracker_division : null }));
}

export type SyncResult = { ok: true; added: number; updated: number; skipped: number } | { ok: false; error: string };

export async function sendToTracker(env: Env, projects: TrackerProject[]): Promise<SyncResult> {
  if (!env.TRACKER_URL || !env.TRACKER_SYNC_SECRET) return { ok: false, error: "The link to the Workforce Tracker is not set up." };
  if (!projects.length) return { ok: true, added: 0, updated: 0, skipped: 0 };
  const res = await fetch(`${env.TRACKER_URL.replace(/\/+$/, "")}/api/sync/projects`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${env.TRACKER_SYNC_SECRET}` },
    body: JSON.stringify({ projects }),
  });
  const data = (await res.json().catch(() => ({}))) as { error?: string; added?: number; updated?: number; skipped?: number };
  if (!res.ok) return { ok: false, error: `Workforce Tracker: ${data.error ?? res.status}` };
  return { ok: true, added: data.added ?? 0, updated: data.updated ?? 0, skipped: data.skipped ?? 0 };
}

/** After a project is saved: send it without making the user wait. A failure is logged; "Send all" in Admin catches up. */
export function syncProjectLater(c: Context<AppEnv>, id: number) {
  if (!c.env.TRACKER_URL || !c.env.TRACKER_SYNC_SECRET) return;
  const job = trackerProjects(c.env.DB, [id])
    .then((list) => sendToTracker(c.env, list))
    .then((r) => {
      if (!r.ok) console.error("tracker sync", r.error);
    })
    .catch((e) => console.error("tracker sync", e));
  try {
    c.executionCtx.waitUntil(job);
  } catch {
    /* no execution context (unit tests): the promise still runs */
  }
}
