import { z } from "zod";

/** Standard pagination query: ?page=1&pageSize=50 (max 200). SPEC §2: paginate every list. */
export const pageQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

/** Escapes LIKE wildcards in user search text. Use with ESCAPE '\\'. */
export function likePattern(text: string, mode: "prefix" | "contains" = "contains"): string {
  const escaped = text.replace(/[\\%_]/g, (m) => "\\" + m);
  return mode === "prefix" ? `${escaped}%` : `%${escaped}%`;
}

/** Runs a paged list query and its count in one round trip. `from` includes joins and WHERE. */
export async function pagedList<T>(
  db: D1Database,
  q: { select: string; from: string; params: unknown[]; orderBy: string; page: number; pageSize: number },
): Promise<{ rows: T[]; total: number; page: number; pageSize: number }> {
  const offset = (q.page - 1) * q.pageSize;
  const [rows, count] = await db.batch([
    db.prepare(`SELECT ${q.select} ${q.from} ORDER BY ${q.orderBy} LIMIT ${q.pageSize} OFFSET ${offset}`).bind(...q.params),
    db.prepare(`SELECT COUNT(*) AS n ${q.from}`).bind(...q.params),
  ]);
  return {
    rows: (rows?.results ?? []) as T[],
    total: (count?.results?.[0] as { n: number } | undefined)?.n ?? 0,
    page: q.page,
    pageSize: q.pageSize,
  };
}

/** Small WHERE builder with numbered parameters. */
export class Where {
  parts: string[] = [];
  params: unknown[] = [];
  add(sqlWithQ: (n: (v: unknown) => string) => string) {
    this.parts.push(sqlWithQ((v) => {
      this.params.push(v);
      return `?${this.params.length}`;
    }));
    return this;
  }
  raw(sql: string) {
    this.parts.push(sql);
    return this;
  }
  get sql() {
    return this.parts.length ? `WHERE ${this.parts.join(" AND ")}` : "";
  }
}
