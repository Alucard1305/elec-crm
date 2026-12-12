import { formatMoney } from "@shared/format";

/** Currency fixed on the left, figure right-aligned (Dad #969, #984). */
export const MoneyCell = ({ currency, amount }: { currency: string; amount: number }) => (
  <span className="flex justify-between gap-2">
    <span>{currency}</span>
    <span>{formatMoney(amount)}</span>
  </span>
);

/** List footer total, one line per currency so QAR and EUR are never added together. */
export function moneyTotals<T>(rows: T[], amount: (r: T) => number | null | undefined, currency: (r: T) => string) {
  const sums = new Map<string, number>();
  for (const r of rows) {
    const v = amount(r);
    if (v !== null && v !== undefined) sums.set(currency(r), (sums.get(currency(r)) ?? 0) + v);
  }
  return [...sums].map(([cur, sum]) => <MoneyCell key={cur} currency={cur} amount={sum} />);
}
