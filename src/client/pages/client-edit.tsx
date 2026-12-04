import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Trash2 } from "lucide-react";
import { formatMoney, parseMoney } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { t } from "@/lib/i18n";

export type ClientRow = Record<string, string | number | null> & { id: number; code: string; name: string; status: string };

const str = (v: string | number | null | undefined) => (v === null || v === undefined ? "" : String(v));

function ErrorBox({ message }: { message: string | null }) {
  return message ? (
    <p role="alert" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2 text-danger">
      {message}
    </p>
  ) : null;
}

/** Edit every client field in one form (Salesforce-style edit modal). */
export function ClientEditDialog({ client: c, hasProjects, onClose }: { client: ClientRow; hasProjects: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    code: str(c.code), type: str(c.type) || "company", name: str(c.name), country: str(c.country), currency: str(c.currency),
    address: str(c.address), poBox: str(c.po_box), city: str(c.city), phone: str(c.phone), email: str(c.email), website: str(c.website),
    crNumber: str(c.cr_number), taxNumber: str(c.tax_number), paymentTerms: str(c.payment_terms),
    creditLimit: c.credit_limit === null || c.credit_limit === undefined ? "" : formatMoney(Number(c.credit_limit)),
    industry: str(c.industry), notes: str(c.notes), status: str(c.status),
  });
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => {
      const credit = f.creditLimit.trim() ? parseMoney(f.creditLimit) : null;
      if (f.creditLimit.trim() && credit === null) throw new ApiError(400, "Credit limit must be a number, e.g. 50,000.00");
      return api(`/clients/${c.id}`, { method: "PUT", json: { ...f, creditLimit: credit } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["client", String(c.id)] });
      qc.invalidateQueries({ queryKey: ["clients"] });
      onClose();
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Saving failed. Try again."),
  });
  return (
    <Modal
      open
      onOpenChange={(v) => !v && onClose()}
      title={`Edit ${c.code} · ${c.name}`}
      footer={
        <>
          <Button onClick={onClose}>{t("form.cancel")}</Button>
          <Button variant="brand" onClick={() => save.mutate()} disabled={save.isPending} data-testid="client-save">
            {save.isPending ? t("form.saving") : t("form.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <FormGrid>
          <Field label="Name" htmlFor="c-name" required wide>
            <Input id="c-name" value={f.name} onChange={set("name")} data-testid="client-name" />
          </Field>
          <Field label="Client code" htmlFor="c-code" required hint={hasProjects ? "Locked: project codes start with it." : "Must be unique across all divisions."}>
            <Input id="c-code" value={f.code} onChange={set("code")} disabled={hasProjects} inputMode="numeric" />
          </Field>
          <Field label="Type" htmlFor="c-type">
            <Select id="c-type" value={f.type} onChange={set("type")}>
              <option value="company">Company</option>
              <option value="individual">Individual</option>
            </Select>
          </Field>
          <Field label="Country" htmlFor="c-country" required>
            <Input id="c-country" value={f.country} onChange={set("country")} />
          </Field>
          <Field label="Default currency" htmlFor="c-cur" required>
            <Select id="c-cur" value={f.currency} onChange={set("currency")}>
              {["QAR", "EUR", "USD", "AED", "SAR", "GBP"].map((x) => (
                <option key={x}>{x}</option>
              ))}
              {!["QAR", "EUR", "USD", "AED", "SAR", "GBP"].includes(f.currency) && <option>{f.currency}</option>}
            </Select>
          </Field>
          <Field label="Address" htmlFor="c-addr" wide>
            <Input id="c-addr" value={f.address} onChange={set("address")} />
          </Field>
          <Field label="City" htmlFor="c-city">
            <Input id="c-city" value={f.city} onChange={set("city")} />
          </Field>
          <Field label="PO Box" htmlFor="c-po">
            <Input id="c-po" value={f.poBox} onChange={set("poBox")} />
          </Field>
          <Field label="Phone" htmlFor="c-phone">
            <Input id="c-phone" value={f.phone} onChange={set("phone")} type="tel" />
          </Field>
          <Field label="Email" htmlFor="c-email">
            <Input id="c-email" value={f.email} onChange={set("email")} type="email" />
          </Field>
          <Field label="Website" htmlFor="c-web">
            <Input id="c-web" value={f.website} onChange={set("website")} />
          </Field>
          <Field label="Industry" htmlFor="c-ind">
            <Input id="c-ind" value={f.industry} onChange={set("industry")} />
          </Field>
          <Field label="CR number" htmlFor="c-cr">
            <Input id="c-cr" value={f.crNumber} onChange={set("crNumber")} />
          </Field>
          <Field label="Tax number" htmlFor="c-tax">
            <Input id="c-tax" value={f.taxNumber} onChange={set("taxNumber")} />
          </Field>
          <Field label="Payment terms" htmlFor="c-terms">
            <Input id="c-terms" value={f.paymentTerms} onChange={set("paymentTerms")} placeholder="e.g. 30 DAYS" />
          </Field>
          <Field label={`Credit limit (${f.currency || "QAR"})`} htmlFor="c-credit">
            <Input id="c-credit" value={f.creditLimit} onChange={set("creditLimit")} inputMode="decimal" className="text-end" placeholder="0.00" />
          </Field>
          <Field label="Status" htmlFor="c-status">
            <Select id="c-status" value={f.status} onChange={set("status")}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
              <option value="archived">Archived</option>
            </Select>
          </Field>
          <Field label="Notes" htmlFor="c-notes" wide>
            <Textarea id="c-notes" value={f.notes} onChange={set("notes")} />
          </Field>
        </FormGrid>
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

/** Bottom of the client page: Delete (moves the client to the bin; Super Admin only). */
export function ClientDeleteCard({ client: c, projectCount }: { client: ClientRow; projectCount: number }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const del = useMutation({
    mutationFn: () => api(`/clients/${c.id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["clients"] });
      navigate("/clients");
    },
    onError: (e) => setError(e instanceof ApiError ? e.message : "Deleting failed. Try again."),
  });
  return (
    <Card className="flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">Delete this client</p>
        <p className="text-muted">It disappears from lists and search. Its history is kept.</p>
      </div>
      <Button variant="danger" onClick={() => setOpen(true)} data-testid="client-delete">
        <Trash2 /> DELETE
      </Button>
      {open && (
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
              The client will no longer appear in the client list or in search
              {projectCount > 0 ? `. Its ${projectCount} ${projectCount === 1 ? "project stays" : "projects stay"} in the records.` : "."}
            </p>
            <ErrorBox message={error} />
          </div>
        </Modal>
      )}
    </Card>
  );
}
