import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Bold, Check, Copy, Eye, FileText, Italic, List, ListOrdered, Mail, Pencil, Plus, Send, Trash2, Underline, Undo2, X } from "lucide-react";
import type { ActivityItem, Division } from "@shared/types";
import { fillLetter } from "@shared/people";
import { formatAppDate, formatAppDateTime, formatDocDate } from "@shared/format";
import { api, ApiError } from "@/lib/api";
import { usePermission, useSession } from "@/lib/session";
import { DataTable, type ListColumn } from "@/components/list/data-table";
import { StatusPill, statusLabel } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { HighlightsPanel } from "@/components/record/highlights";
import { DetailsSection, RecordLayout } from "@/components/record/details";
import { ActivityTimeline } from "@/components/record/activity-timeline";
import { PathBar } from "@/components/record/path-bar";
import { ErrorBox, type RefOption } from "@/components/record/entity-form";
import { ClientPicker } from "@/components/record/client-picker";
import { AttachmentsCard } from "@/components/record/attachments";
import { EmailDialog, PdfPreview } from "./documents";
import { loadChunk } from "@/lib/chunk";

interface LetterListRow {
  id: number;
  number: string | null;
  revision: number;
  status: string;
  docDate: string;
  subject: string;
  divisionName: string;
  partyName: string | null;
  partyCode: string | null;
  partyType: "client" | "supplier" | null;
  projectCode: string | null;
  projectName: string | null;
}

const letterLabel = (r: { number: string | null; revision?: number; id: number }) => (r.number ? `${r.number}${r.revision ? ` REV. ${r.revision}` : ""}` : `Draft #${r.id}`);

const columns: ListColumn<LetterListRow>[] = [
  {
    accessorKey: "number",
    header: "Number",
    cell: ({ row }) => (
      <Link to={`/letters/${row.original.id}`} className="font-medium whitespace-nowrap text-info hover:underline">
        {letterLabel(row.original)}
      </Link>
    ),
    exportValue: (r) => letterLabel(r),
  },
  { accessorKey: "docDate", header: "Date", cell: ({ getValue }) => formatAppDate(getValue<string>()) },
  { accessorKey: "subject", header: "Subject" },
  { accessorKey: "partyName", header: "To", cell: ({ row }) => (row.original.partyName ? `${row.original.partyCode} · ${row.original.partyName}` : "—") },
  { accessorKey: "projectCode", header: "Project name", cell: ({ row }) => (row.original.projectCode ? `${row.original.projectCode} - ${row.original.projectName}` : "—"), exportValue: (r) => (r.projectCode ? `${r.projectCode} - ${r.projectName}` : "") },
  { accessorKey: "divisionName", header: "Division" },
  { accessorKey: "status", header: "Status", cell: ({ getValue }) => <StatusPill status={getValue<string>()} /> },
];

export function LettersListPage() {
  const { division } = useSession();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const canEdit = usePermission("letters") === "edit";
  return (
    <DataTable<LetterListRow>
      title="Letters"
      icon={<FileText />}
      endpoint="/letters"
      queryKey="letters"
      columns={columns}
      views={[
        { key: "all", label: "All letters", params: {} },
        { key: "approved", label: "Approved", params: { view: "approved" } },
        { key: "pending", label: "Waiting for approval", params: { view: "pending" } },
        { key: "drafts", label: "Drafts and rejected", params: { view: "drafts" } },
      ]}
      extraParams={{ divisionId: division?.id, clientId: params.get("clientId") ?? undefined, supplierId: params.get("supplierId") ?? undefined, projectId: params.get("projectId") ?? undefined }}
      rowHref={(r) => `/letters/${r.id}`}
      actions={
        <>
          <Button onClick={() => navigate("/letters/templates")} data-testid="letter-templates">
            <Copy /> Templates
          </Button>
          {canEdit && (
            <Button variant="neutral" onClick={() => navigate("/letters/new")} data-testid="new-letter">
              <Plus /> New letter
            </Button>
          )}
        </>
      }
      mobileTitle={(r) => `${letterLabel(r)} · ${r.subject}`}
      mobileSubtitle={(r) => (
        <span className="flex flex-wrap items-center gap-2">
          {formatAppDate(r.docDate)} · {r.partyName ?? "—"} <StatusPill status={r.status} />
        </span>
      )}
    />
  );
}

// ---------------------------------------------------------------------------
// Rich text editor: bold, italic, underline, bullet and numbered lists. Pasted text arrives as plain text.
// ---------------------------------------------------------------------------

export function RichTextEditor({ id, initialHtml, onChange, label }: { id: string; initialHtml: string; onChange: (html: string) => void; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    // Set the HTML only when a new text is loaded (e.g. a template), never while typing.
    if (ref.current && loaded.current !== initialHtml) {
      ref.current.innerHTML = initialHtml;
      loaded.current = initialHtml;
    }
  }, [initialHtml]);
  const cmd = (c: string) => {
    ref.current?.focus();
    document.execCommand(c);
    onChange(ref.current?.innerHTML ?? "");
  };
  const tools: [string, ReactNode, string][] = [
    ["bold", <Bold key="b" />, "Bold"],
    ["italic", <Italic key="i" />, "Italic"],
    ["underline", <Underline key="u" />, "Underline"],
    ["insertUnorderedList", <List key="l" />, "Bullet list"],
    ["insertOrderedList", <ListOrdered key="o" />, "Numbered list"],
  ];
  return (
    <div className="rounded border border-line focus-within:ring-2 focus-within:ring-[var(--div-primary)]/40">
      <div className="flex gap-1 border-b border-line-soft p-1" role="toolbar" aria-label="Formatting">
        {tools.map(([c, icon, name]) => (
          <Button key={c} size="sm" type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => cmd(c)} aria-label={name} title={name}>
            {icon}
          </Button>
        ))}
      </div>
      <div
        id={id}
        ref={ref}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        contentEditable
        suppressContentEditableWarning
        data-testid={id}
        className="prose-letter min-h-64 px-3 py-2 outline-none [&_li]:ms-5 [&_ol]:list-decimal [&_p]:mb-2 [&_ul]:list-disc"
        onInput={() => onChange(ref.current?.innerHTML ?? "")}
        onPaste={(e) => {
          e.preventDefault();
          document.execCommand("insertText", false, e.clipboardData.getData("text/plain"));
        }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Editor
// ---------------------------------------------------------------------------

interface Template {
  id: number;
  divisionId: number | null;
  name: string;
  subject: string | null;
  body: string;
  divisionName: string | null;
}

interface LetterDetail {
  letter: Record<string, unknown> & {
    id: number;
    division_id: number;
    number: string | null;
    revision: number;
    status: string;
    doc_date: string;
    subject: string | null;
    body: string;
    client_id: number | null;
    supplier_id: number | null;
    contact_id: number | null;
    project_id: number | null;
    template_id: number | null;
    is_latest_revision: number;
  };
  revisions: { id: number; revision: number; status: string; docDate: string; isLatest: number }[];
  approvals: { id: number; action: string; comment: string | null; at: number; userName: string | null }[];
  activity: ActivityItem[];
  canEdit: boolean;
  canApprove: boolean;
}

export function LetterEditorPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const qs = params.toString();
  const detail = useQuery({ queryKey: ["letter", id], queryFn: () => api<LetterDetail>(`/letters/${id}`), enabled: !!id });
  const prefill = useQuery({ queryKey: ["letter-prefill", qs], queryFn: () => api<Record<string, unknown>>(`/letters/prefill?${qs}`), enabled: !id, staleTime: Infinity, gcTime: 0 });
  const q = id ? detail : prefill;
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This letter could not be loaded."} onRetry={() => q.refetch()} />;
  if (!id) return <LetterEditor initial={prefill.data!} />;
  const l = detail.data!.letter;
  if (!["draft", "rejected"].includes(l.status)) return <ErrorState message="Only drafts can be changed. Use “New revision” on an approved letter." />;
  return (
    <LetterEditor
      id={l.id}
      revision={l.revision}
      initial={{
        divisionId: l.division_id,
        docDate: l.doc_date,
        subject: l.subject,
        body: l.body,
        clientId: l.client_id,
        clientLabel: l.client_id ? `${String(l.party_code)} · ${String(l.party_name)}` : undefined,
        supplierId: l.supplier_id,
        contactId: l.contact_id,
        projectId: l.project_id,
        templateId: l.template_id,
      }}
    />
  );
}

function LetterEditor({ id, revision = 0, initial }: { id?: number; revision?: number; initial: Record<string, unknown> }) {
  const { divisions, division } = useSession();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const num = (k: string) => (initial[k] ? String(initial[k]) : "");
  const [divisionId, setDivisionId] = useState(num("divisionId") || String(division?.id ?? ""));
  const [docDate, setDocDate] = useState(String(initial.docDate ?? ""));
  const [to, setTo] = useState<"client" | "supplier" | "none">(initial.supplierId ? "supplier" : initial.clientId ? "client" : "client");
  const [clientId, setClientId] = useState(num("clientId"));
  const [clientName, setClientName] = useState(String(initial.clientLabel ?? ""));
  const [supplierId, setSupplierId] = useState(num("supplierId"));
  const [contactId, setContactId] = useState(num("contactId"));
  const [projectId, setProjectId] = useState(num("projectId"));
  const [templateId, setTemplateId] = useState(num("templateId"));
  const [subject, setSubject] = useState(String(initial.subject ?? ""));
  const [body, setBody] = useState(String(initial.body ?? ""));
  const [loadedBody, setLoadedBody] = useState(String(initial.body ?? ""));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const suppliers = useQuery({ queryKey: ["supplier-options"], queryFn: () => api<RefOption[]>("/suppliers/options"), enabled: to === "supplier" });
  const contacts = useQuery({
    queryKey: ["letter-contacts", to, clientId, supplierId],
    queryFn: () => api<RefOption[]>(to === "supplier" ? `/suppliers/${supplierId}/contact-options` : `/projects/client-contacts/${clientId}`),
    enabled: (to === "client" && !!clientId) || (to === "supplier" && !!supplierId),
  });
  const projects = useQuery({ queryKey: ["client-projects", clientId], queryFn: () => api<{ id: number; code: string; description: string; divisionId?: number }[]>(`/docs/_/client-projects/${clientId}`), enabled: to === "client" && !!clientId });
  const templates = useQuery({ queryKey: ["letter-templates", divisionId], queryFn: () => api<{ rows: Template[] }>(`/letter-templates?divisionId=${divisionId || 0}`) });

  const applyTemplate = (tid: string) => {
    setTemplateId(tid);
    const t = templates.data?.rows.find((x) => String(x.id) === tid);
    if (!t) return;
    const contact = contacts.data?.find((c) => String(c.value) === contactId)?.label ?? "Sir/Madam";
    const project = projects.data?.find((p) => String(p.id) === projectId);
    const div = divisions.find((d) => String(d.id) === divisionId);
    const supplier = suppliers.data?.find((s) => String(s.value) === supplierId)?.label;
    const vars = { client: to === "supplier" ? (supplier ?? "") : clientName.replace(/^\d+ · /, ""), contact, project: project ? `${project.code} ${project.description}` : "", date: formatDocDate(docDate), company: div?.legalName ?? "" };
    if (t.subject) setSubject(fillLetter(t.subject, vars));
    const filled = fillLetter(t.body, vars);
    setBody(filled);
    setLoadedBody(filled);
  };

  const save = async () => {
    setError(null);
    if (!divisionId) return setError("Choose the division.");
    if (!subject.trim()) return setError("Write the subject.");
    setSaving(true);
    const json = {
      divisionId: Number(divisionId),
      docDate,
      subject: subject.trim(),
      body,
      clientId: to === "client" && clientId ? Number(clientId) : null,
      supplierId: to === "supplier" && supplierId ? Number(supplierId) : null,
      contactId: to !== "none" && contactId ? Number(contactId) : null,
      projectId: to === "client" && projectId ? Number(projectId) : null,
      templateId: templateId ? Number(templateId) : null,
    };
    try {
      if (id) {
        await api(`/letters/${id}`, { method: "PUT", json });
        await qc.invalidateQueries({ queryKey: ["letter"] });
        navigate(`/letters/${id}`);
      } else {
        const r = await api<{ id: number }>("/letters", { method: "POST", json });
        navigate(`/letters/${r.id}`);
      }
      await qc.invalidateQueries({ queryKey: ["letters"] });
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : "Saving failed. Try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-3 pb-20">
      <Card>
        <CardHeader icon={<FileText />} title={id ? `Edit letter${revision ? ` (REV. ${revision})` : ""}` : "New letter"} />
        <div className="px-4 pb-4">
          <FormGrid>
            <Field label="Division" htmlFor="letter-division" required hint={revision ? "A revision keeps the number of its division." : "Letterhead and numbering."}>
              <Select id="letter-division" value={divisionId} disabled={revision > 0} onChange={(e) => setDivisionId(e.target.value)} data-testid="letter-division">
                <option value="">Choose…</option>
                {divisions.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Date" htmlFor="letter-date" required>
              <Input id="letter-date" type="date" value={docDate} onChange={(e) => setDocDate(e.target.value)} />
            </Field>
            <Field label="To" htmlFor="letter-to">
              <Select
                id="letter-to"
                value={to}
                onChange={(e) => {
                  setTo(e.target.value as typeof to);
                  setContactId("");
                  setProjectId("");
                }}
              >
                <option value="client">A client</option>
                <option value="supplier">A supplier</option>
                <option value="none">Nobody in particular (to whom it may concern)</option>
              </Select>
            </Field>
            {to === "client" && (
              <Field label="Client" htmlFor="letter-client">
                <ClientPicker
                  id="letter-client"
                  value={clientId}
                  initialLabel={clientName || undefined}
                  onChange={(v, row) => {
                    setClientId(v);
                    setClientName(row ? `${row.code} · ${row.name}` : "");
                    setContactId("");
                    setProjectId("");
                  }}
                />
              </Field>
            )}
            {to === "supplier" && (
              <Field label="Supplier" htmlFor="letter-supplier">
                <Select id="letter-supplier" value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setContactId(""); }}>
                  <option value="">Choose…</option>
                  {(suppliers.data ?? []).map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {to !== "none" && (
              <Field label="Attention of" htmlFor="letter-contact">
                <Select id="letter-contact" value={contactId} onChange={(e) => setContactId(e.target.value)}>
                  <option value="">—</option>
                  {(contacts.data ?? []).map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            {to === "client" && (
              <Field label="Project" htmlFor="letter-project">
                <Select id="letter-project" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">—</option>
                  {(projects.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} - {p.description}
                    </option>
                  ))}
                </Select>
              </Field>
            )}
            <Field label="Template" htmlFor="letter-template" hint="Fills subject and text; {client}, {contact}, {project}, {date} are replaced.">
              <Select id="letter-template" value={templateId} onChange={(e) => applyTemplate(e.target.value)} data-testid="letter-template">
                <option value="">None</option>
                {(templates.data?.rows ?? []).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Subject" htmlFor="letter-subject" required wide>
              <Input id="letter-subject" value={subject} maxLength={300} onChange={(e) => setSubject(e.target.value)} data-testid="letter-subject" />
            </Field>
          </FormGrid>
          <div className="mt-4">
            <p className="mb-1 font-medium">Letter</p>
            <RichTextEditor id="letter-body" label="Letter text" initialHtml={loadedBody} onChange={setBody} />
          </div>
        </div>
      </Card>
      <div className="sticky bottom-0 z-20 -mx-3 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-card/95 px-3 py-3 backdrop-blur sm:mx-0 sm:rounded-[var(--radius-card)] sm:border">
        <div className="me-auto min-w-0 flex-1">
          <ErrorBox message={error} />
        </div>
        <Button onClick={() => navigate(-1)}>Cancel</Button>
        <Button variant="brand" onClick={() => void save()} disabled={saving} data-testid="letter-save">
          {saving ? "Saving…" : "Save draft"}
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Record page
// ---------------------------------------------------------------------------

export function LetterRecordPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<null | { action: string; title: string; required?: boolean }>(null);
  const [comment, setComment] = useState("");
  const [pdfView, setPdfView] = useState<{ url: string; fileName: string } | null>(null);
  const [emailing, setEmailing] = useState(false);
  const q = useQuery({ queryKey: ["letter", id], queryFn: () => api<LetterDetail>(`/letters/${id}`) });
  if (q.isLoading) return <Spinner />;
  if (q.isError || !q.data) return <ErrorState message={q.error instanceof Error ? q.error.message : "This letter could not be loaded."} onRetry={() => q.refetch()} />;
  const { letter: l, revisions, approvals, activity, canEdit, canApprove } = q.data;
  const label = letterLabel(l);
  const approved = l.status === "approved";
  const act = async (action: string) => {
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ id: number }>(`/letters/${l.id}/action`, { method: "POST", json: { action, comment: comment.trim() || null } });
      await qc.invalidateQueries({ queryKey: ["letter"] });
      await qc.invalidateQueries({ queryKey: ["letters"] });
      await qc.invalidateQueries({ queryKey: ["approvals"] });
      await qc.invalidateQueries({ queryKey: ["notifications-count"] });
      setDialog(null);
      setComment("");
      if (action === "revise") navigate(`/letters/${r.id}/edit`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const showPdf = async () => {
    setError(null);
    try {
      const { openLetterPdf } = await loadChunk(() => import("@/pdf/letter"));
      setPdfView(await openLetterPdf(l.id));
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const actions: ReactNode[] = [];
  const btn = (key: string, node: ReactNode, onClick: () => void, variant: "brand" | "neutral" | "danger" = "neutral") =>
    actions.push(
      <Button key={key} variant={variant} onClick={onClick} disabled={busy} data-testid={`letter-${key}`}>
        {node}
      </Button>,
    );
  btn("pdf", <><Eye /> PDF</>, () => void showPdf());
  if (["draft", "rejected"].includes(l.status) && canEdit) {
    btn("edit", <><Pencil /> Edit</>, () => navigate(`/letters/${l.id}/edit`));
    btn("submit", <><Send /> Submit for approval</>, () => void act("submit"), canApprove ? "neutral" : "brand");
    if (canApprove) btn("approve-now", <><Check /> Approve now</>, () => void act("approve_now"), "brand");
  }
  if (l.status === "submitted") {
    if (canApprove) {
      btn("approve", <><Check /> Approve</>, () => void act("approve"), "brand");
      btn("reject", <><X /> Reject</>, () => setDialog({ action: "reject", title: `Reject ${label}`, required: true }), "danger");
    }
    if (canEdit) btn("recall", <><Undo2 /> Recall</>, () => void act("recall"));
  }
  if (approved) {
    btn("email", <><Mail /> Email</>, () => setEmailing(true), "brand");
    if (canEdit && l.is_latest_revision) btn("revise", <><Pencil /> New revision</>, () => void act("revise"));
  }
  if (l.status !== "cancelled" && (approved ? canApprove : canEdit)) btn("cancel", <><Ban /> Cancel</>, () => setDialog({ action: "cancel", title: `Cancel ${label}?` }));

  const partyPath = l.supplier_id ? `/suppliers/${l.supplier_id}` : l.client_id ? `/clients/${l.client_id}` : null;
  return (
    <RecordLayout
      header={
        <HighlightsPanel
          icon={<FileText />}
          objectLabel={`Letter · ${String(l.division_name)}`}
          title={<span data-testid="letter-title">{`Letter ${label}`}</span>}
          actions={<>{actions}</>}
          fields={[
            { label: "To", value: partyPath ? <Link to={partyPath} className="text-info hover:underline">{`${String(l.party_code)} · ${String(l.party_name)}`}</Link> : "To whom it may concern" },
            { label: "Date", value: formatAppDate(l.doc_date) },
            { label: "Project", value: l.project_id ? <Link to={`/projects/${l.project_id}`} className="text-info hover:underline">{String(l.project_code)}</Link> : "—" },
            { label: "Status", value: <StatusPill status={l.status} /> },
          ]}
        />
      }
      path={
        <PathBar
          stages={[
            { key: "draft", label: "Draft" },
            { key: "submitted", label: "Submitted" },
            { key: "approved", label: "Approved" },
          ]}
          current={l.status}
          offPath={["rejected", "cancelled"].includes(l.status) ? { label: statusLabel(l.status) } : undefined}
        />
      }
      main={
        <>
          {error && <ErrorBox message={error} />}
          {!l.is_latest_revision && (
            <p role="status" className="rounded border border-line bg-canvas px-3 py-2">
              This is an older revision. <Link to={`/letters/${revisions.find((r) => r.isLatest)?.id ?? l.id}`} className="text-info hover:underline">Open the latest</Link>.
            </p>
          )}
          {l.status === "rejected" && l.rejection_comment ? (
            <p role="status" className="rounded border border-danger/30 bg-[#fddde3] px-3 py-2">
              <strong>Rejected:</strong> {String(l.rejection_comment)}. Edit the draft and submit it again.
            </p>
          ) : null}
          <Card>
            <CardHeader icon={<FileText />} title={l.subject ?? "Letter"} />
            {/* Stored text is cleaned by the server (simple tags only, no attributes). */}
            <div className="px-4 pb-4 [&_li]:ms-5 [&_ol]:list-decimal [&_p]:mb-2 [&_ul]:list-disc" dangerouslySetInnerHTML={{ __html: l.body }} data-testid="letter-body-view" />
          </Card>
          <DetailsSection
            title="Attention and numbering"
            fields={[
              { label: "Attention", value: l.contact_name ? `${String(l.contact_title ?? "")} ${String(l.contact_name)}`.trim() : null },
              { label: "Number", value: l.number ?? "Given at approval" },
              { label: "Approved", value: l.approved_at ? formatAppDateTime(Number(l.approved_at)) : null },
            ]}
          />
          {revisions.length > 1 && (
            <Card>
              <CardHeader icon={<Copy />} title="Revisions" count={revisions.length} />
              <ul className="divide-y divide-line-soft px-4 pb-2">
                {revisions.map((r) => (
                  <li key={r.id} className="flex items-center justify-between py-2 text-sm">
                    <Link to={`/letters/${r.id}`} className={r.id === l.id ? "font-semibold" : "text-info hover:underline"}>
                      REV. {r.revision} · {formatAppDate(r.docDate)}
                    </Link>
                    <StatusPill status={r.status} />
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card>
            <CardHeader icon={<Check />} title="Approval history" count={approvals.length} />
            {approvals.length === 0 ? (
              <p className="px-4 pb-4 text-muted">Not submitted yet.</p>
            ) : (
              <ul className="divide-y divide-line-soft px-4 pb-2">
                {approvals.map((a) => (
                  <li key={a.id} className="py-2 text-sm">
                    <span className="font-medium">{statusLabel(a.action === "submit" ? "submitted" : a.action === "approve" ? "approved" : a.action === "reject" ? "rejected" : "recalled")}</span> by {a.userName ?? "—"} ·{" "}
                    <span className="text-muted">{formatAppDateTime(a.at)}</span>
                    {a.comment && <span className="block text-muted">“{a.comment}”</span>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <ActivityTimeline items={activity} />
          {dialog && (
            <Modal
              open
              onOpenChange={(v) => !v && setDialog(null)}
              title={dialog.title}
              footer={
                <>
                  <Button onClick={() => setDialog(null)}>Back</Button>
                  <Button variant="danger" disabled={busy || (dialog.required && !comment.trim())} onClick={() => void act(dialog.action)} data-testid="letter-confirm">
                    {dialog.action === "reject" ? "Reject" : "Cancel letter"}
                  </Button>
                </>
              }
            >
              <Field label={dialog.required ? "Reason" : "Comment"} htmlFor="letter-comment" required={dialog.required}>
                <Textarea id="letter-comment" rows={3} value={comment} onChange={(ev) => setComment(ev.target.value)} />
              </Field>
            </Modal>
          )}
          {pdfView && (
            <PdfPreview
              url={pdfView.url}
              fileName={pdfView.fileName}
              shareable={approved}
              type="letter"
              docId={l.id}
              onClose={() => {
                URL.revokeObjectURL(pdfView.url);
                setPdfView(null);
              }}
            />
          )}
          {emailing && <EmailDialog type="letter" docId={l.id} onClose={() => setEmailing(false)} onSent={() => void qc.invalidateQueries({ queryKey: ["letter"] })} />}
        </>
      }
      side={<AttachmentsCard entityType="letter" entityId={l.id} title="Enclosures and files" />}
    />
  );
}

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

export function LetterTemplatesPage() {
  const { divisions } = useSession();
  const qc = useQueryClient();
  const canEdit = usePermission("letters") === "edit";
  const q = useQuery({ queryKey: ["letter-templates", "all"], queryFn: () => api<{ rows: Template[] }>("/letter-templates") });
  const [editing, setEditing] = useState<Partial<Template> | null>(null);
  const remove = async (t: Template) => {
    if (!window.confirm(`Delete the template “${t.name}”? Letters already written keep their text.`)) return;
    await api(`/letter-templates/${t.id}`, { method: "DELETE" });
    await qc.invalidateQueries({ queryKey: ["letter-templates"] });
  };
  return (
    <div className="mx-auto max-w-4xl space-y-3">
      <Card>
        <CardHeader
          icon={<Copy />}
          title="Letter templates"
          count={q.data?.rows.length}
          actions={
            canEdit && (
              <Button variant="neutral" onClick={() => setEditing({ name: "", subject: "", body: "", divisionId: null })} data-testid="new-template">
                <Plus /> New template
              </Button>
            )
          }
        />
        <p className="px-4 pb-3 text-muted">
          Write {"{client}"}, {"{contact}"}, {"{project}"}, {"{date}"} or {"{company}"} where the letter should fill them in.
        </p>
        {q.isLoading ? (
          <Spinner />
        ) : !q.data?.rows.length ? (
          <EmptyState title="No templates yet" body="For example: payment reminder, handover letter, warranty letter." />
        ) : (
          <ul className="divide-y divide-line-soft border-t border-line-soft">
            {q.data.rows.map((t) => (
              <li key={t.id} className="flex items-center gap-3 px-4 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{t.name}</span>
                  <span className="block truncate text-sm text-muted">
                    {t.divisionName ?? "All divisions"} · {t.subject}
                  </span>
                </span>
                {canEdit && (
                  <>
                    <Button size="sm" onClick={() => setEditing(t)} aria-label={`Edit ${t.name}`}>
                      <Pencil />
                    </Button>
                    <Button size="sm" onClick={() => void remove(t)} aria-label={`Delete ${t.name}`}>
                      <Trash2 />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
      {editing && <TemplateDialog template={editing} divisions={divisions} onClose={() => setEditing(null)} />}
    </div>
  );
}

function TemplateDialog({ template, divisions, onClose }: { template: Partial<Template>; divisions: Division[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(template.name ?? "");
  const [subject, setSubject] = useState(template.subject ?? "");
  const [divisionId, setDivisionId] = useState(template.divisionId ? String(template.divisionId) : "");
  const [body, setBody] = useState(template.body ?? "");
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    try {
      const json = { name, subject: subject || null, body, divisionId: divisionId ? Number(divisionId) : null };
      if (template.id) await api(`/letter-templates/${template.id}`, { method: "PUT", json });
      else await api("/letter-templates", { method: "POST", json });
      await qc.invalidateQueries({ queryKey: ["letter-templates"] });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={template.id ? `Edit ${template.name}` : "New template"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="brand" onClick={() => void save()} data-testid="template-save">
            Save
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Name" htmlFor="tpl-name" required>
          <Input id="tpl-name" value={name} onChange={(e) => setName(e.target.value)} data-testid="tpl-name" />
        </Field>
        <Field label="Division" htmlFor="tpl-division">
          <Select id="tpl-division" value={divisionId} onChange={(e) => setDivisionId(e.target.value)}>
            <option value="">All divisions</option>
            {divisions.map((d) => (
              <option key={d.id} value={d.id}>
                {d.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Subject" htmlFor="tpl-subject" wide>
          <Input id="tpl-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
        </Field>
      </FormGrid>
      <div className="mt-3">
        <RichTextEditor id="tpl-body" label="Template text" initialHtml={template.body ?? ""} onChange={setBody} />
      </div>
      <div className="mt-2">
        <ErrorBox message={error} />
      </div>
    </Modal>
  );
}
