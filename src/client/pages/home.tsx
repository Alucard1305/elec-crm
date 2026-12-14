import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useQuery } from "@tanstack/react-query";
import { Banknote, Clock, FileWarning, Landmark, Search, Wallet } from "lucide-react";
import { docLabel } from "@shared/documents";
import type { ClientListRow, Paged } from "@shared/types";
import { formatAppDate } from "@shared/format";
import { StatusPill } from "@/components/ui/status-pill";
import { PendingApprovalsCard } from "./approvals";
import { AmcRemindersCard } from "./amc";
import { ProfitDashboardCard } from "./reports";
import { formatMoney, formatNumber } from "@shared/format";
import { api, ApiError, qs } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Spinner } from "@/components/ui/states";

interface Summary {
  projectsByDivision: { divisionId: number; total: number; open: number }[];
  banks: { id: number; divisionId: number; divisionName: string; kind: string; bankName: string; shortName: string | null; accountName: string; currency: string; balance: number }[];
  totalCashQar: number;
  activeClients: number;
}

function ClientCodeJump() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [matches, setMatches] = useState<ClientListRow[]>([]);
  const navigate = useNavigate();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = code.trim();
    if (!text) return;
    setMatches([]);
    try {
      if (/^\d+$/.test(text)) {
        const r = await api<{ id: number }>(`/clients/by-code/${encodeURIComponent(text)}`);
        navigate(`/clients/${r.id}`);
        return;
      }
      // dad #480: a name opens the client when only one matches, else lists the matches
      const r = await api<Paged<ClientListRow>>(`/clients${qs({ q: text, pageSize: 8 })}`);
      const [only] = r.rows;
      if (r.rows.length === 1 && only) navigate(`/clients/${only.id}`);
      else if (r.rows.length === 0) setError(`No client matches "${text}".`);
      else setMatches(r.rows);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? `No client has the code ${text}.` : "The search did not work. Try again.");
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <label htmlFor="client-code" className="text-sm font-medium">
        Open a client by code or name
      </label>
      <div className="flex gap-2">
        <Input
          id="client-code"
          placeholder="e.g. 10357 or St Regis Hotel"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError(null);
            setMatches([]);
          }}
          className="h-9 w-56 text-base"
          aria-invalid={!!error}
          data-testid="client-code-input"
        />
        <Button variant="brand" type="submit" className="h-9">
          <Search /> Open
        </Button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {matches.length > 0 && (
        <ul className="text-sm" data-testid="client-matches">
          {matches.map((m) => (
            <li key={m.id}>
              <Link to={`/clients/${m.id}`} className="hover:underline">
                {m.code} · {m.name}
              </Link>
            </li>
          ))}
          {matches.length === 8 && <li className="text-xs text-muted">More match: type more of the name.</li>}
        </ul>
      )}
    </form>
  );
}

interface Dashboard {
  today: string;
  year: number;
  unpaid: {
    count: number;
    total: number;
    overdue: number;
    overdueCount: number;
    rows: { id: number; number: string | null; revision: number; docDate: string; dueDate: string | null; currency: string; total: number; balance: number; daysOverdue: number; clientId: number; clientCode: string; clientName: string; divisionName: string }[];
  };
  chart: { months: ChartPoint[]; years: ChartPoint[] };
  estimates: { count: number; total: number; rows: { id: number; number: string | null; revision: number; status: string; docDate: string; currency: string; total: number; subject: string | null; ageDays: number; clientCode: string; clientName: string }[] };
  pendingCheques: { id: number; number: string | null; chequeNumber: string | null; chequeDate: string | null; amount: number; currency: string; clientName: string; bankName: string }[];
}
interface ChartPoint {
  key: number;
  invoiced: number;
  collected: number;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SERIES = { invoiced: "#257de0", collected: "#f47230" };
const compact = (minor: number) => {
  const v = minor / 100;
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(1)}M`;
  if (Math.abs(v) >= 1_000) return `${Math.round(v / 1_000)}k`;
  return String(Math.round(v));
};

function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "danger" }) {
  return (
    <div className="min-w-0 rounded bg-canvas px-3 py-2">
      <p className="text-xs text-muted">{label}</p>
      <p className={`num text-start text-xl font-semibold ${tone === "danger" ? "text-danger" : ""}`}>{value}</p>
      {sub && <p className="text-xs text-muted">{sub}</p>}
    </div>
  );
}

function InvoicedChart({ data, mode }: { data: Dashboard["chart"]; mode: "month" | "year" }) {
  const rows = (mode === "month" ? data.months : data.years).map((r) => ({ label: mode === "month" ? MONTHS[r.key - 1] : String(r.key), invoiced: r.invoiced, collected: r.collected }));
  return (
    <div className="h-64 w-full" data-testid="invoiced-chart">
      <ResponsiveContainer>
        <BarChart data={rows} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barGap={2} barCategoryGap="25%">
          <CartesianGrid vertical={false} stroke="#ecebea" />
          <XAxis dataKey="label" tickLine={false} axisLine={{ stroke: "#d8d6d4" }} tick={{ fontSize: 12, fill: "#5c5c5c" }} />
          <YAxis tickFormatter={compact} tickLine={false} axisLine={false} tick={{ fontSize: 12, fill: "#5c5c5c" }} width={48} />
          <Tooltip
            cursor={{ fill: "rgba(0,0,0,0.04)" }}
            formatter={(v: number, name: string) => [`QAR ${formatMoney(v)}`, name === "invoiced" ? "Invoiced" : "Collected"]}
            contentStyle={{ borderRadius: 6, borderColor: "#d8d6d4", fontSize: 13 }}
          />
          <Legend formatter={(v: string) => <span className="text-sm text-ink">{v === "invoiced" ? "Invoiced" : "Collected"}</span>} iconType="square" iconSize={10} />
          <Bar dataKey="invoiced" fill={SERIES.invoiced} radius={[4, 4, 0, 0]} maxBarSize={28} />
          <Bar dataKey="collected" fill={SERIES.collected} radius={[4, 4, 0, 0]} maxBarSize={28} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function UnpaidInvoicesCard({ d }: { d: Dashboard }) {
  const [mode, setMode] = useState<"month" | "year">("month");
  const u = d.unpaid;
  return (
    <Card data-testid="unpaid-card">
      <CardHeader
        icon={<FileWarning />}
        title="Unpaid invoices"
        count={u.count}
        actions={
          <Link to="/invoices?view=unpaid" className="text-sm text-info hover:underline">
            See all
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-2 px-4 pb-3">
        <Kpi label="Outstanding (QAR)" value={formatMoney(u.total)} sub={`${u.count} invoice${u.count === 1 ? "" : "s"}`} />
        <Kpi label="Overdue (QAR)" value={formatMoney(u.overdue)} sub={`${u.overdueCount} invoice${u.overdueCount === 1 ? "" : "s"}`} tone={u.overdue > 0 ? "danger" : undefined} />
      </div>
      {u.rows.length === 0 ? (
        <p className="px-4 pb-3 text-muted">No unpaid invoices.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                <th className="h-8 px-4 text-start font-semibold">Client</th>
                <th className="px-3 text-start font-semibold">Invoice</th>
                <th className="px-3 text-start font-semibold">Due</th>
                <th className="px-3 text-end font-semibold">Days late</th>
                <th className="px-4 text-end font-semibold">Balance</th>
              </tr>
            </thead>
            <tbody>
              {u.rows.map((r) => (
                <tr key={r.id} className="border-b border-line-soft">
                  <td className="h-9 max-w-56 truncate px-4">
                    <Link to={`/clients/${r.clientId}`} className="hover:underline">
                      <span className="text-muted">{r.clientCode}</span> {r.clientName}
                    </Link>
                  </td>
                  <td className="px-3 whitespace-nowrap">
                    <Link to={`/invoices/${r.id}`} className="text-info hover:underline">
                      {docLabel(r)}
                    </Link>
                    <span className="block text-xs text-muted">{formatAppDate(r.docDate)}</span>
                  </td>
                  <td className="px-3 whitespace-nowrap">{r.dueDate ? formatAppDate(r.dueDate) : "—"}</td>
                  <td className={`num px-3 text-end ${r.daysOverdue > 0 ? "font-semibold text-danger" : "text-muted"}`}>{r.daysOverdue > 0 ? r.daysOverdue : "—"}</td>
                  <td className="num px-4 text-end font-medium">
                    {r.currency !== "QAR" && <span className="text-xs text-muted">{r.currency} </span>}
                    {formatMoney(r.balance)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 px-4 pt-3">
        <p className="text-sm font-semibold">Invoiced vs collected {mode === "month" ? d.year : "per year"} (QAR)</p>
        <div className="inline-flex rounded border border-line text-sm" role="group" aria-label="Chart period">
          {(["month", "year"] as const).map((m) => (
            <button key={m} type="button" onClick={() => setMode(m)} aria-pressed={mode === m} className={`px-3 py-1 ${mode === m ? "bg-[var(--div-primary)] text-[var(--div-on-primary)]" : "hover:bg-hover"}`}>
              {m === "month" ? "Per month" : "Per year"}
            </button>
          ))}
        </div>
      </div>
      <div className="px-2 pb-3">
        <InvoicedChart data={d.chart} mode={mode} />
      </div>
    </Card>
  );
}

function EstimatesCard({ d }: { d: Dashboard }) {
  const e = d.estimates;
  return (
    <Card data-testid="estimates-card">
      <CardHeader
        icon={<Clock />}
        title="Uncompleted estimates"
        count={e.count}
        actions={
          <Link to="/estimates?view=open" className="text-sm text-info hover:underline">
            See all
          </Link>
        }
      />
      <div className="grid grid-cols-2 gap-2 px-4 pb-3">
        <Kpi label="Open estimates" value={String(e.count)} />
        <Kpi label="Total value (QAR)" value={formatMoney(e.total)} />
      </div>
      {e.rows.length === 0 ? (
        <p className="px-4 pb-3 text-muted">No open estimates.</p>
      ) : (
        <ul className="divide-y divide-line-soft border-t border-line-soft px-4">
          {e.rows.map((r) => (
            <li key={r.id}>
              <Link to={`/estimates/${r.id}`} className="flex items-center gap-3 py-2 hover:underline">
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    <span className="font-medium text-info">{docLabel(r)}</span> · {r.clientName}
                  </span>
                  <span className="block truncate text-xs text-muted">
                    {r.subject ? `${r.subject} · ` : ""}
                    {r.ageDays} day{r.ageDays === 1 ? "" : "s"} old
                  </span>
                </span>
                <StatusPill status={r.status} />
                <span className="num w-28 text-end font-medium">
                  {r.currency !== "QAR" && <span className="text-xs text-muted">{r.currency} </span>}
                  {formatMoney(r.total)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

export function HomePage() {
  const { user, division, divisions, setDivisionSlug } = useSession();
  const summary = useQuery({ queryKey: ["home-summary", division?.id], queryFn: () => api<Summary>(`/home/summary${qs({ divisionId: division?.id })}`) });
  const dash = useQuery({ queryKey: ["dashboard", division?.id], queryFn: () => api<Dashboard>(`/home/dashboard${qs({ divisionId: division?.id })}`) });
  const firstName = (user.name ?? "").split(" ")[0];
  const banks = summary.data?.banks ?? [];
  const totalQar = summary.data?.totalCashQar ?? 0;

  return (
    <div className="space-y-3">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end gap-4 p-4">
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-sm text-muted">{division ? division.legalName : "Elec Qatar Group"}</p>
            <h1 className="text-2xl font-semibold">Good to see you{firstName ? `, ${firstName}` : ""}</h1>
          </div>
          <ClientCodeJump />
        </div>
        {!division && (
          <div className="grid grid-cols-2 border-t border-line-soft lg:grid-cols-4">
            {divisions.map((d) => {
              const p = summary.data?.projectsByDivision.find((x) => x.divisionId === d.id);
              return (
                <button
                  key={d.id}
                  onClick={() => setDivisionSlug(d.slug)}
                  className="group flex items-center gap-3 border-e border-b border-line-soft p-3 text-start last:border-e-0 hover:bg-hover lg:border-b-0"
                >
                  <span className="grid h-12 w-20 shrink-0 place-items-center rounded border border-line-soft bg-white p-1">
                    {d.logoKey && <img src={d.logoKey} alt="" className="max-h-10 max-w-full object-contain" />}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-lg leading-tight font-bold group-hover:underline">{d.name}</span>
                    <span className="block text-xs text-muted">{p ? `${p.open} open of ${p.total} projects` : "No projects yet"}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {dash.isLoading ? (
            <Card>
              <Spinner />
            </Card>
          ) : dash.data ? (
            <>
              <UnpaidInvoicesCard d={dash.data} />
              {division?.slug !== "urban-capital" && <EstimatesCard d={dash.data} />} {/* UC makes no estimates (Dad #866) */}
              <AmcRemindersCard />
              <ProfitDashboardCard />
            </>
          ) : (
            <Card className="p-4 text-muted">The dashboard could not be loaded.</Card>
          )}
        </div>
        <div className="space-y-3">
          <Card>
            <CardHeader icon={<Landmark />} title="Cash in each bank" count={banks.length} />
            {summary.isLoading ? (
              <Spinner />
            ) : (
              <>
                <div className="mx-4 mb-2 rounded bg-canvas px-3 py-2">
                  <p className="text-xs text-muted">{division ? `${division.name} total` : "Group total"} (QAR)</p>
                  <p className="num text-start text-2xl font-semibold">{formatMoney(totalQar)}</p>
                </div>
                <ul className="divide-y divide-line-soft px-4 pb-2">
                  {banks.map((b) => (
                    <li key={b.id} className="flex items-center gap-3 py-2">
                      <span className="text-muted [&_svg]:size-4">{b.kind === "cash" ? <Wallet /> : <Banknote />}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{b.shortName ? `${b.shortName} · ${b.bankName}` : b.bankName}</span>
                        <span className="block truncate text-xs text-muted">
                          {division ? b.accountName : `${b.divisionName} · ${b.accountName}`}
                        </span>
                      </span>
                      <span className="num">
                        <span className="text-xs text-muted">{b.currency} </span>
                        {formatMoney(b.balance)}
                      </span>
                    </li>
                  ))}
                </ul>
                {!!dash.data?.pendingCheques.length && (
                  <div className="border-t border-line-soft px-4 py-2" data-testid="pending-cheques">
                    <p className="text-xs font-semibold text-ink-2">Cheques waiting to clear</p>
                    <ul>
                      {dash.data.pendingCheques.map((c) => (
                        <li key={c.id} className="flex justify-between gap-2 py-1 text-sm">
                          <Link to={`/payments/${c.id}`} className="min-w-0 truncate text-info hover:underline">
                            {formatAppDate(c.chequeDate)} · {c.clientName}
                          </Link>
                          <span className="num">{formatMoney(c.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <Link to="/banks" className="block border-t border-line-soft px-4 py-2 text-sm text-info hover:underline">
                  Open banks and cash
                </Link>
              </>
            )}
          </Card>
          <PendingApprovalsCard limit={6} />
          <Card className="p-4">
            <p className="text-xs text-muted">Active clients (shared by all divisions)</p>
            <p className="text-2xl font-semibold">{formatNumber(summary.data?.activeClients ?? 0)}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
