import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, Trash2 } from "lucide-react";
import { CLIENT_FIELDS, CONTACT_FIELDS, type FieldDef } from "@shared/entities";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Modal } from "@/components/ui/modal";
import { control, Input } from "@/components/ui/form";
import { cn } from "@/lib/cn";
import { EntityFormDialog, ErrorBox } from "@/components/record/entity-form";
import { t } from "@/lib/i18n";
import { useSession } from "@/lib/session";

export type ClientRow = Record<string, string | number | null> & { id: number; code: string; name: string; status: string };

/** Urban Capital (Dad #850/#852): "Tenant" labels, no division ticks; new tenants belong to Urban Capital. */
function useClientForm() {
  const { division } = useSession();
  const uc = division?.slug === "urban-capital";
  const fields = uc
    ? CLIENT_FIELDS.map((f) => (f.key === "code" ? { ...f, label: "Tenant code" } : f))
    : CLIENT_FIELDS.filter((f) => f.key !== "rentPeriod"); // Dad #1397: tenants only
  return { uc, party: uc ? "tenant" : "client", fields, ucId: uc ? String(division!.id) : null };
}

// Dad #1224, #1230: six narrow columns so the whole form fits the first screen. Name takes two thirds,
// everything else half of the old width; Client code and Type sit beside the Name. Payment terms keeps room for its List button.
// Dad #1327: Address ends where Name ends (Currency keeps its column). Dad #1339: Division as wide as CR + Tax number above it.
// Dad #1364: Attention of beside Division, as wide as Payment terms.
// Dad #1384: City, Phone, Email and Market segment half as long again (12 columns, 3 each); PO Box and Website move to the Division line.
const CLIENT_GRID =
  "lg:grid-cols-12 lg:[&>*]:col-span-2 lg:[&>[data-wide]]:col-span-12 lg:[&>:has(#client-name)]:col-span-8 lg:[&>:has(#client-address)]:col-span-6 " +
  "lg:[&>:has(#client-currency)]:col-start-11 lg:[&>:has(:is(#client-paymentTerms,#client-divisionIds,#client-attentionOf))]:col-span-4 " +
  "lg:[&>:has(:is(#client-city,#client-phone,#client-email,#client-industry))]:col-span-3";

/** Dad #1384: PO Box and Website after Division and Attention of, Notes last. */
const DIVISION_LINE = ["poBox", "website"];
const rowOrder = (fs: FieldDef[]) => [
  ...fs.filter((f) => !DIVISION_LINE.includes(f.key) && f.key !== "notes"),
  ...fs.filter((f) => DIVISION_LINE.includes(f.key)),
  ...fs.filter((f) => f.key === "notes"),
];

/** Dad #1349: the tenant's ID (stored on their leases, #1341), in the free column under Tenant code. Edit card only: a new tenant has no lease yet. */
const TENANT_ID_FIELD: FieldDef = { key: "idNumber", col: "id_number", label: "ID", kind: "text", max: 40 };

/**
 * Dad #1327, #1351: Division is a menu of ticks, a client can work with several divisions. The ticks are the client's own
 * divisions (client_divisions, #706), which decide who sees it (#779). Divisions of its projects show ticked and locked;
 * divisions this user cannot see are not listed and stay as they are.
 */
function DivisionPicker({ value, set, locked }: { value: string; set: (v: string) => void; locked: number[] }) {
  const { divisions: menu } = useSession(); // Elec Qatar is the group company and a division too
  const ids = value ? value.split(",").map(Number) : [];
  const on = (id: number) => ids.includes(id) || locked.includes(id);
  const names = menu.filter((d) => on(d.id)).map((d) => d.name).join(", ");
  return (
    <Popover.Root>
      <Popover.Trigger id="client-divisionIds" className={cn(control, "flex h-8 items-center gap-1 text-start")} title={names} data-testid="client-divisions">
        <span className="min-w-0 flex-1 truncate">{names || "—"}</span>
        <ChevronDown className="size-4 shrink-0 text-muted" aria-hidden />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={4} className="z-50 space-y-1 rounded-[var(--radius-card)] bg-card p-2 shadow-[var(--shadow-pop)]">
          {menu.map((d) => (
            <label key={d.id} className="flex items-center gap-2 rounded px-2 py-1 text-sm hover:bg-hover" title={locked.includes(d.id) ? "It has projects in this division" : undefined}>
              <input
                type="checkbox"
                checked={on(d.id)}
                disabled={locked.includes(d.id)}
                onChange={(e) => set((e.target.checked ? [...ids, d.id] : ids.filter((x) => x !== d.id)).join(","))}
                data-testid={`client-division-${d.slug}`}
              />
              {d.name}
            </label>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * inline: the client page's Details card, always editable (Dad #1010).
 * divisionIds: the client's own divisions; projectDivisionIds: those of its projects (always ticked).
 */
export function ClientEditDialog({ client: c, onClose, inline, divisionIds, projectDivisionIds = [] }: { client: ClientRow; onClose: () => void; inline?: boolean; divisionIds?: number[]; projectDivisionIds?: number[] }) {
  const qc = useQueryClient();
  // Client code is always editable (Dad #1128); with projects, saving a new code renumbers them (#704).
  const form = useClientForm();
  // Dad #1171: Division after Status (Dad #1327: under Client code by the grid).
  const showDivision = divisionIds !== undefined && !form.uc;
  const fields = showDivision
    ? form.fields.flatMap((f) => (f.key === "status" ? [f, { key: "divisionIds", col: "division_ids", label: "Division", kind: "text" } as FieldDef] : [f]))
    : form.uc
      ? form.fields.flatMap((f) => (f.key === "address" ? [f, TENANT_ID_FIELD] : [f]))
      : form.fields;
  return (
    <EntityFormDialog
      title={inline ? "Details" : `Edit ${c.code} · ${c.name}`}
      inline={inline}
      gridClassName={CLIENT_GRID}
      fields={rowOrder(fields)}
      initial={showDivision ? { ...c, division_ids: divisionIds.join(",") } : c}
      custom={showDivision ? { divisionIds: (v, set) => <DivisionPicker value={v} set={set} locked={projectDivisionIds} /> } : undefined}
      idPrefix="client"
      // No note under Client code (Dad #1105, #1230); a new code still renumbers its projects (#704).
      hints={{ code: "" }}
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
      fields={rowOrder(form.fields)}
      initial={{ code: next.data?.code ?? "" }}
      gridClassName={CLIENT_GRID}
      idPrefix="client"
      submitLabel={`Create ${form.party}`}
      hints={{ code: "" }}
      // Dad #1382: a new client's name in capitals as it is typed (tenants keep their own spelling).
      custom={form.uc ? undefined : { name: (v, set) => <Input id="client-name" data-testid="client-name" value={v} onChange={(e) => set(e.target.value.toUpperCase())} /> }}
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
  // Dad #1395: in a list row just the red word, like the Suppliers and Projects lists (#1201).
  const button = inRow ? (
    <Button variant="link" size="sm" className="font-semibold text-danger" onClick={() => setOpen(true)} data-testid="client-delete">
      DELETE
    </Button>
  ) : (
    <Button variant="danger" onClick={() => setOpen(true)} data-testid="client-delete">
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
