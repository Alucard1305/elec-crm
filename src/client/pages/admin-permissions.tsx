import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { MODULES, SUPER_ADMIN_ONLY, type PermissionLevel } from "@shared/modules";
import type { UserAdminRow } from "@shared/types";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";

const AREAS = MODULES.filter((m) => !SUPER_ADMIN_ONLY.has(m.key));
const LEVELS: [PermissionLevel, string][] = [
  ["edit", "Can edit"],
  ["view", "View only"],
  ["none", "Hidden"],
];

/**
 * Admin › User access › Permissions: what one person may see or change, per tab and division.
 * Shared lists (clients, products, suppliers) have one level for every division.
 */
export function PermissionsDialog({ user, onClose }: { user: UserAdminRow; onClose: () => void }) {
  const { divisions } = useSession();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["user-permissions", user.id],
    queryFn: () => api<{ rows: { module: string; divisionId: number; level: PermissionLevel }[] }>(`/admin/users/${user.id}/permissions`),
    gcTime: 0,
  });
  const [edits, setEdits] = useState<Record<string, PermissionLevel>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const stored = new Map((q.data?.rows ?? []).map((r) => [`${r.module}:${r.divisionId}`, r.level]));
  const level = (m: string, d: number): PermissionLevel => edits[`${m}:${d}`] ?? stored.get(`${m}:${d}`) ?? "edit";
  const set = (m: string, ds: number[], v: PermissionLevel) => setEdits((e) => ({ ...e, ...Object.fromEntries(ds.map((d) => [`${m}:${d}`, v])) }));

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const rows = AREAS.flatMap((m) => divisions.map((d) => ({ module: m.key, divisionId: d.id, level: level(m.key, d.id) })));
      await api(`/admin/users/${user.id}/permissions`, { method: "PUT", json: { rows } });
      await qc.invalidateQueries({ queryKey: ["user-permissions", user.id] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const allIds = divisions.map((d) => d.id);
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`Permissions of ${user.name ?? user.email}`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} disabled={saving || q.isLoading} data-testid="permissions-save">
            {saving ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      {user.isSuperAdmin && <p className="mb-3 rounded border border-line bg-canvas px-3 py-2">Super Admins can do everything; these settings apply only if the role changes to User.</p>}
      <p className="mb-3 text-muted">“Hidden” removes the tab; a company with every tab hidden leaves the person’s company list. Approvers are chosen in Admin › Approvers and VAT.</p>
      {q.isLoading ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                <th className="h-8 px-2 text-start font-semibold">Tab</th>
                {divisions.map((d) => (
                  <th key={d.id} className="px-2 text-start font-semibold">
                    {d.name}
                    {/* One click hides a whole company (#779); it then leaves the person's company list. */}
                    <button type="button" className="ms-2 text-xs font-normal text-info underline" onClick={() => AREAS.filter((m) => m.perDivision).forEach((m) => set(m.key, [d.id], "none"))}>
                      Hide all
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {AREAS.map((m) => (
                <tr key={m.key} className="border-b border-line-soft">
                  <th scope="row" className="h-10 px-2 text-start font-medium">
                    {m.label}
                  </th>
                  {m.perDivision ? (
                    divisions.map((d) => (
                      <td key={d.id} className="px-2">
                        <LevelSelect label={`${m.label} in ${d.name}`} value={level(m.key, d.id)} onChange={(v) => set(m.key, [d.id], v)} />
                      </td>
                    ))
                  ) : (
                    <td colSpan={divisions.length} className="px-2">
                      <LevelSelect label={`${m.label} (all divisions)`} value={level(m.key, allIds[0]!)} onChange={(v) => set(m.key, allIds, v)} />
                      <span className="ms-2 text-xs text-muted">shared by all divisions</span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="mt-2">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

function LevelSelect({ label, value, onChange }: { label: string; value: PermissionLevel; onChange: (v: PermissionLevel) => void }) {
  return (
    <Select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as PermissionLevel)} className={`w-32 ${value === "none" ? "text-muted" : value === "view" ? "text-warning" : ""}`}>
      {LEVELS.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </Select>
  );
}
