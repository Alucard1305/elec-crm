import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { likePattern, pagedList, pageQuery, Where } from "../lib/http";
import { auditStatement, canEditModule, canViewModule, firstIssue, notPrivate, notPrivateClientOf, privateExpr } from "../lib/entity";
import { allocateNumber } from "../lib/numbering";
import { DocError, approvalActionStatement, canApprove, closeRequestsStatement, notifyApproversStatement, notifyUserStatement } from "../lib/documents";
import { numberingYear } from "../../shared/numbering";
import { sanitizeLetterHtml } from "../../shared/people";
import { todayInQatar } from "../../shared/format";

/** Letters on the division letterhead (SPEC §6 Communication): templates, approval, numbering, revisions. */
export const letters = new Hono<AppEnv>();

const MODULE = "letters";

/** Letter + recipient (client or supplier, with address) for record page, PDF and public link. */
export const LETTER_SELECT = `SELECT l.*, ${privateExpr("c", "p")} OR COALESCE(s.super_admin_only, 0) = 1 AS is_private, v.name AS division_name,
    COALESCE(c.code, s.code) AS party_code, COALESCE(c.name, s.name) AS party_name, COALESCE(c.address, s.address) AS party_address,
    COALESCE(c.city, s.city) AS party_city, COALESCE(c.po_box, s.po_box) AS party_po_box, COALESCE(c.country, s.country) AS party_country,
    COALESCE(ct.title, sct.title) AS contact_title, COALESCE(ct.name, sct.name) AS contact_name,
    p.code AS project_code, p.description AS project_name
  FROM letters l JOIN divisions v ON v.id = l.division_id
  LEFT JOIN clients c ON c.id = l.client_id LEFT JOIN suppliers s ON s.id = l.supplier_id
  LEFT JOIN contacts ct ON ct.id = l.contact_id AND l.client_id IS NOT NULL
  LEFT JOIN supplier_contacts sct ON sct.id = l.contact_id AND l.supplier_id IS NOT NULL
  LEFT JOIN projects p ON p.id = l.project_id`;

interface LetterRow {
  id: number;
  division_id: number;
  number: string | null;
  number_year: number | null;
  number_seq: number | null;
  revision: number;
  revision_group_id: number | null;
  is_latest_revision: number;
  status: string;
  doc_date: string;
  subject: string | null;
  body: string;
  client_id: number | null;
  contact_id: number | null;
  supplier_id: number | null;
  project_id: number | null;
  template_id: number | null;
  submitted_by: number | null;
}

const letterSchema = z
  .object({
    divisionId: z.number().int().positive("Choose the division"),
    docDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose the date"),
    subject: z.string().trim().min(1, "Write the subject").max(300),
    body: z.string().max(100_000),
    clientId: z.number().int().positive().nullable().optional(),
    supplierId: z.number().int().positive().nullable().optional(),
    contactId: z.number().int().positive().nullable().optional(),
    projectId: z.number().int().positive().nullable().optional(),
    templateId: z.number().int().positive().nullable().optional(),
  })
  .refine((v) => !(v.clientId && v.supplierId), "A letter goes to a client or a supplier, not both.");
type LetterInput = z.infer<typeof letterSchema>;

/** Checks the project belongs to the division (and the client), and the contact to the recipient. */
async function checkLetter(db: D1Database, v: LetterInput) {
  const [proj, contact] = await db.batch([
    db.prepare("SELECT division_id, client_id FROM projects WHERE id = ?1").bind(v.projectId ?? 0),
    v.supplierId
      ? db.prepare("SELECT supplier_id AS party FROM supplier_contacts WHERE id = ?1").bind(v.contactId ?? 0)
      : db.prepare("SELECT client_id AS party FROM contacts WHERE id = ?1").bind(v.contactId ?? 0),
  ]);
  if (v.projectId) {
    const p = proj?.results?.[0] as { division_id: number; client_id: number } | undefined;
    if (!p) throw new DocError(400, "Choose a valid project.");
    if (p.division_id !== v.divisionId) throw new DocError(400, "The project belongs to another division.");
    if (v.clientId && p.client_id !== v.clientId) throw new DocError(400, "The project belongs to another client.");
  }
  if (v.contactId) {
    const ct = contact?.results?.[0] as { party: number } | undefined;
    if (!ct || ct.party !== (v.supplierId ?? v.clientId)) throw new DocError(400, "The contact belongs to another client or supplier.");
  }
  const body = sanitizeLetterHtml(v.body);
  if (!body.replace(/<[^>]+>/g, "").trim()) throw new DocError(400, "Write the letter.");
  return body;
}

const listQuery = pageQuery.extend({
  q: z.string().trim().max(100).optional(),
  view: z.string().optional(),
  divisionId: z.coerce.number().int().optional(),
  clientId: z.coerce.number().int().optional(),
  supplierId: z.coerce.number().int().optional(),
  projectId: z.coerce.number().int().optional(),
  sort: z.string().optional(),
  dir: z.enum(["asc", "desc"]).default("desc"),
});

letters.get("/letters", async (c) => {
  const q = listQuery.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const user = c.get("user");
  const w = new Where().raw("l.is_latest_revision = 1");
  if (p.divisionId) w.add((n) => `l.division_id = ${n(p.divisionId)}`);
  if (p.clientId) w.add((n) => `l.client_id = ${n(p.clientId)}`);
  if (p.supplierId) w.add((n) => `l.supplier_id = ${n(p.supplierId)}`);
  if (p.projectId) w.add((n) => `l.project_id = ${n(p.projectId)}`);
  if (!user.isSuperAdmin) {
    const hidden = Object.entries(user.permissions[MODULE] ?? {}).filter(([, l]) => l === "none").map(([d]) => Number(d));
    if (hidden.length) w.raw(`l.division_id NOT IN (${hidden.join(",")})`);
  }
  if (p.q) {
    w.add((n) => {
      const pre = n(likePattern(p.q!, "prefix"));
      const any = n(likePattern(p.q!, "contains"));
      return `(l.number LIKE ${pre} ESCAPE '\\' OR l.subject LIKE ${any} ESCAPE '\\' OR c.name LIKE ${any} ESCAPE '\\' OR s.name LIKE ${any} ESCAPE '\\' OR c.code LIKE ${pre} ESCAPE '\\')`;
    });
  }
  w.raw(notPrivate(user, "c", "s")).raw(notPrivateClientOf(user, "p"));
  if (p.view === "drafts") w.raw("l.status IN ('draft','rejected')");
  else if (p.view === "pending") w.raw("l.status = 'submitted'");
  else if (p.view === "approved") w.raw("l.status = 'approved'");
  else w.raw("l.status <> 'cancelled'");
  const SORT: Record<string, string> = { docDate: "l.doc_date", number: "l.number_year DESC, l.number_seq", subject: "l.subject", partyName: "partyName", projectCode: "p.code", divisionName: "d.name", status: "l.status" };
  return c.json(
    await pagedList(c.env.DB, {
      select: `l.id, l.number, l.revision, l.status, l.doc_date AS docDate, l.subject, d.name AS divisionName,
               COALESCE(c.name, s.name) AS partyName, COALESCE(c.code, s.code) AS partyCode, CASE WHEN l.supplier_id IS NOT NULL THEN 'supplier' WHEN l.client_id IS NOT NULL THEN 'client' END AS partyType,
               p.code AS projectCode, p.description AS projectName`,
      from: `FROM letters l JOIN divisions d ON d.id = l.division_id LEFT JOIN clients c ON c.id = l.client_id LEFT JOIN suppliers s ON s.id = l.supplier_id
             LEFT JOIN projects p ON p.id = l.project_id ${w.sql}`,
      params: w.params,
      orderBy: `${(p.sort && SORT[p.sort]) || "l.doc_date"} ${p.dir === "asc" ? "ASC" : "DESC"}, l.id DESC`,
      page: p.page,
      pageSize: p.pageSize,
    }),
  );
});

/** Starting values from a project, client or supplier. */
letters.get("/letters/prefill", async (c) => {
  const db = c.env.DB;
  const out: Record<string, unknown> = { docDate: todayInQatar() };
  const projectId = Number(c.req.query("projectId")) || 0;
  const clientId = Number(c.req.query("clientId")) || 0;
  const supplierId = Number(c.req.query("supplierId")) || 0;
  if (projectId) {
    const p = await db.prepare("SELECT p.id, p.code, p.description, p.division_id, p.client_id, p.contact_id, c.name FROM projects p JOIN clients c ON c.id = p.client_id WHERE p.id = ?1").bind(projectId).first<{ id: number; code: string; description: string; division_id: number; client_id: number; contact_id: number | null; name: string }>();
    if (p) Object.assign(out, { projectId: p.id, projectLabel: `${p.code} - ${p.description}`, divisionId: p.division_id, clientId: p.client_id, clientLabel: p.name, contactId: p.contact_id });
  } else if (clientId) {
    const cl = await db.prepare("SELECT id, code, name FROM clients WHERE id = ?1").bind(clientId).first<{ id: number; code: string; name: string }>();
    if (cl) Object.assign(out, { clientId: cl.id, clientLabel: `${cl.code} · ${cl.name}` });
  } else if (supplierId) {
    Object.assign(out, { supplierId });
  }
  return c.json(out);
});

letters.get("/letters/:id{[0-9]+}", async (c) => {
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  const user = c.get("user");
  const l = await db.prepare(`${LETTER_SELECT} WHERE l.id = ?1`).bind(id).first<LetterRow & Record<string, unknown>>();
  if (!l || !canViewModule(user, MODULE, l.division_id) || (l.is_private && !user.isSuperAdmin)) return c.json({ error: "Letter not found." }, 404);
  const group = l.revision_group_id ?? l.id;
  const [revisions, approvals, activity] = await db.batch([
    db.prepare("SELECT id, revision, status, doc_date AS docDate, is_latest_revision AS isLatest FROM letters WHERE id = ?1 OR revision_group_id = ?1 ORDER BY revision DESC").bind(group),
    db.prepare("SELECT a.id, a.action, a.comment, a.created_at AS at, u.name AS userName FROM approval_actions a LEFT JOIN users u ON u.id = a.user_id WHERE a.doc_type = 'letter' AND a.doc_id = ?1 ORDER BY a.id DESC").bind(id),
    db.prepare("SELECT a.id, a.action, a.summary, a.at, u.name AS userName FROM audit_log a LEFT JOIN users u ON u.id = a.user_id WHERE a.entity_type = 'letter' AND a.entity_id = ?1 ORDER BY a.at DESC LIMIT 30").bind(id),
  ]);
  return c.json({ letter: l, revisions: revisions?.results ?? [], approvals: approvals?.results ?? [], activity: activity?.results ?? [], canEdit: canEditModule(user, MODULE, l.division_id), canApprove: canApprove(user, l.division_id) });
});

letters.post("/letters", async (c) => {
  const user = c.get("user");
  const b = letterSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  if (!canEditModule(user, MODULE, v.divisionId)) return c.json({ error: "You cannot write letters in this division." }, 403);
  const db = c.env.DB;
  const body = await checkLetter(db, v);
  const row = await db
    .prepare(
      `INSERT INTO letters (division_id, doc_date, subject, body, client_id, supplier_id, contact_id, project_id, template_id, status, created_by, updated_by)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'draft', ?10, ?10) RETURNING id`,
    )
    .bind(v.divisionId, v.docDate, v.subject, body, v.clientId ?? null, v.supplierId ?? null, v.contactId ?? null, v.projectId ?? null, v.templateId ?? null, user.id)
    .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, divisionId: v.divisionId, entityType: "letter", entityId: row!.id, action: "create", summary: `Wrote letter “${v.subject}” (draft)` }).run();
  return c.json({ id: row!.id }, 201);
});

letters.put("/letters/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = letterSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const db = c.env.DB;
  const old = await db.prepare("SELECT division_id, status, revision FROM letters WHERE id = ?1").bind(id).first<{ division_id: number; status: string; revision: number }>();
  if (!old) return c.json({ error: "Letter not found." }, 404);
  if (!["draft", "rejected"].includes(old.status)) return c.json({ error: "Only drafts can be changed. Use “New revision” on an approved letter." }, 409);
  // A revision keeps its number, so it stays in its division.
  if (old.revision > 0 && v.divisionId !== old.division_id) return c.json({ error: "A revision stays in the division of the original letter." }, 400);
  if (!canEditModule(user, MODULE, old.division_id) || !canEditModule(user, MODULE, v.divisionId)) return c.json({ error: "You cannot change this letter." }, 403);
  const body = await checkLetter(db, v);
  await db.batch([
    db
      .prepare(
        `UPDATE letters SET division_id = ?1, doc_date = ?2, subject = ?3, body = ?4, client_id = ?5, supplier_id = ?6, contact_id = ?7, project_id = ?8, template_id = ?9,
           status = 'draft', updated_at = ?10, updated_by = ?11 WHERE id = ?12`,
      )
      .bind(v.divisionId, v.docDate, v.subject, body, v.clientId ?? null, v.supplierId ?? null, v.contactId ?? null, v.projectId ?? null, v.templateId ?? null, Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, divisionId: v.divisionId, entityType: "letter", entityId: id, action: "update", summary: "Edited letter" }),
  ]);
  return c.json({ ok: true });
});

const actionSchema = z.object({
  action: z.enum(["submit", "approve", "approve_now", "reject", "recall", "cancel", "revise"]),
  comment: z.string().trim().max(1000).nullable().optional(),
});

letters.post("/letters/:id{[0-9]+}/action", async (c) => {
  const user = c.get("user");
  const id = Number(c.req.param("id"));
  const b = actionSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const { action, comment } = b.data;
  const db = c.env.DB;
  const l = await db.prepare("SELECT * FROM letters WHERE id = ?1").bind(id).first<LetterRow>();
  if (!l) return c.json({ error: "Letter not found." }, 404);
  const div = l.division_id;
  const editor = canEditModule(user, MODULE, div);
  const approver = canApprove(user, div);
  const now = Date.now();
  const link = `/letters/${id}`;
  const label = l.number ? `${l.number}${l.revision ? ` REV. ${l.revision}` : ""}` : `Draft #${id}`;
  const stmts: D1PreparedStatement[] = [];
  let summary = "";
  let newId: number | undefined;
  switch (action) {
    case "submit":
      if (!editor) throw new DocError(403, "You cannot submit this letter.");
      if (!["draft", "rejected"].includes(l.status)) throw new DocError(409, "Only drafts can be submitted.");
      stmts.push(
        db.prepare("UPDATE letters SET status = 'submitted', submitted_at = ?1, submitted_by = ?2, rejection_comment = NULL, updated_at = ?1 WHERE id = ?3").bind(now, user.id, id),
        notifyApproversStatement(db, { divisionId: div, title: `Letter to approve`, body: `${user.name ?? user.email}: ${l.subject ?? ""}`, docType: "letter", docId: id, link, exceptUserId: user.id }),
      );
      summary = "Submitted for approval";
      break;
    case "approve":
    case "approve_now": {
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can approve.");
      if (action === "approve" && l.status !== "submitted") throw new DocError(409, "Only submitted letters can be approved.");
      if (action === "approve_now" && !["draft", "rejected", "submitted"].includes(l.status)) throw new DocError(409, "This letter is already decided.");
      const n = l.number ? null : await allocateNumber(db, div, "letter", numberingYear(l.doc_date));
      const number = l.number ?? n!.number;
      if (action === "approve_now" && l.status !== "submitted") stmts.push(approvalActionStatement(db, { divisionId: div, docType: "letter", docId: id, action: "submit", userId: user.id }));
      stmts.push(
        db
          .prepare(
            `UPDATE letters SET status = 'approved', number = ?1, number_year = COALESCE(?2, number_year), number_seq = COALESCE(?3, number_seq),
               approved_at = ?4, approved_by = ?5, submitted_at = COALESCE(submitted_at, ?4), submitted_by = COALESCE(submitted_by, ?5), updated_at = ?4 WHERE id = ?6`,
          )
          .bind(number, n?.year ?? null, n?.seq ?? null, now, user.id, id),
        closeRequestsStatement(db, "letter", id),
        notifyUserStatement(db, { userId: l.submitted_by, divisionId: div, kind: "approved", title: `Letter ${number} approved`, body: l.subject ?? "", docType: "letter", docId: id, link, exceptUserId: user.id }),
      );
      summary = "Approved";
      break;
    }
    case "reject":
      if (!approver) throw new DocError(403, "Only the division's approvers or a Super Admin can reject.");
      if (l.status !== "submitted") throw new DocError(409, "Only submitted letters can be rejected.");
      if (!comment) throw new DocError(400, "Write why the letter is rejected.");
      stmts.push(
        db.prepare("UPDATE letters SET status = 'rejected', rejection_comment = ?1, rejected_at = ?2, rejected_by = ?3, updated_at = ?2 WHERE id = ?4").bind(comment, now, user.id, id),
        closeRequestsStatement(db, "letter", id),
        notifyUserStatement(db, { userId: l.submitted_by, divisionId: div, kind: "rejected", title: `Letter ${label} rejected`, body: comment, docType: "letter", docId: id, link, exceptUserId: user.id }),
      );
      summary = `Rejected: ${comment}`;
      break;
    case "recall":
      if (!editor || l.status !== "submitted") throw new DocError(409, "Only submitted letters can be recalled.");
      stmts.push(db.prepare("UPDATE letters SET status = 'draft', updated_at = ?1 WHERE id = ?2").bind(now, id), closeRequestsStatement(db, "letter", id));
      summary = "Recalled";
      break;
    case "cancel":
      if (l.status === "cancelled") throw new DocError(409, "Already cancelled.");
      if (l.status === "approved" ? !approver : !editor) throw new DocError(403, "Only an approver can cancel an approved letter.");
      stmts.push(db.prepare("UPDATE letters SET status = 'cancelled', updated_at = ?1, updated_by = ?2 WHERE id = ?3").bind(now, user.id, id), closeRequestsStatement(db, "letter", id));
      summary = "Cancelled";
      break;
    case "revise": {
      // SPEC §5: editing an approved document makes REV. n+1 in draft; every revision is kept.
      if (!editor) throw new DocError(403, "You cannot change this letter.");
      if (l.status !== "approved" || !l.is_latest_revision) throw new DocError(409, "Only the latest approved letter can be revised.");
      const group = l.revision_group_id ?? l.id;
      const row = await db
        .prepare(
          `INSERT INTO letters (division_id, project_id, number, number_year, number_seq, revision, revision_group_id, is_latest_revision, status, doc_date, subject, body,
             client_id, supplier_id, contact_id, template_id, created_by, updated_by)
           SELECT division_id, project_id, number, number_year, number_seq, revision + 1, ?2, 1, 'draft', ?3, subject, body, client_id, supplier_id, contact_id, template_id, ?4, ?4
           FROM letters WHERE id = ?1 RETURNING id`,
        )
        .bind(id, group, todayInQatar(), user.id)
        .first<{ id: number }>();
      newId = row!.id;
      stmts.push(
        db.prepare("UPDATE letters SET is_latest_revision = 0, revision_group_id = ?2, updated_at = ?3 WHERE id = ?1").bind(id, group, now),
        auditStatement(db, { userId: user.id, divisionId: div, entityType: "letter", entityId: newId, action: "create", summary: `Revision ${l.revision + 1} of ${label} (draft)` }),
      );
      summary = `New revision REV. ${l.revision + 1} started`;
      break;
    }
  }
  if (["submit", "approve", "approve_now", "reject", "recall"].includes(action)) {
    stmts.push(approvalActionStatement(db, { divisionId: div, docType: "letter", docId: id, action: action === "approve_now" ? "approve" : action, userId: user.id, comment }));
  }
  stmts.push(auditStatement(db, { userId: user.id, divisionId: div, entityType: "letter", entityId: id, action: action === "approve_now" ? "approve" : action, summary }));
  await db.batch(stmts);
  return c.json({ ok: true, id: newId ?? id });
});

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------

const templateSchema = z.object({
  divisionId: z.number().int().positive().nullable().optional(),
  name: z.string().trim().min(1, "Name the template").max(120),
  subject: z.string().trim().max(300).nullable().optional(),
  body: z.string().max(100_000),
});

letters.get("/letter-templates", async (c) => {
  const divisionId = Number(c.req.query("divisionId")) || 0;
  const { results } = await c.env.DB.prepare(
    `SELECT t.id, t.division_id AS divisionId, t.name, t.subject, t.body, d.name AS divisionName FROM letter_templates t LEFT JOIN divisions d ON d.id = t.division_id
     WHERE ?1 = 0 OR t.division_id IS NULL OR t.division_id = ?1 ORDER BY t.name LIMIT 200`,
  )
    .bind(divisionId)
    .all();
  return c.json({ rows: results });
});

/** Templates are shared settings: only users who can edit letters in every division (or a Super Admin) manage them. */
function canManageTemplates(user: Parameters<typeof canEditModule>[0]) {
  return canEditModule(user, MODULE);
}

letters.post("/letter-templates", async (c) => {
  const user = c.get("user");
  if (!canManageTemplates(user)) return c.json({ error: "You cannot change letter templates." }, 403);
  const b = templateSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const db = c.env.DB;
  const row = await db
    .prepare("INSERT INTO letter_templates (division_id, name, subject, body, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?5) RETURNING id")
    .bind(v.divisionId ?? null, v.name, v.subject ?? null, sanitizeLetterHtml(v.body), user.id)
    .first<{ id: number }>();
  await auditStatement(db, { userId: user.id, entityType: "letter_template", entityId: row!.id, action: "create", summary: `Template “${v.name}”` }).run();
  return c.json({ id: row!.id }, 201);
});

letters.put("/letter-templates/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canManageTemplates(user)) return c.json({ error: "You cannot change letter templates." }, 403);
  const b = templateSchema.safeParse(await c.req.json().catch(() => null));
  if (!b.success) return c.json({ error: firstIssue(b.error) }, 400);
  const v = b.data;
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  await db.batch([
    db.prepare("UPDATE letter_templates SET division_id = ?1, name = ?2, subject = ?3, body = ?4, updated_at = ?5, updated_by = ?6 WHERE id = ?7").bind(v.divisionId ?? null, v.name, v.subject ?? null, sanitizeLetterHtml(v.body), Date.now(), user.id, id),
    auditStatement(db, { userId: user.id, entityType: "letter_template", entityId: id, action: "update", summary: `Template “${v.name}”` }),
  ]);
  return c.json({ ok: true });
});

letters.delete("/letter-templates/:id{[0-9]+}", async (c) => {
  const user = c.get("user");
  if (!canManageTemplates(user)) return c.json({ error: "You cannot change letter templates." }, 403);
  const id = Number(c.req.param("id"));
  const db = c.env.DB;
  // Templates are settings, not documents: letters keep their own text, so the template row can go.
  await db.batch([db.prepare("DELETE FROM letter_templates WHERE id = ?1").bind(id), auditStatement(db, { userId: user.id, entityType: "letter_template", entityId: id, action: "delete", summary: "Template deleted" })]);
  return c.json({ ok: true });
});
