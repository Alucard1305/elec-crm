import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays } from "lucide-react";
import { formatMoney, parseMoney, tidyMoney, todayInQatar } from "@shared/format";
import { api } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/form";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";

interface CalendarRow {
  id: number;
  code: string;
  description: string;
  clientName: string;
  calendarDivision: string | null;
  months: Record<string, string>;
  canEdit: boolean;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** One free cell: saved when the user leaves it, only if it changed. Month 0 is the Division column.
 * Dad #1112: month amounts show as "15,000.00"; text that is not an amount stays as typed. */
function Cell({ row, year, month, value, onError }: { row: CalendarRow; year: number; month: number; value: string; onError: (m: string | null) => void }) {
  const [saved, setSaved] = useState(value);
  const qc = useQueryClient();
  const save = async (text: string) => {
    if (text.trim() === saved.trim()) return;
    try {
      await api(`/projects/${row.id}/calendar`, { method: "PUT", json: { year, month, text } });
      setSaved(text);
      onError(null);
      void qc.invalidateQueries({ queryKey: ["project-calendar"] });
    } catch (e) {
      onError(`${row.code}: ${(e as Error).message}`);
    }
  };
  return (
    <input
      defaultValue={month ? tidyMoney(value) : value}
      disabled={!row.canEdit}
      maxLength={200}
      aria-label={`${row.code} ${month ? MONTHS[month - 1] : "Division"}`}
      className="h-8 w-full min-w-24 border-0 bg-transparent px-1.5 text-sm focus:bg-white focus:outline-none focus:ring-1 focus:ring-info"
      onBlur={(e) => {
        if (month) e.target.value = tidyMoney(e.target.value);
        void save(e.target.value);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      data-testid={`cal-${row.id}-${month}`}
    />
  );
}

/** Sum of one month's cells in minor units; text that is not an amount ("PO pending") is left out. */
function monthTotal(rows: CalendarRow[], month: number): number {
  return rows.reduce((sum, r) => sum + (parseMoney(r.months[month] ?? "") ?? 0), 0);
}

/** Dad #1090, #1097, #1110: Jan-Dec calendar of the open projects, filled in by hand with each month's orders. */
export function ProjectCalendarPage() {
  const thisYear = Number(todayInQatar().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ["project-calendar", year],
    queryFn: () => api<{ rows: CalendarRow[] }>(`/projects/calendar?year=${year}`),
  });
  const rows = q.data?.rows ?? [];
  const totals = MONTHS.map((_, i) => monthTotal(rows, i + 1));
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          icon={<CalendarDays />}
          title="Project calendar"
          actions={
            <Select value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="w-28" aria-label="Year" data-testid="cal-year">
              {[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
          }
        />
        {error && (
          <div className="px-4 pb-3">
            <ErrorBox message={error} />
          </div>
        )}
      </Card>
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message={q.error.message} onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState icon={<CalendarDays />} title="No open projects" body="Open projects show here." />
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full border-collapse text-sm" data-testid="project-calendar">
            <thead>
              <tr className="bg-canvas text-start text-xs text-ink-2">
                <th className="sticky start-0 z-10 min-w-64 border-b border-e border-line bg-canvas px-2 py-2 text-start">Project name</th>
                {MONTHS.map((m) => (
                  <th key={m} className="border-b border-e border-line px-2 py-2 text-start">
                    {m}
                  </th>
                ))}
                <th className="border-b border-line px-2 py-2 text-start">Division</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.id}-${year}`} className="border-b border-line">
                  <td className="sticky start-0 z-10 max-w-80 border-e border-line bg-white px-2 py-1" title={r.clientName}>
                    <Link to={`/projects/${r.id}`} className="line-clamp-2 text-[10pt] text-info hover:underline">
                      {r.code} - {r.description}
                    </Link>
                  </td>
                  {MONTHS.map((_, i) => (
                    <td key={i} className="border-e border-line p-0">
                      <Cell row={r} year={year} month={i + 1} value={r.months[i + 1] ?? ""} onError={setError} />
                    </td>
                  ))}
                  <td className="p-0">
                    <Cell row={r} year={year} month={0} value={r.calendarDivision ?? ""} onError={setError} />
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="bg-canvas font-semibold tabular-nums" data-testid="cal-totals">
                <td className="sticky start-0 z-10 border-e border-line bg-canvas px-2 py-2">Totals</td>
                {totals.map((t, i) => (
                  <td key={i} className="border-e border-line px-1.5 py-2 text-end">
                    {t ? formatMoney(t) : ""}
                  </td>
                ))}
                <td className="whitespace-nowrap px-2 py-2" data-testid="cal-total-qar">
                  Total QAR {formatMoney(totals.reduce((a, b) => a + b, 0))}
                </td>
              </tr>
            </tfoot>
          </table>
        </Card>
      )}
    </div>
  );
}
