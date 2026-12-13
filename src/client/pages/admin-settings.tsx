/**
 * Admin cards added in Phase 4: division letterhead details, sender emails, email templates, salary rules,
 * and the audit log page.
 */
import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Calculator, Download, History, Mail, Pencil, RefreshCw, Star, Trash2, Plus } from "lucide-react";
import type { Division } from "@shared/types";
import { formatAppDateTime } from "@shared/format";
import { DEFAULT_SALARY_RULES, type SalaryRules } from "@shared/people";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";
import { loadChunk } from "@/lib/chunk";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Saving failed. Try again.");

// ---------------------------------------------------------------------------
// Division details
// ---------------------------------------------------------------------------

const DIV_FIELDS: [keyof Division | "vatNumber" | "footerText" | "defaultPaymentTerms", string, boolean?][] = [
  ["legalName", "Legal name", true],
  ["tagline", "Tagline"],
  ["activityLine", "Activity line (letterhead)"],
  ["address", "Address"],
  ["poBox", "PO Box"],
  ["city", "City"],
  ["phone", "Phone"],
  ["email", "Email"],
  ["website", "Website"],
  ["crNumber", "CR number"],
  ["vatNumber", "VAT number"],
  ["footerText", "Footer text"],
  ["defaultPaymentTerms", "Default payment terms"],
];

export function DivisionDialog({ division, onClose }: { division: Division; onClose: () => void }) {
  const qc = useQueryClient();
  const [v, setV] = useState<Record<string, string>>(() =>
    Object.fromEntries([...DIV_FIELDS.map(([k]) => [k, String((division as unknown as Record<string, unknown>)[k] ?? "")]), ["primaryColor", division.primaryColor], ["accentColor", division.accentColor]]),
  );
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await api(`/admin/divisions/${division.id}`, { method: "PUT", json: v });
      await qc.invalidateQueries({ queryKey: ["divisions"] });
      onClose();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={`${division.name}: letterhead details`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} data-testid="division-save">
            Save
          </Button>
        </>
      }
    >
      <p className="mb-3 text-muted">These appear on every PDF of the division. Logo and stamp files are changed by the developer.</p>
      <FormGrid>
        {DIV_FIELDS.map(([k, label, req]) => (
          <Field key={k} label={label} htmlFor={`div-${k}`} required={req}>
            <Input id={`div-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
          </Field>
        ))}
        {(["primaryColor", "accentColor"] as const).map((k) => (
          <Field key={k} label={k === "primaryColor" ? "Main colour" : "Accent colour"} htmlFor={`div-${k}`}>
            <span className="flex items-center gap-2">
              <input type="color" aria-label={`${k === "primaryColor" ? "Main" : "Accent"} colour picker`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value.toUpperCase() })} className="h-9 w-12 rounded border border-line" />
              <Input id={`div-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} className="w-32" />
            </span>
          </Field>
        ))}
      </FormGrid>
      <div className="mt-2">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Sender emails
// ---------------------------------------------------------------------------

interface Sender {
  id: number;
  divisionId: number;
  address: string;
  displayName: string;
  isDefault: number;
}

export function SenderEmailsCard() {
  const { divisions } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["sender-emails"], queryFn: () => api<{ rows: Sender[] }>("/admin/sender-emails") });
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await qc.invalidateQueries({ queryKey: ["sender-emails"] });
    } catch (e) {
      setError(errMsg(e));
    }
  };
  const rows = q.data?.rows ?? [];
  return (
    <Card>
      <CardHeader
        icon={<Mail />}
        title="Sender emails"
        count={rows.length}
        actions={
          <Button onClick={() => setAdding(true)} data-testid="add-sender">
            <Plus /> Add
          </Button>
        }
      />
      <p className="px-4 pb-2 text-muted">The address documents are emailed from, per division. Its domain must be verified in Resend first. Without one, the division's own email is used.</p>
      <div className="px-4">
        <ErrorBox message={error} />
      </div>
      {q.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <EmptyState title="No sender emails yet" />
      ) : (
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {rows.map((s) => (
            <li key={s.id} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {s.displayName} &lt;{s.address}&gt;
                </span>
                <span className="block text-xs text-muted">
                  {divisions.find((d) => d.id === s.divisionId)?.name}
                  {s.isDefault ? " · default" : ""}
                </span>
              </span>
              {!s.isDefault && (
                <Button size="sm" onClick={() => void run(() => api(`/admin/sender-emails/${s.id}/default`, { method: "POST" }))} aria-label={`Make ${s.address} the default`}>
                  <Star />
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => window.confirm(`Remove ${s.address}?`) && void run(() => api(`/admin/sender-emails/${s.id}`, { method: "DELETE" }))}
                aria-label={`Remove ${s.address}`}
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {adding && <SenderDialog onClose={() => setAdding(false)} />}
    </Card>
  );
}

function SenderDialog({ onClose }: { onClose: () => void }) {
  const { divisions, division } = useSession();
  const qc = useQueryClient();
  const [divisionId, setDivisionId] = useState(String(division?.id ?? divisions[0]?.id ?? ""));
  const [address, setAddress] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      await api("/admin/sender-emails", { method: "POST", json: { divisionId: Number(divisionId), address, displayName, isDefault: false } });
      await qc.invalidateQueries({ queryKey: ["sender-emails"] });
      onClose();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title="Add a sender email"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} data-testid="sender-save">
            Save
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Division" htmlFor="snd-div" required>
          <Select id="snd-div" value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Email address" htmlFor="snd-addr" required>
          <Input id="snd-addr" type="email" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="sales@eqtechnical.com" />
        </Field>
        <Field label="Name people see" htmlFor="snd-name" required>
          <Input id="snd-name" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="EQ Technical Sales" />
        </Field>
      </FormGrid>
      <div className="mt-2">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Email templates
// ---------------------------------------------------------------------------

const TEMPLATE_TYPES: [string, string][] = [
  ["estimate", "Estimate"],
  ["client_po", "Client PO"],
  ["invoice", "Invoice"],
  ["delivery_note", "Delivery note"],
  ["rfq", "RFQ"],
  ["supplier_po", "Supplier PO"],
  ["letter", "Letter"],
];

interface EmailTemplate {
  id: number;
  divisionId: number | null;
  docType: string;
  subject: string;
  body: string;
}

export function EmailTemplatesCard() {
  const { divisions } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["email-templates"], queryFn: () => api<{ rows: EmailTemplate[]; defaults: { subject: string; body: string } }>("/admin/email-templates") });
  const [editing, setEditing] = useState<Partial<EmailTemplate> | null>(null);
  const rows = q.data?.rows ?? [];
  const remove = async (t: EmailTemplate) => {
    if (!window.confirm("Remove this template? Emails go back to the standard text.")) return;
    await api(`/admin/email-templates/${t.id}`, { method: "DELETE" });
    await qc.invalidateQueries({ queryKey: ["email-templates"] });
  };
  return (
    <Card>
      <CardHeader
        icon={<Mail />}
        title="Email templates"
        count={rows.length}
        actions={
          <Button onClick={() => setEditing({ docType: "estimate", divisionId: null, subject: q.data?.defaults.subject ?? "", body: q.data?.defaults.body ?? "" })} data-testid="add-email-template">
            <Plus /> Add
          </Button>
        }
      />
      <p className="px-4 pb-2 text-muted">
        The text proposed when emailing a document. Without a template the standard text is used. You can use {"{contact}"}, {"{title}"}, {"{number}"}, {"{project}"}, {"{client}"}, {"{total}"},{" "}
        {"{currency}"}, {"{link}"}, {"{linkExpiry}"}, {"{sender}"} and {"{company}"}.
      </p>
      {q.isLoading ? (
        <Spinner />
      ) : !rows.length ? (
        <EmptyState title="Standard text for every document" />
      ) : (
        <ul className="divide-y divide-line-soft border-t border-line-soft">
          {rows.map((t) => (
            <li key={t.id} className="flex items-center gap-2 px-4 py-2">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {TEMPLATE_TYPES.find(([k]) => k === t.docType)?.[1] ?? t.docType} · {t.divisionId ? divisions.find((d) => d.id === t.divisionId)?.name : "All divisions"}
                </span>
                <span className="block truncate text-xs text-muted">{t.subject}</span>
              </span>
              <Button size="sm" onClick={() => setEditing(t)} aria-label={`Edit template ${t.subject}`}>
                <Pencil />
              </Button>
              <Button size="sm" onClick={() => void remove(t)} aria-label={`Remove template ${t.subject}`}>
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {editing && <EmailTemplateDialog template={editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

function EmailTemplateDialog({ template, onClose }: { template: Partial<EmailTemplate>; onClose: () => void }) {
  const { divisions } = useSession();
  const qc = useQueryClient();
  const [docType, setDocType] = useState(template.docType ?? "estimate");
  const [divisionId, setDivisionId] = useState(template.divisionId ? String(template.divisionId) : "");
  const [subject, setSubject] = useState(template.subject ?? "");
  const [body, setBody] = useState(template.body ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      // Saving replaces the template of the same document type and division.
      await api("/admin/email-templates", { method: "PUT", json: { docType, divisionId: divisionId ? Number(divisionId) : null, subject, body } });
      if (template.id && (template.docType !== docType || String(template.divisionId ?? "") !== divisionId)) await api(`/admin/email-templates/${template.id}`, { method: "DELETE" });
      await qc.invalidateQueries({ queryKey: ["email-templates"] });
      onClose();
    } catch (e) {
      setError(errMsg(e));
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={template.id ? "Edit email template" : "New email template"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} data-testid="email-template-save">
            Save
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Document" htmlFor="et-type" required>
          <Select id="et-type" value={docType} onChange={(e) => setDocType(e.target.value)}>
            {TEMPLATE_TYPES.map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Division" htmlFor="et-div">
          <Select id="et-div" value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
            <option value="">All divisions</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subject" htmlFor="et-subject" required wide>
          <Input id="et-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
        <Field label="Text" htmlFor="et-body" required wide>
          <Textarea id="et-body" rows={10} value={body} onChange={(e) => setBody(e.target.value)} />
        </Field>
      </FormGrid>
      <div className="mt-2">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Salary rules
// ---------------------------------------------------------------------------

export function SalaryRulesCard() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["salary-rules"], queryFn: () => api<SalaryRules>("/admin/salary-rules") });
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const r = q.data ?? DEFAULT_SALARY_RULES;
  const pct = (bp: number) => `${bp / 100}%`;
  const save = async () => {
    if (!edit) return;
    try {
      await api("/admin/salary-rules", {
        method: "PUT",
        json: { daysPerMonth: Number(edit.days), hoursPerDay: Number(edit.hours), overtimeBp: Math.round(Number(edit.ot) * 100), holidayOvertimeBp: Math.round(Number(edit.hol) * 100) },
      });
      await qc.invalidateQueries({ queryKey: ["salary-rules"] });
      setEdit(null);
    } catch (e) {
      setError(errMsg(e));
    }
  };
  return (
    <Card>
      <CardHeader
        icon={<Calculator />}
        title="Salary rules"
        actions={
          <Button onClick={() => setEdit({ days: String(r.daysPerMonth), hours: String(r.hoursPerDay), ot: String(r.overtimeBp / 100), hol: String(r.holidayOvertimeBp / 100) })} data-testid="edit-salary-rules">
            <Pencil /> Change
          </Button>
        }
      />
      <p className="px-4 pb-4 text-muted">
        Hourly pay = basic ÷ {r.daysPerMonth} ÷ {r.hoursPerDay}. Overtime pays {pct(r.overtimeBp)} of it, {pct(r.holidayOvertimeBp)} on Fridays and holidays. Each unpaid absent day costs basic ÷ {r.daysPerMonth}. Changes apply to salary runs prepared or recalculated afterwards.
      </p>
      {edit && (
        <Modal
          open
          onOpenChange={(o) => !o && setEdit(null)}
          title="Salary rules"
          footer={
            <>
              <Button onClick={() => setEdit(null)}>Cancel</Button>
              <Button variant="brand" onClick={() => void save()} data-testid="salary-rules-save">
                Save
              </Button>
            </>
          }
        >
          <FormGrid>
            <Field label="Days in a month" htmlFor="sr-days" hint="Qatar practice: 30">
              <Input id="sr-days" inputMode="numeric" value={edit.days} onChange={(e) => setEdit({ ...edit, days: e.target.value })} />
            </Field>
            <Field label="Hours in a day" htmlFor="sr-hours" hint="Usually 8">
              <Input id="sr-hours" inputMode="numeric" value={edit.hours} onChange={(e) => setEdit({ ...edit, hours: e.target.value })} />
            </Field>
            <Field label="Overtime %" htmlFor="sr-ot" hint="Labour Law minimum: 125">
              <Input id="sr-ot" inputMode="decimal" value={edit.ot} onChange={(e) => setEdit({ ...edit, ot: e.target.value })} />
            </Field>
            <Field label="Friday / holiday overtime %" htmlFor="sr-hol" hint="Labour Law minimum: 150">
              <Input id="sr-hol" inputMode="decimal" value={edit.hol} onChange={(e) => setEdit({ ...edit, hol: e.target.value })} />
            </Field>
          </FormGrid>
          <div className="mt-2">
            <ErrorBox message={error} />
          </div>
        </Modal>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------

interface AuditRow {
  id: number;
  at: number;
  entityType: string;
  entityId: number;
  action: string;
  summary: string | null;
  changes: string | null;
  userName: string | null;
  userEmail: string | null;
  divisionName: string | null;
}

export function AuditLogPage() {
  const { user } = useSession();
  const [page, setPage] = useState(1);
  const [entityType, setEntityType] = useState("");
  const qs = new URLSearchParams({ page: String(page), ...(entityType ? { entityType } : {}) }).toString();
  const q = useQuery({ queryKey: ["audit", qs], queryFn: () => api<{ rows: AuditRow[]; hasMore: boolean }>(`/admin/audit?${qs}`), enabled: user.isSuperAdmin });
  if (!user.isSuperAdmin) return <EmptyState icon={<History />} title="Only the Group Super Admin can read the audit log." />;
  return (
    <div className="space-y-3">
      <Card className="p-4">
        <p className="text-xs text-muted">
          <Link to="/admin" className="hover:underline">
            Admin
          </Link>{" "}
          › Audit log
        </p>
        <h1 className="text-xl font-semibold">Audit log</h1>
        <p className="mt-1 max-w-2xl text-muted">Every change, approval, email and login-related action, newest first. Nothing here can be edited or deleted.</p>
      </Card>
      <Card>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <Field label="Record type" htmlFor="audit-type">
            <Input
              id="audit-type"
              placeholder="e.g. invoice, user, letter"
              value={entityType}
              onChange={(e) => {
                setEntityType(e.target.value.trim().toLowerCase().replace(/\s+/g, "_"));
                setPage(1);
              }}
            />
          </Field>
        </div>
        {q.isLoading ? (
          <Spinner />
        ) : !q.data?.rows.length ? (
          <EmptyState title="Nothing found" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  <th className="h-8 px-3 text-start font-semibold">When</th>
                  <th className="px-3 text-start font-semibold">Who</th>
                  <th className="px-3 text-start font-semibold">Record</th>
                  <th className="px-3 text-start font-semibold">Action</th>
                  <th className="px-3 text-start font-semibold">Details</th>
                </tr>
              </thead>
              <tbody>
                {q.data.rows.map((a) => (
                  <tr key={a.id} className="border-b border-line-soft align-top">
                    <td className="whitespace-nowrap px-3 py-2 text-muted">{formatAppDateTime(a.at)}</td>
                    <td className="px-3 py-2">{a.userName ?? a.userEmail ?? "System"}</td>
                    <td className="px-3 py-2">
                      {a.entityType.replace(/_/g, " ")} #{a.entityId}
                      {a.divisionName && <span className="block text-xs text-muted">{a.divisionName}</span>}
                    </td>
                    <td className="px-3 py-2">{a.action}</td>
                    <td className="max-w-md break-words px-3 py-2 text-muted">{a.summary ?? a.changes ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex items-center justify-end gap-2 p-3">
          <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
            Newer
          </Button>
          <span className="text-sm text-muted">Page {page}</span>
          <Button disabled={!q.data?.hasMore} onClick={() => setPage(page + 1)} data-testid="audit-older">
            Older
          </Button>
        </div>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Export everything to Excel
// ---------------------------------------------------------------------------

type Cell = { value: string | number; type?: NumberConstructor; fontWeight?: "bold" } | null;

/** Every table as its own sheet, plus a first sheet explaining the raw values. */
async function exportEverything(onProgress: (msg: string) => void) {
  const { tables } = await api<{ tables: string[] }>("/admin/export");
  const sheets: Cell[][][] = [];
  for (const [i, table] of tables.entries()) {
    onProgress(`Reading ${table.replace(/_/g, " ")} (${i + 1} of ${tables.length})…`);
    const rows: Record<string, unknown>[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page: { rows: Record<string, unknown>[]; nextOffset: number | null } = await api(`/admin/export/${table}?offset=${offset}`);
      rows.push(...page.rows);
      offset = page.nextOffset;
    }
    const cols = rows[0] ? Object.keys(rows[0]) : ["(empty)"];
    sheets.push([
      cols.map((value) => ({ value, fontWeight: "bold" as const })),
      ...rows.map((r) =>
        cols.map((k): Cell => {
          const v = r[k];
          if (v === null || v === undefined) return null;
          return typeof v === "number" ? { value: v, type: Number } : { value: String(v).slice(0, 32000) };
        }),
      ),
    ]);
  }
  onProgress("Building the Excel file…");
  const readMe: Cell[][] = [
    "Complete copy of the CRM database, one sheet per table.",
    "Amounts are in dirhams × 100 (12345 = 123.45). Quantities are × 1000. Hours are × 100.",
    "Dates of changes (created_at, updated_at, at) are milliseconds since 1 Jan 1970.",
    "Passwords, login sessions and secure-link codes are not included.",
    `Exported ${new Date().toLocaleString("en-GB")}.`,
  ].map((value) => [{ value }]);
  const { default: writeXlsxFile } = await loadChunk(() => import("write-excel-file"));
  await writeXlsxFile([readMe, ...sheets] as never, { sheets: ["Read me", ...tables.map((t) => t.slice(0, 31))], fileName: `CRM-export-${new Date().toISOString().slice(0, 10)}.xlsx` });
}

export function ExportCard() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setError(null);
    setBusy("Starting…");
    try {
      await exportEverything(setBusy);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card>
      <CardHeader
        icon={<Download />}
        title="Export everything"
        actions={
          <Button onClick={() => void run()} disabled={!!busy} data-testid="export-all">
            <Download /> {busy ? "Exporting…" : "Export to Excel"}
          </Button>
        }
      />
      <p className="px-4 pb-4 text-muted" role="status">
        {busy ?? "Downloads every table of the CRM into one Excel file, to keep your own copy. A full backup of the database is also saved automatically every Sunday."}
      </p>
      <div className="px-4 pb-2">
        <ErrorBox message={error} />
      </div>
    </Card>
  );
}

/** Sends every project to the Workforce Tracker (new and edited projects go there by themselves). */
export function TrackerSyncCard() {
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async () => {
    setError(null);
    setDone(null);
    setBusy(true);
    try {
      const r = await api<{ added: number; updated: number; skipped: number }>("/admin/tracker-sync", { method: "POST" });
      setDone(`Sent. ${r.added} added to the tracker's ongoing projects, ${r.updated} updated, ${r.skipped} skipped (completed or cancelled).`);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card>
      <CardHeader
        icon={<RefreshCw />}
        title="Workforce Tracker"
        actions={
          <Button onClick={() => void run()} disabled={busy} data-testid="tracker-sync">
            <RefreshCw /> {busy ? "Sending…" : "Send all projects"}
          </Button>
        }
      />
      <p className="px-4 pb-4 text-muted" role="status">
        {done ??
          "Every project you create or edit appears in the tracker's Projects with its code, client and division. Elec Qatar projects go to the Tracker division chosen on the project. Use this button once to send the projects that already exist, or to catch up if the tracker was unreachable."}
      </p>
      <div className="px-4 pb-2">
        <ErrorBox message={error} />
      </div>
    </Card>
  );
}
