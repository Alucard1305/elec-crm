import { useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ArrowUpDown, CalendarDays } from "lucide-react";
import { formatMoney, parseMoney, tidyMoney, todayInQatar } from "@shared/format";
import { api } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/form";
import { Button } from "@/components/ui/button";
import { useSession } from "@/lib/session";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";

interface CalendarRow {
  id: number;
  code: string;
  description: string;
  clientName: string;
  divisionId: number;
  divisionName: string;
  calendarDivision: string | null;
  months: Record<string, string>;
  canEdit: boolean;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** One free cell: saved when the user leaves it, only if it changed. Month 0 is the Division column.
 * Dad #1112: month amounts show as "15,000.00"; text that is not an amount stays as typed. */
function Cell({ row, year, month, value, onError }: { row: CalendarRow; year: number; month: number; value: string; onError: (m: string | null) => void }) {
  const [saved, setSaved] = useState(month ? tidyMoney(value) : value); // as shown, so a shown Amount (#1175) is not saved on blur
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
      className={`h-6 w-full border-0 bg-transparent px-1 text-[7pt] tabular-nums focus:bg-white focus:outline-none focus:ring-1 focus:ring-info ${month ? "min-w-[4.6rem] text-end" : "min-w-[5rem]"}`}
      onBlur={(e) => {
        if (month) e.target.value = tidyMoney(e.target.value);
        void save(e.target.value);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
      data-testid={`cal-${row.id}-${month}`}
    />
  );
}

/** Dad #1582: the Division cell is a menu of the 4 divisions (as in the Workforce Tracker); an older typed value stays as an option. */
const CAL_DIVISIONS = ["MEP", "Cooling", "Technical", "Metal"];

function DivisionCell({ row, year, onError }: { row: CalendarRow; year: number; onError: (m: string | null) => void }) {
  const [value, setValue] = useState(row.calendarDivision ?? "");
  const qc = useQueryClient();
  const options = value && !CAL_DIVISIONS.includes(value) ? [...CAL_DIVISIONS, value] : CAL_DIVISIONS;
  const save = async (text: string) => {
    const before = value;
    setValue(text);
    try {
      await api(`/projects/${row.id}/calendar`, { method: "PUT", json: { year, month: 0, text } });
      onError(null);
      void qc.invalidateQueries({ queryKey: ["project-calendar"] });
    } catch (e) {
      setValue(before);
      onError(`${row.code}: ${(e as Error).message}`);
    }
  };
  return (
    <select
      value={value}
      disabled={!row.canEdit}
      onChange={(e) => void save(e.target.value)}
      aria-label={`${row.code} Division`}
      className="h-6 w-full min-w-[5rem] border-0 bg-transparent px-1 text-center text-[7pt] focus:bg-white focus:outline-none focus:ring-1 focus:ring-info"
      data-testid={`cal-${row.id}-0`}
    >
      <option value="">—</option>
      {options.map((d) => (
        <option key={d} value={d}>
          {d}
        </option>
      ))}
    </select>
  );
}

/** Sum of one month's cells in minor units; text that is not an amount ("PO pending") is left out. */
function monthTotal(rows: CalendarRow[], month: number): number {
  return rows.reduce((sum, r) => sum + (parseMoney(r.months[month] ?? "") ?? 0), 0);
}

type SortKey = "project" | "division";

/** Dad #1090, #1097, #1110: Jan-Dec calendar of the open projects, filled in by hand with each month's orders.
 * Dad #1115: Super Admin only; arrows scroll the grid; a Division filter beside the year; the month header stays put;
 * 9 pt text; cells hold 12,999,999.00. Dad #1118: Project name and Division headers sort.
 * Dad #1195: Jan-Dec fit one screen (7-7.5 pt, narrow months). Dad #1205: month amounts align right. */
export function ProjectCalendarPage() {
  const { divisions, division } = useSession();
  const thisYear = Number(todayInQatar().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const [divisionId, setDivisionId] = useState(division?.id ?? 0);
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [find, setFind] = useState(""); // Dad #1580: find a project by number or name
  const grid = useRef<HTMLDivElement>(null);
  const q = useQuery({
    queryKey: ["project-calendar", year],
    queryFn: () => api<{ rows: CalendarRow[] }>(`/projects/calendar?year=${year}`),
  });
  const rows = useMemo(() => {
    const words = find.toLowerCase().split(/\s+/).filter(Boolean);
    const list = (q.data?.rows ?? []).filter((r) => (!divisionId || r.divisionId === divisionId) && words.every((w) => `${r.code} - ${r.description}`.toLowerCase().includes(w)));
    if (!sort) return list;
    const text = (r: CalendarRow) => (sort.key === "project" ? `${r.code} - ${r.description}` : (r.calendarDivision ?? ""));
    const sorted = [...list].sort((a, b) => text(a).localeCompare(text(b), undefined, { numeric: true, sensitivity: "base" }));
    return sort.desc ? sorted.reverse() : sorted;
  }, [q.data, divisionId, sort, find]);
  const totals = MONTHS.map((_, i) => monthTotal(rows, i + 1));
  const scroll = (left: number, top: number) => grid.current?.scrollBy({ left, top, behavior: "smooth" });
  const sortBy = (key: SortKey) => setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: false }));
  const sortHead = (k: SortKey, label: string, className: string) => (
    <th className={className} aria-sort={sort?.key === k ? (sort.desc ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => sortBy(k)} className="inline-flex items-center gap-1 hover:text-ink" data-testid={`cal-sort-${k}`}>
        {label}
        {sort?.key === k ? sort.desc ? <ArrowDown className="size-3" /> : <ArrowUp className="size-3" /> : <ArrowUpDown className="size-3 opacity-50" />}
      </button>
    </th>
  );
  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          icon={<CalendarDays />}
          title="Project calendar"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find project number or name" aria-label="Find project" className="w-56" data-testid="cal-find" />
              <div className="flex gap-1">
                <Button size="icon" onClick={() => scroll(-400, 0)} aria-label="Scroll left" data-testid="cal-left"><ArrowLeft /></Button>
                <Button size="icon" onClick={() => scroll(400, 0)} aria-label="Scroll right" data-testid="cal-right"><ArrowRight /></Button>
              </div>
              <div className="flex gap-1">
                <Button size="icon" onClick={() => scroll(0, -300)} aria-label="Scroll up" data-testid="cal-up"><ArrowUp /></Button>
                <Button size="icon" onClick={() => scroll(0, 300)} aria-label="Scroll down" data-testid="cal-down"><ArrowDown /></Button>
              </div>
              <Select value={String(year)} onChange={(e) => setYear(Number(e.target.value))} className="w-28" aria-label="Year" data-testid="cal-year">
                {/* Dad #1671: any year back to 2000, so a project's Calendar month (e.g. 2015) can be looked up. */}
                {Array.from({ length: thisYear + 3 - 2000 }, (_, i) => thisYear + 2 - i).map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </Select>
              <Select value={String(divisionId)} onChange={(e) => setDivisionId(Number(e.target.value))} className="w-44" aria-label="Division" data-testid="cal-division">
                <option value="0">All divisions</option>
                {divisions
                  .filter((d) => d.slug !== "urban-capital")
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
              </Select>
            </div>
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
        <EmptyState icon={<CalendarDays />} title={find ? "No project found" : "No open projects"} body={find ? "Try another number or word." : "Open projects show here."} />
      ) : (
        <Card>
          {/* Its own scroll box, so the month header stays at the top and the arrows have something to move. */}
          <div ref={grid} className="max-h-[calc(100vh-14rem)] overflow-auto" data-testid="cal-grid">
            <table className="w-full border-collapse text-[7.5pt]" data-testid="project-calendar">
              <thead className="sticky top-0 z-20">
                <tr className="bg-canvas text-start text-ink-2">
                  {sortHead("project", "Project name", "sticky start-0 z-10 min-w-44 border-b border-e border-line bg-canvas px-2 py-1.5 text-start")}
                  {MONTHS.map((m) => (
                    <th key={m} className="border-b border-e border-line bg-canvas px-1 py-1.5 text-end">
                      {m}
                    </th>
                  ))}
                  {sortHead("division", "Division", "border-b border-line bg-canvas px-1 py-1.5 text-center")}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.id}-${year}`} className="border-b border-line">
                    <td className="sticky start-0 z-10 max-w-56 border-e border-line bg-white px-2 py-0.5" title={r.clientName}>
                      <Link to={`/projects/${r.id}`} className="line-clamp-2 text-info hover:underline">
                        {r.code} - {r.description}
                      </Link>
                    </td>
                    {MONTHS.map((_, i) => (
                      <td key={i} className="border-e border-line p-0">
                        <Cell row={r} year={year} month={i + 1} value={r.months[i + 1] ?? ""} onError={setError} />
                      </td>
                    ))}
                    <td className="p-0">
                      <DivisionCell row={r} year={year} onError={setError} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="sticky bottom-0 z-20">
                <tr className="bg-canvas font-semibold tabular-nums" data-testid="cal-totals">
                  <td className="sticky start-0 z-10 border-e border-line bg-canvas px-2 py-2">Totals</td>
                  {totals.map((t, i) => (
                    <td key={i} className="whitespace-nowrap border-e border-line bg-canvas px-1 py-1.5 text-end">
                      {t ? formatMoney(t) : ""}
                    </td>
                  ))}
                  <td className="whitespace-nowrap bg-canvas px-2 py-2" data-testid="cal-total-qar">
                    Total QAR {formatMoney(totals.reduce((a, b) => a + b, 0))}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
