import { Hono } from "hono";
import type { AppEnv } from "../env";
import { likePattern } from "../lib/http";
import { notPrivate, productVisible, supplierVisible } from "../lib/entity";
import type { SearchResult } from "../../shared/types";

/**
 * Global search: client code/name, project code, product code/description, supplier code/name.
 * Phase 2 adds document numbers.
 */
export const search = new Hono<AppEnv>();

search.get("/", async (c) => {
  const q = (c.req.query("q") ?? "").trim().slice(0, 60);
  if (q.length < 2) return c.json({ results: [] });
  const db = c.env.DB;
  const user = c.get("user");
  // Dad #1134: with one company selected, only its projects; clients, products and suppliers are shared.
  const divisionId = Number(c.req.query("divisionId")) || null;
  const [cl, pr, pd, sp] = await db.batch([
    db.prepare(
      `SELECT id, code, name, city FROM clients cl WHERE status <> 'deleted' AND ${notPrivate(user, "cl")} AND (code LIKE ?1 ESCAPE '\\' OR name LIKE ?2 ESCAPE '\\') ORDER BY code LIMIT 6`,
    ).bind(likePattern(q, "prefix"), likePattern(q, "prefix")),
    db.prepare(
      `SELECT p.id, p.code, p.description, c.name AS clientName FROM projects p JOIN clients c ON c.id = p.client_id
       WHERE p.code LIKE ?1 ESCAPE '\\' AND (?2 IS NULL OR p.division_id = ?2) AND ${notPrivate(user, "c")} ORDER BY p.code LIMIT 6`,
    ).bind(likePattern(q, "prefix"), divisionId),
    db.prepare(
      `SELECT id, code, description, brand FROM products WHERE is_active = 1 AND ${productVisible(user, "products")} AND (code LIKE ?1 ESCAPE '\\' OR description LIKE ?2 ESCAPE '\\')
       ORDER BY CASE WHEN code LIKE ?1 ESCAPE '\\' THEN 0 ELSE 1 END, code LIMIT 5`,
    ).bind(likePattern(q, "prefix"), likePattern(q, "contains")),
    db.prepare(
      `SELECT id, code, name, city FROM suppliers s WHERE status <> 'deleted' AND ${supplierVisible(user, "s")} AND (code LIKE ?1 ESCAPE '\\' OR name LIKE ?2 ESCAPE '\\') ORDER BY name LIMIT 4`,
    ).bind(likePattern(q, "prefix"), likePattern(q, "prefix")),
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
    ...((pd?.results ?? []) as { id: number; code: string; description: string; brand: string | null }[]).map((r) => ({
      kind: "product" as const,
      id: r.id,
      title: `${r.code} · ${r.description}`,
      subtitle: r.brand ?? "Product",
      href: `/products/${r.id}`,
    })),
    ...((sp?.results ?? []) as { id: number; code: string; name: string; city: string | null }[]).map((r) => ({
      kind: "supplier" as const,
      id: r.id,
      title: `${r.code} · ${r.name}`,
      subtitle: r.city ? `Supplier · ${r.city}` : "Supplier",
      href: `/suppliers/${r.id}`,
    })),
  ];
  return c.json({ results });
});
