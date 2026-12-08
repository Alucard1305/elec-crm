import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Scale, TrendingUp } from "lucide-react";
import { formatMoney, todayInQatar } from "@shared/format";
import { api, qs } from "@/lib/api";
import { useSession } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { Card, CardHeader } from "@/components/ui/card";
import { Select } from "@/components/ui/form";

interface ProfitRow {
  id: number;
  label: string;
  clientName: string | null;
  divisionName: string | null;
  revenue: number;
  purchases: number;
  expenses: number;
  goods: number;
  cost: number;
  profit: number;
  marginBp: number | null;
}
type Totals = Omit<ProfitRow, "id" | "label" | "clientName" | "divisionName">;
interface ProfitResult {
  rows: ProfitRow[];
  total: number;
  totals: Totals;
}

const margin = (bp: number | null) => (bp === null ? "—" : `${(bp / 100).toFixed(1)}%`);
const signed = (v: number) => <span className={v < 0 ? "text-danger" : ""}>{formatMoney(v)}</span>;
const moneyCol = (key: keyof Totals, header: string): ListColumn<ProfitRow> => ({
  accessorKey: key,
  header,
  numeric: true,
  cell: ({ getValue }) => (key === "profit" ? signed(getValue<number>()) : formatMoney(getValue<number>())),
  exportValue: (r) => (r[key] ?? 0) / 100,
});

type Group = "project" | "client" | "division";
const hrefOf = (g: Group, id: number) => (g === "project" ? `/projects/${id}` : g === "client" ? `/clients/${id}` : null);

/** Reports › Profit (SPEC §7): revenue against cost per project, client or division, in QAR. */
export function ProfitReportPage() {
  const { division } = useSession();
  const thisYear = Number(todayInQatar().slice(0, 4));
  const [year, setYear] = useState<string>(String(thisYear));
  const [group, setGroup] = useState<Group>("project");
  const range = year ? { from: `${year}-01-01`, to: `${year}-12-31` } : {};
  const params = { divisionId: division?.id, ...range };
  const totals = useQuery({ queryKey: ["profit", "totals", params], queryFn: () => api<ProfitResult>(`/reports/profit${qs({ ...params, groupBy: "division", pageSize: 1 })}`) });
  const t = totals.data?.totals;

  const columns: ListColumn<ProfitRow>[] = [
    {
      accessorKey: "label",
      header: group === "project" ? "Project" : group === "client" ? "Client" : "Division",
      cell: ({ row }) => {
        const href = hrefOf(group, row.original.id);
        return href ? (
          <Link to={href} className="font-medium text-info hover:underline">
            {row.original.label}
          </Link>
        ) : (
          row.original.label
        );
      },
    },
    ...(group === "project" ? [{ accessorKey: "clientName", header: "Client", enableSorting: false } as ListColumn<ProfitRow>] : []),
    moneyCol("revenue", "Revenue"),
    moneyCol("purchases", "Supplier POs"),
    moneyCol("expenses", "Expenses"),
    moneyCol("goods", "Goods from stock"),
    moneyCol("cost", "Total cost"),
    moneyCol("profit", "Profit"),
    { accessorKey: "marginBp", header: "Margin", numeric: true, cell: ({ getValue }) => margin(getValue<number | null>()), exportValue: (r) => (r.marginBp === null ? null : r.marginBp / 100) },
  ];

  return (
    <div className="space-y-3">
      <Card className="flex flex-wrap items-end gap-4 p-4">
        <label className="text-sm">
          <span className="block text-xs text-muted">Year</span>
          <Select value={year} onChange={(e) => setYear(e.target.value)} aria-label="Year" data-testid="profit-year">
            {[0, 1, 2, 3, 4].map((n) => (
              <option key={n} value={thisYear - n}>
                {thisYear - n}
              </option>
            ))}
            <option value="">All years</option>
          </Select>
        </label>
        <label className="text-sm">
          <span className="block text-xs text-muted">By</span>
          <Select value={group} onChange={(e) => setGroup(e.target.value as Group)} aria-label="Group by" data-testid="profit-group">
            <option value="project">Project</option>
            <option value="client">Client</option>
            <option value="division">Division</option>
          </Select>
        </label>
        {t && (
          <div className="ms-auto grid grid-cols-3 gap-4 text-end" data-testid="profit-totals">
            <Kpi label="Revenue (QAR)" value={formatMoney(t.revenue)} />
            <Kpi label="Cost (QAR)" value={formatMoney(t.cost)} />
            <Kpi label={`Profit · ${margin(t.marginBp)}`} value={signed(t.profit)} />
          </div>
        )}
      </Card>
      <p className="px-1 text-xs text-muted">
        Revenue is approved invoices before VAT. Cost is approved supplier POs before VAT, approved expenses that do not pay a PO, and the cost price of products delivered from stock (not bought on a PO of the same project). Foreign
        currencies at each document's rate. Lowest profit first.
      </p>
      <DataTable<ProfitRow>
        key={group}
        title={`Profit by ${group}`}
        icon={<TrendingUp />}
        endpoint="/reports/profit"
        queryKey="profit"
        columns={columns}
        extraParams={{ ...params, groupBy: group }}
        rowHref={group === "division" ? undefined : (r) => hrefOf(group, r.id)!}
        mobileTitle={(r) => r.label}
        mobileSubtitle={(r) => (
          <span>
            Profit {signed(r.profit)} · {margin(r.marginBp)}
          </span>
        )}
      />
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted">{label}</p>
      <p className="num text-xl font-semibold">{value}</p>
    </div>
  );
}

/** Project page: revenue against cost, all years. */
export function ProjectProfitCard({ projectId }: { projectId: number }) {
  const q = useQuery({ queryKey: ["profit", "project", projectId], queryFn: () => api<ProfitResult>(`/reports/profit${qs({ projectId })}`) });
  const t = q.data?.totals;
  const line = (label: string, v: number, strong = false) => (
    <div className={`flex justify-between gap-2 py-1 ${strong ? "border-t border-line-soft font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted"}>{label}</span>
      <span className="num">{signed(v)}</span>
    </div>
  );
  return (
    <Card data-testid="project-profit">
      <CardHeader icon={<Scale />} title="Cost vs revenue (QAR)" />
      {!t ? (
        <p className="px-4 pb-4 text-muted">{q.isError ? "Could not be loaded." : "Loading…"}</p>
      ) : (
        <div className="grid gap-x-8 px-4 pb-4 text-sm sm:grid-cols-2">
          <div>
            {line("Revenue (invoices before VAT)", t.revenue, true)}
            {line("Profit", t.profit, true)}
            <div className="flex justify-between gap-2 py-1">
              <span className="text-muted">Margin</span>
              <span className="num">{margin(t.marginBp)}</span>
            </div>
          </div>
          <div>
            {line("Supplier POs", t.purchases)}
            {line("Expenses", t.expenses)}
            {line("Goods from stock", t.goods)}
            {line("Total cost", t.cost, true)}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Home dashboard: profit this year and the projects with the lowest profit. */
export function ProfitDashboardCard() {
  const { division } = useSession();
  const year = todayInQatar().slice(0, 4);
  const params = { divisionId: division?.id, from: `${year}-01-01`, to: `${year}-12-31`, groupBy: "project", pageSize: 5 };
  const q = useQuery({ queryKey: ["profit", "home", params], queryFn: () => api<ProfitResult>(`/reports/profit${qs(params)}`) });
  const d = q.data;
  if (!d || d.total === 0) return null;
  return (
    <Card data-testid="profit-card">
      <CardHeader
        icon={<TrendingUp />}
        title={`Profit ${year} (QAR)`}
        actions={
          <Link to="/reports" className="text-sm text-info hover:underline">
            Open report
          </Link>
        }
      />
      <div className="grid grid-cols-3 gap-2 px-4 pb-3">
        <Kpi label="Revenue" value={formatMoney(d.totals.revenue)} />
        <Kpi label="Cost" value={formatMoney(d.totals.cost)} />
        <Kpi label={`Profit · ${margin(d.totals.marginBp)}`} value={signed(d.totals.profit)} />
      </div>
      <p className="border-t border-line-soft px-4 pt-2 text-xs font-semibold text-ink-2">Lowest profit</p>
      <ul className="divide-y divide-line-soft px-4 pb-1">
        {d.rows.map((r) => (
          <li key={r.id}>
            <Link to={`/projects/${r.id}`} className="flex items-center gap-3 py-2 hover:underline">
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium text-info">{r.label}</span>
                {r.clientName && <span className="text-muted"> · {r.clientName}</span>}
              </span>
              <span className="text-xs text-muted">{margin(r.marginBp)}</span>
              <span className="num w-28 text-end font-medium">{signed(r.profit)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}
