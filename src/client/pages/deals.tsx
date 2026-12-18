import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Handshake, Plus, ShieldCheck } from "lucide-react";
import { DEAL_SOURCES, DEAL_SOURCE_LABEL, DEAL_STAGES, DEAL_STAGE_LABEL, sortDeals, type DealSortKey } from "@shared/deals";
import { formatAppDate, todayInQatar } from "@shared/format";
import type { ClientListRow, Paged } from "@shared/types";
import { api, ApiError, qs } from "@/lib/api";
import { useSession } from "@/lib/session";
import { Card, CardHeader } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Field, FormGrid, Input, Select, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { StatusPill } from "@/components/ui/status-pill";
import { EmptyState, ErrorState, Spinner } from "@/components/ui/states";
import { ErrorBox } from "@/components/record/entity-form";
import { AttachmentsCard } from "@/components/record/attachments";
import { RowDeleteCell } from "@/components/list/row-delete";

interface Deal {
  id: number;
  receivedDate: string;
  company: string;
  contact: string | null;
  client: string | null;
  project: string | null;
  margin: string | null;
  source: (typeof DEAL_SOURCES)[number];
  subject: string;
  stage: (typeof DEAL_STAGES)[number];
  urgent: boolean;
  reminderDate: string | null;
  notes: string | null;
}

type Draft = Omit<Deal, "id"> & { id?: number };

const SORT_COLUMNS: [DealSortKey, string][] = [["receivedDate", "Received"], ["company", "Company"], ["subject", "Subject"], ["project", "Project"], ["margin", "Margin"], ["source", "Source"], ["stage", "Stage"], ["reminderDate", "Reminder"]];
const blank = (): Draft => ({ receivedDate: todayInQatar(), company: "", contact: "", client: "", project: "", margin: "", source: "email", subject: "", stage: "new", urgent: false, reminderDate: "", notes: "" });
const closed = (d: Deal) => d.stage === "won" || d.stage === "lost";

/** Deals (#791/#797): Super Admin only list of incoming requests, urgency reminders, notes and negotiation files. */
export function DealsPage() {
  const { user } = useSession();
  const [editing, setEditing] = useState<Draft | null>(null);
  // Dad #1297: click a column header to sort by it (again: the other way); no sort = reminders first, as before.
  const [sort, setSort] = useState<{ key: DealSortKey; desc: boolean } | null>(null);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["deals"], queryFn: () => api<Deal[]>("/deals"), enabled: user.isSuperAdmin });

  if (!user.isSuperAdmin) return <EmptyState icon={<ShieldCheck />} title="Only the Group Super Admin can open Deals." />;
  const today = todayInQatar();
  const setReminder = async (d: Deal, reminderDate: string) => {
    try {
      await api(`/deals/${d.id}`, { method: "PUT", json: { ...d, reminderDate } });
    } catch (e) {
      alert(e instanceof ApiError ? e.message : "Saving the reminder failed.");
    }
    await qc.invalidateQueries({ queryKey: ["deals"] });
  };
  const rows = sortDeals(q.data ?? [], sort);
  const due = rows.filter((d) => !closed(d) && d.reminderDate && d.reminderDate <= today).length;

  return (
    <div className="space-y-3">
      <Card>
        <CardHeader
          icon={<Handshake />}
          title="Deals"
          count={rows.filter((d) => !closed(d)).length}
          actions={
            <>
              {/* Dad #1378: a Sort menu at the top, the same sort as clicking a column header. */}
              <Select
                aria-label="Sort"
                className="w-auto"
                value={sort ? `${sort.key}:${sort.desc ? "desc" : "asc"}` : ""}
                onChange={(e) => {
                  const [key, dir] = e.target.value.split(":");
                  setSort(key ? { key: key as DealSortKey, desc: dir === "desc" } : null);
                }}
                data-testid="deal-sort"
              >
                <option value="">Sort: reminders first</option>
                {SORT_COLUMNS.flatMap(([key, label]) => [
                  <option key={`${key}:asc`} value={`${key}:asc`}>
                    Sort: {label} {key === "receivedDate" || key === "reminderDate" ? "oldest first" : "A-Z"}
                  </option>,
                  <option key={`${key}:desc`} value={`${key}:desc`}>
                    Sort: {label} {key === "receivedDate" || key === "reminderDate" ? "newest first" : "Z-A"}
                  </option>,
                ])}
              </Select>
              <Button onClick={() => setEditing(blank())} data-testid="deal-new">
                <Plus className="size-4" /> New request
              </Button>
            </>
          }
        />
        <p className="px-4 pb-3 text-muted">
          Requests we receive (emails to info@elec-qatar.com, calls, visits), reminders, notes and negotiation files. Only you see this tab.
          {due > 0 && <span className="ms-2 font-medium text-danger">{due} reminder{due > 1 ? "s" : ""} due.</span>}
        </p>
        {q.isLoading ? (
          <Spinner />
        ) : q.isError ? (
          <ErrorState message="The deals could not be loaded." onRetry={() => q.refetch()} />
        ) : rows.length === 0 ? (
          <EmptyState title="No requests yet" body="Add the first request with New request." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-y border-line bg-[#fafaf9] text-xs text-ink-2">
                  {SORT_COLUMNS.map(([key, label], i) => (
                    <th key={key} className={`${i === 0 ? "h-8 px-4" : "px-3"} text-start font-semibold`} aria-sort={sort?.key === key ? (sort.desc ? "descending" : "ascending") : undefined}>
                      <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => setSort((s) => (s?.key === key ? { key, desc: !s.desc } : { key, desc: false }))} data-testid={`deal-sort-${key}`}>
                        {label}
                        {sort?.key === key && <span aria-hidden>{sort.desc ? "▼" : "▲"}</span>}
                      </button>
                    </th>
                  ))}
                  <th aria-label="Delete" />
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => {
                  const isDue = !closed(d) && !!d.reminderDate && d.reminderDate <= today;
                  return (
                    <tr key={d.id} className={`cursor-pointer border-b border-line-soft hover:bg-hover ${closed(d) ? "text-muted" : ""}`} onClick={() => setEditing({ ...d, contact: d.contact ?? "", client: d.client ?? "", project: d.project ?? "", margin: d.margin ?? "", reminderDate: d.reminderDate ?? "", notes: d.notes ?? "" })} data-testid={`deal-${d.id}`}>
                      <td className="h-11 px-4 whitespace-nowrap">{formatAppDate(d.receivedDate)}</td>
                      <td className="px-3">
                        <span className="font-medium">{d.company}</span>
                        {d.contact && <span className="block text-xs text-muted">{d.contact}</span>}
                      </td>
                      <td className="px-3">
                        {d.urgent && !closed(d) && <span className="me-1.5 rounded bg-[#fddde3] px-1.5 py-0.5 text-xs font-semibold text-[#8e030f]">URGENT</span>}
                        {d.subject}
                      </td>
                      <td className="px-3">{d.project ?? ""}</td>
                      <td className="px-3 whitespace-nowrap">{d.margin ?? ""}</td>
                      <td className="px-3 whitespace-nowrap">{DEAL_SOURCE_LABEL[d.source].split(" ")[0]}</td>
                      <td className="px-3">
                        <StatusPill status={d.stage} />
                      </td>
                      {/* Dad #1505: the reminder is set straight from the list with the calendar; the row click stays for the card. */}
                      <td className={`px-3 whitespace-nowrap ${isDue ? "font-semibold text-danger" : ""}`} onClick={(e) => e.stopPropagation()}>
                        <span className="inline-flex items-center gap-1">
                          {isDue && <BellRing className="inline size-3.5" />}
                          <span className="w-32">
                            <Input type="date" aria-label={`Reminder for ${d.company}`} className={isDue ? "[&>div]:font-semibold [&>div]:text-danger" : ""} value={d.reminderDate ?? ""} onChange={(e) => void setReminder(d, e.target.value)} data-testid={`deal-reminder-${d.id}`} />
                          </span>
                        </span>
                      </td>
                      {/* Dad #1386: DELETE at the end of the row (Deals is Super Admin only). */}
                      <td className="px-3 text-end">
                        <RowDeleteCell path={`/deals/${d.id}`} queryKey="deals" title={`Delete the request from ${d.company}?`} note="It disappears from Deals. This cannot be undone." testId={`deal-delete-${d.id}`} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <DealModal draft={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function DealModal({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(draft);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  // Dad #1380: Company suggests client names while typing; any other name can still be typed.
  const typed = d.company.trim();
  const matches = useQuery({
    queryKey: ["deal-company", typed],
    queryFn: () => api<Paged<ClientListRow>>(`/clients${qs({ q: typed, pageSize: 8 })}`),
    enabled: typed.length >= 2,
    placeholderData: (prev) => prev,
  });
  // Dad #1502: Project suggests CRM projects by a word of their name (or code) while typing; free text still allowed.
  const typedProject = (d.project ?? "").trim();
  const projects = useQuery({
    queryKey: ["deal-project", typedProject],
    queryFn: () => api<Paged<{ id: number; code: string; description: string; clientName: string }>>(`/projects${qs({ q: typedProject, pageSize: 8 })}`),
    enabled: typedProject.length >= 2,
    placeholderData: (prev) => prev,
  });

  const save = async () => {
    setError(null);
    if (!d.company.trim() || !d.subject.trim()) return setError("Enter the company and the subject.");
    setSaving(true);
    try {
      const { id, ...json } = d;
      const res = id ? await api(`/deals/${id}`, { method: "PUT", json }) : await api<{ id: number }>("/deals", { method: "POST", json });
      await qc.invalidateQueries({ queryKey: ["deals"] });
      // A new deal stays open so files can be added straight away.
      if (id) onClose();
      else setD((x) => ({ ...x, id: (res as { id: number }).id }));
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Saving failed.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onOpenChange={(o) => !o && onClose()}
      title={d.id ? d.company || "Deal" : "New request"}
      footer={
        <>
          <Button onClick={onClose}>
            Close
          </Button>
          <Button variant="brand" onClick={() => void save()} disabled={saving} data-testid="deal-save">
            Save
          </Button>
        </>
      }
    >
      <FormGrid>
        <Field label="Company" htmlFor="deal-company" required>
          <Input id="deal-company" list="deal-company-clients" autoComplete="off" value={d.company} onChange={(e) => set("company", e.target.value)} />
          <datalist id="deal-company-clients">
            {(typed.length >= 2 ? matches.data?.rows ?? [] : []).map((c) => (
              <option key={c.id} value={c.name} />
            ))}
          </datalist>
        </Field>
        <Field label="Contact (name, email, phone)" htmlFor="deal-contact">
          <Input id="deal-contact" value={d.contact ?? ""} onChange={(e) => set("contact", e.target.value)} />
        </Field>
        {/* Dad #1295: Client on the second row, under the contact. */}
        <Field label="Received" htmlFor="deal-received" required>
          <Input id="deal-received" type="date" value={d.receivedDate} onChange={(e) => set("receivedDate", e.target.value)} />
        </Field>
        <Field label="Client" htmlFor="deal-client">
          <Input id="deal-client" value={d.client ?? ""} onChange={(e) => set("client", e.target.value)} />
        </Field>
        <Field label="Subject" htmlFor="deal-subject" required wide>
          <Input id="deal-subject" value={d.subject} onChange={(e) => set("subject", e.target.value)} />
        </Field>
        {/* Dad #1325: free Project field after Subject. */}
        <Field label="Project" htmlFor="deal-project">
          <Input id="deal-project" list="deal-project-list" autoComplete="off" value={d.project ?? ""} onChange={(e) => set("project", e.target.value)} />
          <datalist id="deal-project-list">
            {(typedProject.length >= 2 ? projects.data?.rows ?? [] : []).map((p) => (
              <option key={p.id} value={`${p.code} - ${p.description}`} label={p.clientName} />
            ))}
          </datalist>
        </Field>
        {/* Dad #1470: free Margin field, also a list column. */}
        <Field label="Margin" htmlFor="deal-margin">
          <Input id="deal-margin" value={d.margin ?? ""} onChange={(e) => set("margin", e.target.value)} />
        </Field>
        <Field label="Source" htmlFor="deal-source">
          <Select id="deal-source" value={d.source} onChange={(e) => set("source", e.target.value as Draft["source"])}>
            {DEAL_SOURCES.map((s) => (
              <option key={s} value={s}>
                {DEAL_SOURCE_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Stage" htmlFor="deal-stage">
          <Select id="deal-stage" value={d.stage} onChange={(e) => set("stage", e.target.value as Draft["stage"])}>
            {DEAL_STAGES.map((s) => (
              <option key={s} value={s}>
                {DEAL_STAGE_LABEL[s]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Reminder" htmlFor="deal-reminder" hint="The list puts the earliest reminders on top and shows them in red when due.">
          <Input id="deal-reminder" type="date" value={d.reminderDate ?? ""} onChange={(e) => set("reminderDate", e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" checked={d.urgent} onChange={(e) => set("urgent", e.target.checked)} data-testid="deal-urgent" /> Urgent
        </label>
        <Field label="Notes" htmlFor="deal-notes" wide>
          <Textarea id="deal-notes" rows={6} value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="Paste the email, write what was agreed, next steps…" />
        </Field>
      </FormGrid>
      <ErrorBox message={error} />
      <div className="mt-4">{d.id ? <AttachmentsCard entityType="deal" entityId={d.id} title="Negotiation files" /> : <p className="text-xs text-muted">Save first, then add files (offers, drawings, emails as PDF).</p>}</div>
    </Modal>
  );
}
