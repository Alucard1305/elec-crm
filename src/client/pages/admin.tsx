import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileSpreadsheet, Hash, History, Lock, Palette, Pencil, Plus, ShieldCheck } from "lucide-react";
import { DOC_TYPES, formatDocNumber, type DocType } from "@shared/numbering";
import { todayInQatar } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, Spinner } from "@/components/ui/states";
import { t } from "@/lib/i18n";
import { Link } from "react-router-dom";
import { ExchangeRatesCard } from "./admin-fx";
import { ApproversCard } from "./admin-approvers";
import { DivisionDialog, EmailTemplatesCard, ExportCard, SalaryRulesCard, SenderEmailsCard, TrackerSyncCard } from "./admin-settings";
import type { Division } from "@shared/types";

const DOC_LABELS: Record<(typeof DOC_TYPES)[number], string> = {
  estimate: "Estimate",
  client_po: "Client PO",
  invoice: "Invoice",
  delivery_note: "Delivery note",
  payment: "Payment receipt",
  rfq: "RFQ",
  supplier_po: "Supplier PO",
  expense: "Expense",
  letter: "Letter",
  salary_run: "Salary run",
};

interface SeqRow {
  id: number;
  divisionId: number;
  divisionName: string;
  docType: (typeof DOC_TYPES)[number];
  year: number;
  nextNumber: number;
  padding: number;
}

const seqSchema = z.object({
  divisionId: z.coerce.number().int().positive("Choose a division"),
  docType: z.enum(DOC_TYPES),
  year: z.coerce.number().int().min(2000, "Enter a 4-digit year").max(2999, "Enter a 4-digit year"),
  nextNumber: z.coerce.number({ invalid_type_error: "Enter a whole number" }).int("Enter a whole number").min(1, "Must be 1 or more"),
  padding: z.coerce.number().int().min(1).max(8),
});
type SeqForm = z.infer<typeof seqSchema>;

function SequenceForm({ open, onOpenChange }: { open: boolean; onOpenChange: (v: boolean) => void }) {
  const { divisions, division } = useSession();
  const qc = useQueryClient();
  const year = Number(todayInQatar().slice(0, 4));
  const form = useForm<SeqForm>({
    resolver: zodResolver(seqSchema),
    defaultValues: { divisionId: division?.id ?? divisions[0]?.id, docType: "estimate", year, nextNumber: 1, padding: 3 },
  });
  const save = useMutation({
    mutationFn: (v: SeqForm) => api("/admin/number-sequences", { method: "PUT", json: v }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["number-sequences"] });
      onOpenChange(false);
    },
    onError: (e) => form.setError("root", { message: e instanceof ApiError ? e.message : "Saving failed. Try again." }),
  });
  const v = form.watch();
  let preview = "";
  try {
    preview = formatDocNumber(Number(v.year), Number(v.nextNumber), Number(v.padding), v.docType as DocType);
  } catch {
    preview = "—";
  }
  const err = form.formState.errors;
  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Continue numbering"
      footer={
        <>
          <Button onClick={() => onOpenChange(false)}>{t("form.cancel")}</Button>
          <Button variant="brand" onClick={form.handleSubmit((vals) => save.mutate(vals))} disabled={save.isPending}>
            {save.isPending ? t("form.saving") : t("form.save")}
          </Button>
        </>
      }
    >
      <form onSubmit={form.handleSubmit((vals) => save.mutate(vals))} noValidate className="space-y-4">
        <p className="text-muted">Set the next number so the new system continues from the old one. Numbers already used can never be handed out again.</p>
        <FormGrid>
          <Field label="Division" htmlFor="divisionId" required error={err.divisionId?.message}>
            <Select id="divisionId" {...form.register("divisionId")}>
              {divisions.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Document type" htmlFor="docType" required>
            <Select id="docType" {...form.register("docType")}>
              {DOC_TYPES.map((d) => (
                <option key={d} value={d}>
                  {DOC_LABELS[d]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Year" htmlFor="year" required error={err.year?.message}>
            <Input id="year" inputMode="numeric" aria-invalid={!!err.year} {...form.register("year")} />
          </Field>
          <Field label="Next number" htmlFor="nextNumber" required error={err.nextNumber?.message} hint={`The next document will be ${preview}`}>
            <Input id="nextNumber" inputMode="numeric" aria-invalid={!!err.nextNumber} {...form.register("nextNumber")} />
          </Field>
          <Field label="Digits (padding)" htmlFor="padding" required hint="3 gives 26-001; 4 gives 26-0001">
            <Select id="padding" {...form.register("padding")}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </Field>
        </FormGrid>
        {err.root && (
          <p role="alert" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2 text-danger">
            {err.root.message}
          </p>
        )}
      </form>
    </Modal>
  );
}

export function AdminPage() {
  const { divisions, user } = useSession();
  const [open, setOpen] = useState(false);
  const [editingDiv, setEditingDiv] = useState<Division | null>(null);
  const seqs = useQuery({ queryKey: ["number-sequences"], queryFn: () => api<SeqRow[]>("/admin/number-sequences"), enabled: user.isSuperAdmin });

  if (!user.isSuperAdmin) return <EmptyState icon={<ShieldCheck />} title="Only the Group Super Admin can open Admin." />;

  return (
    <div className="space-y-3">
      <Card className="p-4">
        <p className="text-xs text-muted">Setup</p>
        <h1 className="text-xl font-semibold">Admin</h1>
        <p className="mt-1 max-w-2xl text-muted">User access and permissions, approvers, VAT, import, divisions, email senders and templates, salary rules, exchange rates, document numbering and the audit log.</p>
      </Card>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
      <Link to="/admin/users" className="block" data-testid="user-access-link">
        <Card className="flex items-center gap-3 p-4 hover:bg-hover">
          <span className="grid size-9 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-4"><Lock /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">User access</span>
            <span className="block text-muted">Who can log in, their roles, passwords and what each person may see or change.</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </Card>
      </Link>
      <Link to="/admin/import" className="block" data-testid="import-link">
        <Card className="flex items-center gap-3 p-4 hover:bg-hover">
          <span className="grid size-9 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-4"><FileSpreadsheet /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Import from FileMaker / Excel</span>
            <span className="block text-muted">Clients, suppliers, products, projects, past invoices and payments, employees and attendance from .xlsx or .csv files.</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </Card>
      </Link>
      <Link to="/admin/audit" className="block" data-testid="audit-link">
        <Card className="flex items-center gap-3 p-4 hover:bg-hover">
          <span className="grid size-9 shrink-0 place-items-center rounded bg-[var(--div-primary)] text-[var(--div-on-primary)] [&_svg]:size-4"><History /></span>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold">Audit log</span>
            <span className="block text-muted">Who changed what, and when.</span>
          </span>
          <ChevronRight className="size-4 text-muted" />
        </Card>
      </Link>
      </div>

      <ApproversCard />

      <Card>
        <CardHeader icon={<Palette />} title="Divisions" count={divisions.length} />
        <div className="grid grid-cols-1 gap-3 px-4 pb-4 sm:grid-cols-2 xl:grid-cols-4">
          {divisions.map((d) => (
            <div key={d.id} className="overflow-hidden rounded border border-line">
              <div className="grid h-20 place-items-center bg-white p-2">{d.logoKey && <img src={d.logoKey} alt={`${d.name} logo`} className="max-h-16 max-w-full object-contain" />}</div>
              <div className="space-y-1 border-t border-line-soft p-3">
                <p className="font-semibold">{d.legalName}</p>
                <p className="text-xs text-muted">{[d.address, d.city].filter(Boolean).join(", ")}</p>
                <p className="text-xs text-muted">{[d.phone, d.email, d.crNumber && `CR ${d.crNumber}`].filter(Boolean).join(" · ") || "Contact details to be added"}</p>
                <div className="flex items-center gap-2 pt-1 text-xs">
                  <span className="size-4 rounded-sm border border-line" style={{ background: d.primaryColor }} aria-hidden />
                  {d.primaryColor}
                  <span className="size-4 rounded-sm border border-line" style={{ background: d.accentColor }} aria-hidden />
                  {d.accentColor}
                  <Button size="sm" className="ms-auto" onClick={() => setEditingDiv(d)} aria-label={`Edit ${d.name}`} data-testid={`edit-division-${d.id}`}>
                    <Pencil /> Edit
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <CardHeader
          icon={<Hash />}
          title="Document numbering"
          count={seqs.data?.length}
          actions={
            <Button onClick={() => setOpen(true)} data-testid="new-sequence">
              <Plus /> Continue numbering
            </Button>
          }
        />
        <p className="px-4 pb-2 text-muted">Format YY-NNN per division, document type and year. Numbering restarts every January. A number is given when a document is first approved.</p>
        {seqs.isLoading ? (
          <Spinner />
        ) : !seqs.data?.length ? (
          <EmptyState title="No sequences yet" body="Each one is created automatically with the first approved document of the year." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-4 text-start font-semibold">Division</th>
                  <th className="px-3 text-start font-semibold">Document</th>
                  <th className="px-3 text-end font-semibold">Year</th>
                  <th className="px-3 text-end font-semibold">Next number</th>
                </tr>
              </thead>
              <tbody>
                {seqs.data.map((s) => (
                  <tr key={s.id} className="border-b border-line-soft">
                    <td className="h-9 px-4">{s.divisionName}</td>
                    <td className="px-3">{DOC_LABELS[s.docType] ?? s.docType}</td>
                    <td className="num px-3">{s.year}</td>
                    <td className="num px-3 font-medium">{formatDocNumber(s.year, s.nextNumber, s.padding, s.docType as DocType)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <SenderEmailsCard />
        <EmailTemplatesCard />
      </div>
      <SalaryRulesCard />
      <ExchangeRatesCard />
      <TrackerSyncCard />
      <ExportCard />
      {editingDiv && <DivisionDialog division={editingDiv} onClose={() => setEditingDiv(null)} />}
      {open && <SequenceForm open={open} onOpenChange={setOpen} />}
    </div>
  );
}
