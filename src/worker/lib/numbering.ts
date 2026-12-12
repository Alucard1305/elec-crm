/**
 * Atomic document-number allocation (SPEC §4).
 *
 * One SQL statement does the whole job, so two people approving at the same moment can never
 * receive the same number: D1 runs each statement atomically.
 *  - First document of a year: inserts the sequence row and hands out 1 (or the configured start).
 *  - Later documents: increments next_number and returns the previous value.
 * The padding of a new year is copied from the previous year's row (default 3).
 */
import { DEFAULT_PADDING, formatDocNumber, type DocType } from "../../shared/numbering";

/** The tiny subset of the D1 API we use (also implemented by the SQLite test adapter). */
export interface SqlDatabase {
  prepare(query: string): { bind(...values: unknown[]): { first<T = Record<string, unknown>>(): Promise<T | null> } };
}

export interface AllocatedNumber {
  number: string;
  year: number;
  seq: number;
}

const ALLOCATE_SQL = `
INSERT INTO number_sequences (division_id, doc_type, year, next_number, padding)
VALUES (?1, ?2, ?3, 2, COALESCE(
  (SELECT padding FROM number_sequences WHERE division_id = ?1 AND doc_type = ?2 AND year < ?3 ORDER BY year DESC LIMIT 1),
  ${DEFAULT_PADDING}))
ON CONFLICT (division_id, doc_type, year)
DO UPDATE SET next_number = next_number + 1, updated_at = (unixepoch() * 1000)
RETURNING next_number - 1 AS seq, padding`;

export async function allocateNumber(db: SqlDatabase, divisionId: number, docType: DocType, year: number): Promise<AllocatedNumber> {
  const row = await db.prepare(ALLOCATE_SQL).bind(divisionId, docType, year).first<{ seq: number; padding: number }>();
  if (!row) throw new Error("Number allocation failed");
  return { number: formatDocNumber(year, row.seq, row.padding, docType), year, seq: row.seq };
}

/**
 * Admin setting: continue numbering from the old system. Sets the next number (and padding)
 * for a division / document type / year. Refuses to go backwards, so numbers are never reused.
 */
export async function configureSequence(
  db: SqlDatabase,
  divisionId: number,
  docType: DocType,
  year: number,
  nextNumber: number,
  padding: number = DEFAULT_PADDING,
): Promise<void> {
  if (!Number.isInteger(nextNumber) || nextNumber < 1) throw new Error("Next number must be a positive whole number");
  if (!Number.isInteger(padding) || padding < 1 || padding > 8) throw new Error("Padding must be between 1 and 8");
  const current = await db
    .prepare("SELECT next_number FROM number_sequences WHERE division_id = ?1 AND doc_type = ?2 AND year = ?3")
    .bind(divisionId, docType, year)
    .first<{ next_number: number }>();
  if (current && nextNumber < current.next_number) {
    throw new Error(`Numbers up to ${current.next_number - 1} are already used; the next number cannot be lower.`);
  }
  await db
    .prepare(
      `INSERT INTO number_sequences (division_id, doc_type, year, next_number, padding) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (division_id, doc_type, year) DO UPDATE SET next_number = ?4, padding = ?5, updated_at = (unixepoch() * 1000)
       RETURNING id`,
    )
    .bind(divisionId, docType, year, nextNumber, padding)
    .first();
}
