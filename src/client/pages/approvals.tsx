import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Inbox, X } from "lucide-react";
import { SALES_DOCS, docLabel, isSalesDocType } from "@shared/documents";
import { formatAppDate, formatAppDateTime, formatMoney } from "@shared/format";
import { api } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/form";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";

interface PendingRow {
  docType: string;
  id: number;
  number: string | null;
  revision: number;
  docDate: string;
  currency: string | null;
  total: number | null;
  submittedAt: number | null;
  submittedBy: string | null;
  clientCode: string | null;
  clientName: string;
  projectCode: string | null;
  projectName: string | null;
  divisionName: string;
}

const OTHER: Record<string, { label: string; path: string }> = {
  payment: { label: "Payment", path: "/payments" },
  expense: { label: "Expense", path: "/expenses" },
  salary_run: { label: "Salaries", path: "/salary-runs" },
  letter: { label: "Letter", path: "/letters" },
};
const typeLabel = (t: string) => (isSalesDocType(t) ? SALES_DOCS[t].label : (OTHER[t]?.label ?? t));
const hrefOf = (r: PendingRow) => (isSalesDocType(r.docType) ? `${SALES_DOCS[r.docType].path}/${r.id}` : `${OTHER[r.docType]?.path ?? `/${r.docType}s`}/${r.id}`);
const apiOf = (r: PendingRow) => (isSalesDocType(r.docType) ? `/docs/${r.docType}/${r.id}/action` : `${OTHER[r.docType]?.path ?? `/${r.docType}s`}/${r.id}/action`);

/** One card per document: big Yes / No buttons, usable on a phone (SPEC §5). */
function PendingCard({ r, onDone }: { r: PendingRow; onDone: () => void }) {
  const [rejecting, setRejecting] = useState(false);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const decide = async (action: "approve" | "reject") => {
    setBusy(true);
    setError(null);
    try {
      await api(apiOf(r), { method: "POST", json: { action, comment: comment.trim() || null } });
      onDone();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <li className="py-3" data-testid={`pending-${r.docType}-${r.id}`}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <Link to={hrefOf(r)} className="font-semibold text-info hover:underline">
            {typeLabel(r.docType)} {docLabel(r)}
          </Link>
          <p className="truncate">
            {r.clientCode ? `${r.clientCode} · ` : ""}
            {r.clientName}
          </p>
          <p className="truncate text-sm text-muted">
            {r.projectCode ? `${r.projectCode} - ${r.projectName} · ` : ""}
            {r.divisionName} · {formatAppDate(r.docDate)}
          </p>
          <p className="text-xs text-muted">
            Submitted by {r.submittedBy ?? "—"} {r.submittedAt ? `· ${formatAppDateTime(r.submittedAt)}` : ""}
          </p>
        </div>
        {r.total !== null && (
          <p className="text-lg font-semibold whitespace-nowrap tabular-nums">
            {r.currency} {formatMoney(r.total)}
          </p>
        )}
      </div>
      {rejecting ? (
        <div className="mt-2 space-y-2">
          <Textarea value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Why is it rejected?" aria-label="Reason for rejecting" autoFocus />
          <div className="flex gap-2">
            <Button onClick={() => setRejecting(false)}>Back</Button>
            <Button variant="danger" disabled={busy || !comment.trim()} onClick={() => void decide("reject")} className="flex-1 sm:flex-none">
              <X /> Reject
            </Button>
          </div>
        </div>
      ) : (
        <div className="mt-2 flex gap-2">
          <Button variant="brand" disabled={busy} onClick={() => void decide("approve")} className="h-10 flex-1 sm:flex-none" data-testid="pending-approve">
            <Check /> Yes, approve
          </Button>
          <Button disabled={busy} onClick={() => setRejecting(true)} className="h-10 flex-1 sm:flex-none">
            <X /> No, reject
          </Button>
        </div>
      )}
      {error && (
        <div className="mt-2">
          <ErrorBox message={error} />
        </div>
      )}
    </li>
  );
}

export function ApprovalsPage() {
  return <PendingApprovalsCard className="mx-auto max-w-3xl" />;
}

/** "Pending my approval" list, used by the Approvals page and the dashboard. */
export function PendingApprovalsCard({ className, limit }: { className?: string; limit?: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["approvals"], queryFn: () => api<{ rows: PendingRow[] }>("/approvals") });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ["approvals"] });
    void qc.invalidateQueries({ queryKey: ["notifications-count"] });
    void qc.invalidateQueries({ queryKey: ["doc"] });
    void qc.invalidateQueries({ queryKey: ["dashboard"] });
  };
  const rows = q.data?.rows ?? [];
  const shown = limit ? rows.slice(0, limit) : rows;
  return (
    <Card className={className} data-testid="pending-approvals">
      <CardHeader icon={<Inbox />} title="Pending my approval" count={rows.length} />
      {q.isLoading ? (
        <Spinner />
      ) : q.isError ? (
        <ErrorState message="The approvals could not be loaded." onRetry={() => q.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState title="Nothing to approve" body="Documents submitted for approval in your divisions appear here." />
      ) : (
        <ul className="divide-y divide-line-soft px-4">
          {shown.map((r) => (
            <PendingCard key={`${r.docType}-${r.id}`} r={r} onDone={refresh} />
          ))}
          {shown.length < rows.length && (
            <li className="py-2">
              <Link to="/approvals" className="text-info hover:underline">
                See all {rows.length}
              </Link>
            </li>
          )}
        </ul>
      )}
    </Card>
  );
}
