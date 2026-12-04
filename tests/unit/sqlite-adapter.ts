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
  const db: SqlDatabase = {
    prepare(query: string) {
      // D1 uses ?1 style params; node:sqlite supports them too.
      const stmt = raw.prepare(query);
      return {
        bind(...values: unknown[]) {
          return {
            async first<T>() {
              return (stmt.get(...(values as never[])) as T | undefined) ?? null;
            },
          };
        },
      };
    },
  };
  return { db, raw };
}
