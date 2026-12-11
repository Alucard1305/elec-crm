/**
 * Formatting helpers (SPEC §4). Used by both the app and the API.
 * - Numbers: always comma thousands, dot decimals: 1,900.00
 * - Money: stored as integer minor units (1 QAR = 100 dirhams).
 * - Dates: DD-MM-YY on documents, DD MMM YYYY in the app. Time zone Asia/Qatar.
 */

export const TIME_ZONE = "Asia/Qatar";
export const CURRENCIES = ["QAR", "EUR", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Groups the integer part with commas: "1234567" → "1,234,567". */
function groupThousands(intPart: string): string {
  return intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Formats an integer number of minor units (cents) as "1,900.00". */
export function formatMoney(minorUnits: number | bigint | null | undefined, opts: { currency?: string } = {}): string {
  if (minorUnits === null || minorUnits === undefined) return "";
  const v = BigInt(minorUnits);
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const intPart = groupThousands((abs / 100n).toString());
  const dec = (abs % 100n).toString().padStart(2, "0");
  const s = `${neg ? "-" : ""}${intPart}.${dec}`;
  return opts.currency ? `${opts.currency} ${s}` : s;
}

/** Parses "1,900.50" / "1900.5" / "-12" / "QAR 1,900" into integer minor units. Returns null if invalid. */
export function parseMoney(input: string): number | null {
  // A leading currency code ("QAR 120,000", "qar. 120,000") is ignored: the currency has its own field (Dad #610).
  const s = input.trim().replace(/^[a-z]{3}\.?\s*/i, "").replace(/,/g, "");
  if (!/^-?\d+(\.\d{0,2})?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const [i = "0", d = ""] = s.replace("-", "").split(".");
  const value = Number(i) * 100 + Number(d.padEnd(2, "0"));
  if (!Number.isSafeInteger(value)) return null;
  return neg ? -value : value;
}

/** For a money field the user leaves: "15000" → "15,000.00". Blank or invalid text stays as typed, so the error still shows. */
export function tidyMoney(input: string): string {
  const n = input.trim() ? parseMoney(input) : null;
  return n === null ? input : formatMoney(n);
}

/** Parses "1,234.5" → 1234500 (quantity × 1000). Returns null when not a number. */
export function parseQty(input: string): number | null {
  const s = input.trim().replace(/,/g, "");
  if (!/^-?\d+(\.\d{0,3})?$/.test(s)) return null;
  const neg = s.startsWith("-");
  const [i = "0", d = ""] = s.replace("-", "").split(".");
  const value = Number(i) * 1000 + Number(d.padEnd(3, "0"));
  if (!Number.isSafeInteger(value)) return null;
  return neg ? -value : value;
}

/** Formats a quantity stored × 1000 with up to 3 decimals, trimming trailing zeros: 2500 → "2.5". */
export function formatQty(qtyMilli: number | null | undefined): string {
  if (qtyMilli === null || qtyMilli === undefined) return "";
  const neg = qtyMilli < 0;
  const abs = Math.abs(qtyMilli);
  const intPart = groupThousands(Math.floor(abs / 1000).toString());
  const dec = (abs % 1000).toString().padStart(3, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${intPart}${dec ? "." + dec : ""}`;
}

/** Formats a plain number with comma thousands and a fixed number of decimals. */
export function formatNumber(value: number | null | undefined, decimals = 0): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "";
  const fixed = Math.abs(value).toFixed(decimals);
  const [i = "0", d] = fixed.split(".");
  return `${value < 0 ? "-" : ""}${groupThousands(i)}${d ? "." + d : ""}`;
}

/** Basis points → "12.5%". */
export function formatPercent(bp: number | null | undefined): string {
  if (bp === null || bp === undefined) return "";
  return `${formatNumber(bp / 100, bp % 100 === 0 ? 0 : 2)}%`;
}

/** Splits an ISO date "YYYY-MM-DD" (or a timestamp / Date) into Qatar-local parts. */
function dateParts(input: string | number | Date): { y: number; m: number; d: number } | null {
  if (typeof input === "string" && /^\d{4}-\d{2}-\d{2}$/.test(input)) {
    const [y, m, d] = input.split("-").map(Number) as [number, number, number];
    return { y, m, d };
  }
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return { y: get("year"), m: get("month"), d: get("day") };
}

/** Documents: "18-11-2026", always the full year (Dad #733). */
export function formatDocDate(input: string | number | Date | null | undefined): string {
  if (input === null || input === undefined || input === "") return "";
  const p = dateParts(input);
  if (!p) return "";
  return `${String(p.d).padStart(2, "0")}-${String(p.m).padStart(2, "0")}-${p.y}`;
}

/** App: "18 Nov 2026". */
export function formatAppDate(input: string | number | Date | null | undefined): string {
  if (input === null || input === undefined || input === "") return "";
  const p = dateParts(input);
  if (!p) return "";
  return `${String(p.d).padStart(2, "0")} ${MONTHS[p.m - 1]} ${p.y}`;
}

/** App date + time in Qatar: "18 Nov 2026, 14:05". */
export function formatAppDateTime(input: number | Date | null | undefined): string {
  if (input === null || input === undefined) return "";
  const date = input instanceof Date ? input : new Date(input);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  return `${formatAppDate(date)}, ${time}`;
}

/** Today's date in Qatar as "YYYY-MM-DD". */
export function todayInQatar(now: Date = new Date()): string {
  const p = dateParts(now)!;
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/** Whole days between two ISO dates (b − a). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}
