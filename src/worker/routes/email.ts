import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import {
  APPROVED_STATUSES,
  PARTY,
  SALES_DOCS,
  isSalesDocType,
  type SalesDocType,
} from "../../shared/documents";
import { formatDocDate, formatMoney } from "../../shared/format";
import { auditStatement, canViewModule, firstIssue } from "../lib/entity";
import { newToken } from "./links";

/**
 * Send by email (SPEC §9). The email carries a secure link to the PDF.
 * With an email provider configured (RESEND_API_KEY) the Worker sends it; until then the browser
 * opens the user's own email app with everything filled in. Every email is logged on the document.
 */
export const email = new Hono<AppEnv>();

const LINK_DAYS = 60;

export const DEFAULT_SUBJECT = "{title} {number} · {project}";
export const DEFAULT_BODY = `Dear {contact},

Please find our {titleLower} {number} for {project} at this secure link:
{link}

The link works until {linkExpiry}.

Best regards,
{sender}
{company}`;

function fill(template: string, v: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? v[k]! : m));
}

interface DocRow {
  id: number;
  division_id: number;
  status: string;
  number: string | null;
  revision: number;
  currency: string;
  total: number | null;
  subject: string | null;
  client_id: number | null;
  contact_id: number | null;
  party?: "client" | "supplier";
  client_name: string;
  contact_title: string | null;
  contact_name: string | null;
  project_code: string | null;
  project_name: string | null;
  division_name: string;
  legal_name: string;
  division_email: string | null;
}

type EmailDocType = SalesDocType | "letter";
const isEmailDocType = (t: string): t is EmailDocType => t === "letter" || isSalesDocType(t);

/** Permission module, PDF title and the contacts table of the recipient. */
function meta(type: EmailDocType, d: DocRow) {
  if (type === "letter") return { module: "letters", title: "Letter", contactsTable: d.party === "supplier" ? "supplier_contacts" : "contacts", partyCol: d.party === "supplier" ? "supplier_id" : "client_id" };
  const P = PARTY[SALES_DOCS[type].party];
  return { module: SALES_DOCS[type].module, title: SALES_DOCS[type].pdfTitle, contactsTable: P.contactsTable, partyCol: P.col };
}

async function loadDoc(db: D1Database, type: EmailDocType, id: number) {
  if (type === "letter") {
    return db
      .prepare(
        `SELECT d.id, d.division_id, d.status, d.number, d.revision, d.currency, NULL AS total, d.subject, COALESCE(d.client_id, d.supplier_id) AS client_id, d.contact_id,
                CASE WHEN d.supplier_id IS NOT NULL THEN 'supplier' ELSE 'client' END AS party,
                COALESCE(c.name, s.name, '') AS client_name, COALESCE(ct.title, sct.title) AS contact_title, COALESCE(ct.name, sct.name) AS contact_name,
                p.code AS project_code, p.description AS project_name, v.name AS division_name, v.legal_name, v.email AS division_email
         FROM letters d LEFT JOIN clients c ON c.id = d.client_id LEFT JOIN suppliers s ON s.id = d.supplier_id
         LEFT JOIN contacts ct ON ct.id = d.contact_id AND d.client_id IS NOT NULL LEFT JOIN supplier_contacts sct ON sct.id = d.contact_id AND d.supplier_id IS NOT NULL
         LEFT JOIN projects p ON p.id = d.project_id JOIN divisions v ON v.id = d.division_id WHERE d.id = ?1`,
      )
      .bind(id)
      .first<DocRow>();
  }
  return loadSalesDoc(db, type, id);
}

/** client_id / contact_id / client_name hold the supplier for RFQs and supplier POs. */
async function loadSalesDoc(db: D1Database, type: SalesDocType, id: number) {
  const P = PARTY[SALES_DOCS[type].party];
  return db
    .prepare(
      `SELECT d.id, d.division_id, d.status, d.number, d.revision, d.currency, ${SALES_DOCS[type].prices ? "d.total" : "NULL AS total"}, d.subject, d.${P.col} AS client_id, d.${P.contactCol} AS contact_id,
              c.name AS client_name, ct.title AS contact_title, ct.name AS contact_name, p.code AS project_code, p.description AS project_name,
              v.name AS division_name, v.legal_name, v.email AS division_email
       FROM ${SALES_DOCS[type].table} d ${P.join}
       LEFT JOIN projects p ON p.id = d.project_id JOIN divisions v ON v.id = d.division_id WHERE d.id = ?1`,
    )
    .bind(id)
    .first<DocRow>();
}

async function senderFor(db: D1Database, divisionId: number, fallback: string | null) {
  const s = await db
    .prepare("SELECT id, address, display_name AS displayName FROM division_sender_emails WHERE division_id = ?1 ORDER BY is_default DESC, id LIMIT 1")
    .bind(divisionId)
    .first<{ id: number; address: string; displayName: string }>()
    .catch(() => null);
  return s ?? (fallback ? { id: null, address: fallback, displayName: "" } : null);
}

function vars(type: EmailDocType, d: DocRow, senderName: string) {
  const cfg = { pdfTitle: meta(type, d).title };
  const number = `${d.number ?? ""}${d.revision ? ` REV. ${d.revision}` : ""}`;
  return {
    title: cfg.pdfTitle,
    titleLower: cfg.pdfTitle.toLowerCase(),
    number,
    client: d.client_name,
    contact: d.contact_name ? `${d.contact_title ?? ""} ${d.contact_name}`.trim() : "Sir/Madam",
    project: d.subject || (d.project_code ? `${d.project_code} ${d.project_name ?? ""}`.trim() : d.client_name || d.legal_name),
    total: d.total !== null ? formatMoney(d.total) : "",
    currency: d.currency,
    sender: senderName,
    company: d.legal_name,
    division: d.legal_name,
  };
}

email.get("/docs/:type/:id{[0-9]+}/email-draft", async (c) => {
  const type = c.req.param("type");
  if (!isEmailDocType(type)) return c.json({ error: "Unknown document." }, 404);
  const user = c.get("user");
  const db = c.env.DB;
  const d = await loadDoc(db, type, Number(c.req.param("id")));
  if (!d) return c.json({ error: "Document not found." }, 404);
  const m = meta(type, d);
  if (!canViewModule(user, m.module, d.division_id)) return c.json({ error: "You do not have access to this division." }, 403);
  const [contacts, tpl, sender] = await Promise.all([
    db
      .prepare(
        `SELECT id, title, name, email, is_primary AS isPrimary FROM ${m.contactsTable} WHERE ${m.partyCol} = ?1 AND status = 'active' AND email IS NOT NULL AND email <> '' ORDER BY is_primary DESC, name`,
      )
      .bind(d.client_id ?? 0)
      .all<{
        id: number;
        title: string | null;
        name: string;
        email: string;
        isPrimary: number;
      }>(),
    db
      .prepare(
        "SELECT subject, body FROM email_templates WHERE doc_type = ?1 AND (division_id = ?2 OR division_id IS NULL) ORDER BY division_id IS NULL, is_default DESC, id LIMIT 1",
      )
      .bind(type, d.division_id)
      .first<{ subject: string; body: string }>(),
    senderFor(db, d.division_id, d.division_email),
  ]);
  const v = vars(type, d, user.name ?? "");
  // Documents without prices (delivery notes) drop the value sentence of the template.
  const noValue = (t: string) => (d.total === null ? t.replace(/ with a value of \{currency\} \{total\}/, "") : t);
  const to = contacts.results.filter((x) => x.id === d.contact_id).map((x) => x.email);
  if (!to.length && contacts.results[0]) to.push(contacts.results[0].email);
  return c.json({
    contacts: contacts.results,
    to,
    from: sender?.address ?? null,
    subject: fill(noValue(tpl?.subject ?? DEFAULT_SUBJECT), v),
    // {link} and {linkExpiry} are filled when the email goes out.
    body: fill(noValue(tpl?.body ?? DEFAULT_BODY), v),
    canSend: !!c.env.RESEND_API_KEY && !!sender,
  });
});

const addresses = z
  .array(z.string().trim().toLowerCase().email("One of the addresses is not valid"))
  .max(20);

email.post("/docs/:type/:id{[0-9]+}/email", async (c) => {
  const type = c.req.param("type");
  if (!isEmailDocType(type)) return c.json({ error: "Unknown document." }, 404);
  const b = z
    .object({ to: addresses.min(1, "Add at least one recipient"), cc: addresses.default([]), subject: z.string().trim().min(1, "Write a subject").max(300), body: z.string().max(20000),
      // The PDF, rendered in the browser (react-pdf), sent as an attachment when a provider is set up (Dad #594).
      attachment: z.object({ fileName: z.string().regex(/^[\w .-]{1,120}\.pdf$/), base64: z.string().max(14_000_000).regex(/^[A-Za-z0-9+/]+=*$/) }).optional() })
    .safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const user = c.get("user");
  const db = c.env.DB;
  const d = await loadDoc(db, type, Number(c.req.param("id")));
  if (!d) return c.json({ error: "Document not found." }, 404);
  if (!canViewModule(user, meta(type, d).module, d.division_id)) return c.json({ error: "You do not have access to this division." }, 403);
  if (!APPROVED_STATUSES.includes(d.status)) return c.json({ error: "Only approved documents can be emailed." }, 409);

  const token = newToken();
  const expiresAt = Date.now() + LINK_DAYS * 86_400_000;
  const url = `${new URL(c.req.url).origin}/d/${token}`;
  const attach = c.env.RESEND_API_KEY ? b.data.attachment : undefined;
  // With the PDF attached, lines carrying the link are left out instead of filled.
  const body = attach ? b.data.body.replace(/^.*\{link(Expiry)?\}.*\n?/gm, "") : b.data.body.includes("{link}") ? fill(b.data.body, { link: url, linkExpiry: formatDocDate(expiresAt) }) : `${fill(b.data.body, { linkExpiry: formatDocDate(expiresAt) })}\n\n${url}`;
  const sender = await senderFor(db, d.division_id, d.division_email);
  const useProvider = !!c.env.RESEND_API_KEY && !!sender;
  let status = "mail_app";
  let providerId: string | null = null;
  let error: string | null = null;
  if (useProvider) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${c.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: sender!.displayName ? `${sender!.displayName} <${sender!.address}>` : sender!.address, to: b.data.to, cc: b.data.cc.length ? b.data.cc : undefined, reply_to: user.email, subject: b.data.subject, text: body, attachments: attach ? [{ filename: attach.fileName, content: attach.base64 }] : undefined }),
    }).catch((e: unknown) => ({ ok: false, status: 0, json: async () => ({ message: String(e) }) }) as const);
    const out = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    if (res.ok) {
      status = "sent";
      providerId = out.id ?? null;
    } else {
      status = "failed";
      error = out.message ?? `Email service error ${res.status}`;
    }
  }
  const who = [...b.data.to, ...b.data.cc].join(", ");
  await db.batch([
    db.prepare("INSERT INTO doc_links (token, doc_type, doc_id, expires_at, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?5)").bind(token, type, d.id, expiresAt, user.id),
    db
      .prepare(
        `INSERT INTO email_log (division_id, doc_type, doc_id, sender_email_id, from_address, to_addresses, cc_addresses, subject, body, link_token, link_expires_at, provider_id, status, error, sent_at, created_by, updated_by)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?16)`,
      )
      .bind(d.division_id, type, d.id, sender?.id ?? null, sender?.address ?? user.email, b.data.to.join(", "), b.data.cc.join(", ") || null, b.data.subject, body, token, expiresAt, providerId, status, error, status === "sent" ? Date.now() : null, user.id),
    auditStatement(db, {
      userId: user.id,
      divisionId: d.division_id,
      entityType: type,
      entityId: d.id,
      action: "email",
      summary: status === "sent" ? `Emailed to ${who}` : status === "failed" ? `Email to ${who} failed: ${error}` : `Email to ${who} prepared in the email app`,
    }),
  ]);
  if (status === "failed") return c.json({ error: `The email was not sent: ${error}` }, 502);
  const q = (s: string) => encodeURIComponent(s).replace(/%20/g, "%20");
  const mailto = `mailto:${b.data.to.map(encodeURIComponent).join(",")}?${[b.data.cc.length ? `cc=${b.data.cc.map(encodeURIComponent).join(",")}` : "", `subject=${q(b.data.subject)}`, `body=${q(body)}`].filter(Boolean).join("&")}`;
  return c.json({ status, url, mailto: status === "mail_app" ? mailto : null });
});
