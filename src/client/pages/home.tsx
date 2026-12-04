import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Banknote, Clock, FileWarning, Landmark, Search, Wallet } from "lucide-react";
import { formatMoney, formatNumber } from "@shared/format";
import { api, ApiError, qs } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Spinner } from "@/components/ui/states";

interface Summary {
  projectsByDivision: { divisionId: number; total: number; open: number }[];
  banks: { id: number; divisionId: number; divisionName: string; kind: string; bankName: string; accountName: string; currency: string; balance: number }[];
  totalCashQar: number;
  activeClients: number;
}

function ClientCodeJump() {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    try {
      const r = await api<{ id: number }>(`/clients/by-code/${encodeURIComponent(code.trim())}`);
      navigate(`/clients/${r.id}`);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? `No client has the code ${code.trim()}.` : "The search did not work. Try again.");
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-1">
      <label htmlFor="client-code" className="text-sm font-medium">
        Open a client by code
      </label>
      <div className="flex gap-2">
        <Input
          id="client-code"
          inputMode="numeric"
          placeholder="e.g. 10357"
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError(null);
          }}
          className="h-9 w-40 text-base"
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
    </form>
  );
}

/** A dashboard widget whose data arrives with a later phase. */
function UpcomingWidget({ icon, title, body }: { icon: React.ReactNode; title: string; body: string }) {
  return (
    <Card>
      <CardHeader icon={icon} title={title} />
      <p className="px-4 pb-4 text-muted">{body}</p>
    </Card>
  );
}

export function HomePage() {
  const { user, division, divisions, setDivisionSlug } = useSession();
  const summary = useQuery({ queryKey: ["home-summary", division?.id], queryFn: () => api<Summary>(`/home/summary${qs({ divisionId: division?.id })}`) });
  const firstName = (user.name ?? "").split(" ")[0];
  const banks = summary.data?.banks ?? [];
  const totalQar = summary.data?.totalCashQar ?? 0;

  return (
    <div className="space-y-3">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-end gap-4 p-4">
          <div className="min-w-0 flex-1">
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
                    <span className="block truncate font-semibold group-hover:underline">{d.name}</span>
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
          <UpcomingWidget icon={<FileWarning />} title="Unpaid invoices" body="Outstanding balances, overdue days and the invoiced-vs-collected chart appear here once invoices are built in Phase 2." />
          <UpcomingWidget icon={<Clock />} title="Uncompleted estimates" body="Open estimates with their value and age appear here in Phase 2." />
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
                        <span className="block truncate">{b.bankName}</span>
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
                <p className="border-t border-line-soft px-4 py-2 text-xs text-muted">Demo opening balances. Payments and expenses will move these from Phase 2.</p>
              </>
            )}
          </Card>
          <Card className="p-4">
            <p className="text-xs text-muted">Active clients (shared by all divisions)</p>
            <p className="text-2xl font-semibold">{formatNumber(summary.data?.activeClients ?? 0)}</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
