/** Minimal D1-like adapter over Node's built-in SQLite, for unit tests. */
import { DatabaseSync } from "node:sqlite";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { SqlDatabase } from "../../src/worker/lib/numbering";

export function createTestDb(): { db: SqlDatabase; raw: DatabaseSync } {
  const raw = new DatabaseSync(":memory:");
  const dir = path.resolve(__dirname, "../../migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    raw.exec(readFileSync(path.join(dir, f), "utf8").replaceAll("--> statement-breakpoint", ""));
  }
  // D1 binds JS booleans as 0/1 and undefined as NULL.
  const norm = (values: unknown[]) => values.map((v) => (typeof v === "boolean" ? (v ? 1 : 0) : v === undefined ? null : v)) as never[];
  const db = {
    prepare(query: string) {
      // D1 uses ?1 style params; node:sqlite supports them too.
      const stmt = raw.prepare(query);
      const bound = (values: unknown[]) => ({
        async first<T>() {
          return (stmt.get(...norm(values)) as T | undefined) ?? null;
        },
        async all<T>() {
          return { results: stmt.all(...norm(values)) as T[], success: true };
        },
        async run() {
          const r = stmt.run(...norm(values));
          return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
        },
        /** Used by batch(): returns rows for SELECT / RETURNING statements. */
        _exec() {
          if (stmt.columns().length) return { results: stmt.all(...norm(values)), success: true };
          stmt.run(...norm(values));
          return { results: [], success: true };
        },
      });
      return { bind: (...values: unknown[]) => bound(values), ...bound([]) };
    },
    async batch(stmts: { _exec(): unknown }[]) {
      raw.exec("BEGIN");
      try {
        const out = stmts.map((s) => s._exec());
        raw.exec("COMMIT");
        return out;
      } catch (e) {
        raw.exec("ROLLBACK");
        throw e;
      }
    },
  };
  return { db: db as unknown as SqlDatabase, raw };
}

/** The test database typed as D1 (prepare/bind/first/all/run and batch). */
export function createD1(): { d1: D1Database; raw: DatabaseSync } {
  const { db, raw } = createTestDb();
  return { d1: db as unknown as D1Database, raw };
}
