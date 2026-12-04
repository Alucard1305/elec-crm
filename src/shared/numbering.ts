/**
 * Document numbering rules (SPEC §4): "YY-NNN" per division, per document type, per year.
 * Pure functions only — the database part lives in src/worker/lib/numbering.ts.
 */

export const DOC_TYPES = [
  "estimate",
  "client_po",
  "invoice",
  "delivery_note",
  "payment",
  "rfq",
  "supplier_po",
  "expense",
  "letter",
  "salary_run",
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const DEFAULT_PADDING = 3;

/** formatDocNumber(2026, 7, 3) → "26-007"; formatDocNumber(2026, 1002, 3) → "26-1002". */
export function formatDocNumber(year: number, seq: number, padding: number = DEFAULT_PADDING): string {
  if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Error(`Invalid year: ${year}`);
  if (!Number.isInteger(seq) || seq < 1) throw new Error(`Invalid sequence number: ${seq}`);
  if (!Number.isInteger(padding) || padding < 1 || padding > 8) throw new Error(`Invalid padding: ${padding}`);
  const yy = String(year % 100).padStart(2, "0");
  return `${yy}-${String(seq).padStart(padding, "0")}`;
}

/** Parses "26-1002" → { yy: 26, seq: 1002 }. Returns null if it is not in YY-NNN form. */
export function parseDocNumber(value: string): { yy: number; seq: number } | null {
  const m = /^(\d{2})-(\d+)$/.exec(value.trim());
  if (!m) return null;
  return { yy: Number(m[1]), seq: Number(m[2]) };
}

/** Label for a revision: 0 → "REV. 0". */
export function formatRevision(revision: number): string {
  return `REV. ${revision}`;
}

/** The numbering year for a document date (ISO "YYYY-MM-DD", already in Qatar time). */
export function numberingYear(isoDate: string): number {
  const y = Number(isoDate.slice(0, 4));
  if (!Number.isInteger(y)) throw new Error(`Invalid date: ${isoDate}`);
  return y;
}
