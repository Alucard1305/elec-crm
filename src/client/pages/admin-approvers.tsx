import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { UserCheck } from "lucide-react";
import { api } from "@/lib/api";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/form";
import { Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";
import { parsePercent } from "@/components/doc/line-grid";

interface ApproversData {
  divisions: { id: number; name: string; approverIds: number[] }[];
  users: { id: number; name: string | null; email: string; isSuperAdmin: number }[];
  vatBp: number;
}

/** Approvers per division (SPEC §5) and the default VAT rate for new documents. */
export function ApproversCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["admin-approvers"], queryFn: () => api<ApproversData>("/admin/approvers") });
  const [error, setError] = useState<string | null>(null);
  const [vat, setVat] = useState<string | null>(null);
  if (q.isLoading || !q.data) return <Spinner />;
  const { divisions, users } = q.data;
  const toggle = async (divisionId: number, current: number[], userId: number) => {
    setError(null);
    const next = current.includes(userId) ? current.filter((u) => u !== userId) : [...current, userId];
    if (next.length > 4) return setError("Up to four approvers per division.");
    try {
      await api("/admin/approvers", { method: "PUT", json: { divisionId, userIds: next } });
      await qc.invalidateQueries({ queryKey: ["admin-approvers"] });
      await qc.invalidateQueries({ queryKey: ["me"] });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const saveVat = async () => {
    const bp = parsePercent(vat ?? "");
    if (bp === null) return setError("VAT must be a percentage, e.g. 5.");
    await api("/admin/vat", { method: "PUT", json: { vatBp: bp } });
    setVat(null);
    await qc.invalidateQueries({ queryKey: ["admin-approvers"] });
  };
  return (
    <Card>
      <CardHeader icon={<UserCheck />} title="Approvers and VAT" />
      <div className="space-y-3 px-4 pb-4">
        <p className="text-sm text-muted">
          Documents are approved by the division's approvers (either one is enough). When a division has none, the Super Admins approve. Super Admins can always approve.
        </p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[28rem] text-sm">
            <thead className="text-xs text-ink-2">
              <tr>
                <th className="py-1.5 text-start">Division</th>
                {users.map((u) => (
                  <th key={u.id} className="px-2 py-1.5 text-center font-medium">
                    {u.name ?? u.email}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {divisions.map((d) => (
                <tr key={d.id} className="border-t border-line-soft">
                  <td className="py-1.5">{d.name}</td>
                  {users.map((u) => (
                    <td key={u.id} className="px-2 py-1.5 text-center">
                      <input type="checkbox" className="size-4" checked={d.approverIds.includes(u.id)} onChange={() => void toggle(d.id, d.approverIds, u.id)} aria-label={`${u.name ?? u.email} approves ${d.name}`} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="block text-xs font-medium text-ink-2">Default VAT % for new estimates and invoices</span>
            <Input className="w-28 text-end" inputMode="decimal" value={vat ?? String(q.data.vatBp / 100)} onChange={(e) => setVat(e.target.value)} />
          </label>
          {vat !== null && (
            <Button variant="brand" onClick={() => void saveVat()}>
              Save VAT
            </Button>
          )}
          <p className="text-xs text-muted">At 0% the documents print “VAT IS NOT CONSIDERED IN THIS INVOICE”.</p>
        </div>
        <ErrorBox message={error} />
      </div>
    </Card>
  );
}
