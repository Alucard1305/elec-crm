import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Coins } from "lucide-react";
import { formatAppDate, todayInQatar } from "@shared/format";
import { parseLooseNumber } from "@shared/import";
import { api, ApiError } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { ErrorBox } from "@/components/record/entity-form";

interface Rate {
  currency: string;
  rateMicros: number;
  effectiveDate: string;
}

const CURRENCIES = ["EUR", "USD", "AED", "SAR", "GBP"];

/** Admin card: 1 EUR/USD/… = x QAR. New rates are added with today's date; history is kept. */
export function ExchangeRatesCard() {
  const qc = useQueryClient();
  const rates = useQuery({ queryKey: ["exchange-rates"], queryFn: () => api<Rate[]>("/admin/exchange-rates") });
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const save = async (currency: string) => {
    setError(null);
    const n = parseLooseNumber(values[currency] ?? "");
    if (!n || n <= 0) return setError(`Enter the ${currency} rate, e.g. 3.95`);
    setSaving(currency);
    try {
      await api("/admin/exchange-rates", { method: "POST", json: { currency, rateMicros: Math.round(n * 1_000_000), effectiveDate: todayInQatar() } });
      setValues((v) => ({ ...v, [currency]: "" }));
      await qc.invalidateQueries({ queryKey: ["exchange-rates"] });
      await qc.invalidateQueries({ queryKey: ["products"] });
      await qc.invalidateQueries({ queryKey: ["product"] });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Saving failed.");
    } finally {
      setSaving(null);
    }
  };
  return (
    <Card>
      <CardHeader icon={<Coins />} title="Exchange rates" />
      <p className="px-4 pb-2 text-muted">Value of 1 unit in QAR. Used for product margins on EUR/USD costs (and later for purchase documents).</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
              <th className="h-8 px-4 text-start font-semibold">Currency</th>
              <th className="px-3 text-end font-semibold">Current rate (QAR)</th>
              <th className="px-3 text-start font-semibold">Since</th>
              <th className="px-3 text-start font-semibold">New rate</th>
            </tr>
          </thead>
          <tbody>
            {CURRENCIES.map((cur) => {
              const r = rates.data?.find((x) => x.currency === cur);
              return (
                <tr key={cur} className="border-b border-line-soft">
                  <td className="h-11 px-4 font-medium">1 {cur}</td>
                  <td className="num px-3">{r ? (r.rateMicros / 1_000_000).toFixed(4) : <span className="text-muted">Not set</span>}</td>
                  <td className="px-3 text-muted">{r ? formatAppDate(r.effectiveDate) : "—"}</td>
                  <td className="px-3 py-1">
                    <form
                      className="flex gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void save(cur);
                      }}
                    >
                      <Input className="w-28 text-end" inputMode="decimal" placeholder="0.0000" value={values[cur] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [cur]: e.target.value }))} data-testid={`fx-${cur}`} />
                      <Button type="submit" disabled={saving === cur || !(values[cur] ?? "").trim()}>
                        Save
                      </Button>
                    </form>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="p-4 pt-2">
        <ErrorBox message={error} />
      </div>
    </Card>
  );
}
