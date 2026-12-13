import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { CLIENT_FIELDS, CONTACT_FIELDS, type FieldDef } from "@shared/entities";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { EntityFormDialog, ErrorBox } from "@/components/record/entity-form";
import { t } from "@/lib/i18n";
import { useSession } from "@/lib/session";

export type ClientRow = Record<string, string | number | null> & { id: number; code: string; name: string; status: string };

/** Edit every client field in one form (Salesforce-style edit modal). */
/** Division checkboxes (#706): divisions set by hand, stored as "1,3" in the form. */
const DIVISIONS_FIELD: FieldDef = { key: "divisionIds", col: "division_ids", label: "Division", kind: "text", hint: "The divisions of its projects always show too." };
const withDivisions = (fields: FieldDef[]) => fields.flatMap((f) => (f.key === "country" ? [f, DIVISIONS_FIELD] : [f]));

function DivisionChecks({ value, set }: { value: string; set: (v: string) => void }) {
  const { divisions } = useSession();
  const ids = value ? value.split(",") : [];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 py-1" data-testid="client-divisions">
      {divisions.map((d) => (
        <label key={d.id} className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={ids.includes(String(d.id))}
            onChange={(e) => set((e.target.checked ? [...ids, String(d.id)] : ids.filter((x) => x !== String(d.id))).join(","))}
          />
          {d.name}
        </label>
      ))}
    </div>
  );
}
const divisionsCustom = { divisionIds: (value: string, set: (v: string) => void) => <DivisionChecks value={value} set={set} /> };

/** Urban Capital (Dad #850/#852): "Tenant" labels, no division ticks; new tenants belong to Urban Capital. */
function useClientForm() {
  const { division } = useSession();
  const uc = division?.slug === "urban-capital";
  const fields = uc
    ? CLIENT_FIELDS.map((f) => (f.key === "code" ? { ...f, label: "Tenant code" } : f))
    : withDivisions(CLIENT_FIELDS);
  return { uc, party: uc ? "tenant" : "client", fields, ucId: uc ? String(division!.id) : null };
}

/** inline: the client page's Details card, always editable (Dad #1010). */
export function ClientEditDialog({ client: c, hasProjects, divisionIds, onClose, inline }: { client: ClientRow; hasProjects: boolean; divisionIds: number[]; onClose: () => void; inline?: boolean }) {
  const qc = useQueryClient();
  // A prospect (EST-…) keeps its code editable: saving a real code renumbers its projects (#704).
  const lockCode = hasProjects && !String(c.code).startsWith("EST-");
  const form = useClientForm();
  return (
    <EntityFormDialog
      title={inline ? "Details" : `Edit ${c.code} · ${c.name}`}
      inline={inline}
      // Short fields three per row (Dad #1019).
      gridClassName="lg:grid-cols-3 lg:[&>[data-wide]]:col-span-3"
      fields={form.fields}
      initial={{ ...c, divisionIds: divisionIds.join(",") }}
      custom={divisionsCustom}
      idPrefix="client"
      disabled={{ code: lockCode }}
      hints={lockCode ? { code: "Locked: project codes start with it." } : hasProjects ? { code: "Prospect: a new code renumbers its projects." } : {}}
      onSubmit={async (json) => {
        await api(`/clients/${c.id}`, { method: "PUT", json });
        await qc.invalidateQueries({ queryKey: ["client", String(c.id)] });
        await qc.invalidateQueries({ queryKey: ["clients"] });
      }}
      onClose={onClose}
    />
  );
}

/** New client form; suggests the next free client code. */
export function NewClientDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const next = useQuery({ queryKey: ["clients-next-code"], queryFn: () => api<{ code: string }>("/clients/next-code"), staleTime: 0 });
  const form = useClientForm();
  if (next.isLoading) return null;
  return (
    <EntityFormDialog
      title={`New ${form.party}`}
      fields={form.fields}
      custom={divisionsCustom}
      initial={{ code: next.data?.code ?? "" }}
      idPrefix="client"
      submitLabel={`Create ${form.party}`}
      hints={{ code: "Suggested: the next free code. You can change it." }}
      onSubmit={async (json) => {
        const r = await api<{ id: number }>("/clients", { method: "POST", json: form.ucId ? { ...json, divisionIds: form.ucId } : json });
        await qc.invalidateQueries({ queryKey: ["clients"] });
        navigate(`/clients/${r.id}`);
      }}
      onClose={onClose}
    />
  );
}

export interface ContactRow {
  id: number;
  title: string | null;
  name: string;
  role: string | null;
  phone: string | null;
  mobile?: string | null;
  email: string | null;
  isPrimary: number;
}

/** Add or edit one contact of a client; editing also offers Remove. */
export function ContactDialog({
  base,
  queryKey,
  fields = CONTACT_FIELDS,
  contact,
  onClose,
}: {
  /** e.g. "/clients/12" or "/suppliers/3" */
  base: string;
  queryKey: unknown[];
  fields?: FieldDef[];
  contact: ContactRow | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey });
  const [confirming, setConfirming] = useState(false);
  if (confirming && contact) {
    return (
      <Modal
        open
        onOpenChange={(v) => !v && onClose()}
        title={`Remove ${contact.name}?`}
        footer={
          <>
            <Button onClick={() => setConfirming(false)}>{t("form.cancel")}</Button>
            <Button
              variant="danger"
              onClick={async () => {
                await api(`${base}/contacts/${contact.id}`, { method: "DELETE" });
                await refresh();
                onClose();
              }}
            >
              Remove
            </Button>
          </>
        }
      >
        <p>The contact is removed from this client. It stays in the history.</p>
      </Modal>
    );
  }
  return (
    <EntityFormDialog
      title={contact ? `Edit contact ${contact.name}` : "New contact"}
      fields={fields}
      initial={contact ? { ...contact, isPrimary: Boolean(contact.isPrimary) } : null}
      idPrefix="contact"
      before={
        contact ? (
          <div className="flex justify-end">
            <Button size="sm" variant="ghost" className="text-danger" onClick={() => setConfirming(true)}>
              <Trash2 /> Remove contact
            </Button>
          </div>
        ) : undefined
      }
      onSubmit={async (json) => {
        await api(contact ? `${base}/contacts/${contact.id}` : `${base}/contacts`, { method: contact ? "PUT" : "POST", json });
        await refresh();
      }}
      onClose={onClose}
    />
  );
}

/** Bottom of the client page: Delete (moves the client to the bin; Super Admin only). */
export function ClientDeleteCard({ client: c, projectCount, base = "/clients", listPath = "/clients", noun = "client", queryKey = "clients", inRow = false }: { client: Pick<ClientRow, "id" | "code" | "name">; projectCount: number; base?: string; listPath?: string; noun?: string; queryKey?: string; inRow?: boolean }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const del = useMutation({
    mutationFn: () => api(`${base}/${c.id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [queryKey] });
      if (inRow) setOpen(false);
      else navigate(listPath);
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Deleting failed. Try again."),
  });
  const button = (
    <Button variant="danger" size={inRow ? "sm" : undefined} onClick={() => setOpen(true)} data-testid="client-delete">
      <Trash2 /> DELETE
    </Button>
  );
  const modal = open && (
        <Modal
          open
          onOpenChange={setOpen}
          title={`Delete ${c.code} · ${c.name}?`}
          footer={
            <>
              <Button onClick={() => setOpen(false)}>{t("form.cancel")}</Button>
              <Button variant="danger" onClick={() => del.mutate()} disabled={del.isPending} data-testid="client-delete-confirm">
                {del.isPending ? "Deleting…" : "Yes, delete"}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <p>
              The {noun} will no longer appear in lists or in search
              {projectCount > 0 ? `. Its ${projectCount} ${projectCount === 1 ? "project stays" : "projects stay"} in the records.` : "."}
            </p>
            <ErrorBox message={error} />
          </div>
        </Modal>
      );
  // In a list row the clicks (also inside the dialog) must not open the record.
  if (inRow) return <span onClick={(e) => e.stopPropagation()}>{button}{modal}</span>;
  return (
    <Card className="flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Delete this {noun}</p>
        <p className="text-muted">It disappears from lists and search. Its history is kept.</p>
      </div>
      {button}
      {modal}
    </Card>
  );
}

/** Dad #821: Super Admin only tick. A ticked client or supplier, with its projects and documents, is hidden from everyone else. */
export function PrivateCard({ client: c, base = "/clients", noun = "client", queryKey = "client" }: { client: ClientRow; base?: string; noun?: string; queryKey?: string }) {
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const set = useMutation({
    mutationFn: (value: boolean) => api(`${base}/${c.id}/private`, { method: "PUT", json: { value } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: [queryKey, String(c.id)] }),
    onError: (e) => setError(e instanceof ApiError ? e.message : "Saving failed. Try again."),
  });
  return (
    <Card className="space-y-2 p-4">
      <label className="flex items-center gap-2 font-semibold">
        <input type="checkbox" checked={Boolean(c.super_admin_only)} disabled={set.isPending} onChange={(e) => set.mutate(e.target.checked)} data-testid="private-toggle" />
        Super Admin only
      </label>
      <p className="text-muted">When ticked, only a Super Admin sees this {noun}{noun === "client" ? ", its projects and its documents" : noun === "supplier" ? " and its expenses" : ""}. Admins and users do not.</p>
      <ErrorBox message={error} />
    </Card>
  );
}
