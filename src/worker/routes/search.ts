import { Hono } from "hono";
import type { AppEnv } from "../env";
import { likePattern } from "../lib/http";
import type { SearchResult } from "../../shared/types";

/**
 * Global search. Phase 0: client code/name and project code (prefix lookups on indexed columns).
 * Phase 1 adds products; Phase 2 adds document numbers.
 */
export const search = new Hono<AppEnv>();

search.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return c.json({ results: [] });
  const db = c.env.DB;
  const [cl, pr] = await db.batch([
    db.prepare(
      `SELECT id, code, name, city FROM clients WHERE status <> 'deleted' AND (code LIKE ?1 ESCAPE '\\' OR name LIKE ?2 ESCAPE '\\') ORDER BY code LIMIT 6`,
    ).bind(likePattern(q, "prefix"), likePattern(q, "prefix")),
    db.prepare(
      `SELECT p.id, p.code, p.description, c.name AS clientName FROM projects p JOIN clients c ON c.id = p.client_id
       WHERE p.code LIKE ?1 ESCAPE '\\' ORDER BY p.code LIMIT 6`,
    ).bind(likePattern(q, "prefix")),
  ]);
  const results: SearchResult[] = [
    ...((cl?.results ?? []) as { id: number; code: string; name: string; city: string | null }[]).map((r) => ({
      kind: "client" as const,
      id: r.id,
      title: `${r.code} · ${r.name}`,
      subtitle: r.city ?? "Client",
      href: `/clients/${r.id}`,
    })),
    ...((pr?.results ?? []) as { id: number; code: string; description: string; clientName: string }[]).map((r) => ({
      kind: "project" as const,
      id: r.id,
      title: `${r.code} - ${r.description}`,
      subtitle: r.clientName,
      href: `/projects/${r.id}`,
    })),
  ];
  return c.json({ results });
});
