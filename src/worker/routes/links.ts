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
import { auditStatement, canViewModule } from "../lib/entity";
import { linesSelect } from "../lib/documents";
import { bankDetailsStatement } from "./documents";
import { LETTER_SELECT } from "./letters";

const DIVISION_SELECT = `SELECT id, slug, name, legal_name AS legalName, tagline, activity_line AS activityLine, address, po_box AS poBox, city, country, phone, email, website,
  cr_number AS crNumber, logo_key AS logoKey, stamp_key AS stampKey, primary_color AS primaryColor, accent_color AS accentColor, is_group AS isGroup, sort_order AS sortOrder
  FROM divisions WHERE id = ?1`;

const LINK_DAYS = 60;

/** Random URL-safe token (24 bytes → 32 characters). */
export function newToken(): string {
  const b = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Signed-in users: create a secure link for an approved document (SPEC §9). */
export const links = new Hono<AppEnv>();

links.post("/links", async (c) => {
  const b = z.object({ docType: z.string(), docId: z.number().int().positive() }).safeParse(await c.req.json().catch(() => null));
  if (!b.success || !(b.data.docType === "letter" || isSalesDocType(b.data.docType))) return c.json({ error: "Unknown document." }, 400);
  const type = b.data.docType;
  const cfg = type === "letter" ? { table: "letters", module: "letters" } : SALES_DOCS[type as SalesDocType];
  const user = c.get("user");
  const db = c.env.DB;
  const doc = await db.prepare(`SELECT id, division_id, status, number, is_latest_revision FROM ${cfg.table} WHERE id = ?1`).bind(b.data.docId).first<{ id: number; division_id: number; status: string; number: string | null }>();
  if (!doc) return c.json({ error: "Document not found." }, 404);
  if (!canViewModule(user, cfg.module, doc.division_id)) return c.json({ error: "You do not have access to this division." }, 403);
  if (!APPROVED_STATUSES.includes(doc.status)) return c.json({ error: "Only approved documents can be shared." }, 409);
  const token = newToken();
  const expiresAt = Date.now() + LINK_DAYS * 86_400_000;
  await db.batch([
    db.prepare("INSERT INTO doc_links (token, doc_type, doc_id, expires_at, created_by, updated_by) VALUES (?1, ?2, ?3, ?4, ?5, ?5)").bind(token, type, doc.id, expiresAt, user.id),
    auditStatement(db, { userId: user.id, divisionId: doc.division_id, entityType: type, entityId: doc.id, action: "share", summary: `Created a secure link (valid ${LINK_DAYS} days)` }),
  ]);
  const origin = new URL(c.req.url).origin;
  return c.json({ url: `${origin}/d/${token}`, token, expiresAt }, 201);
});

/** No login: the document behind a link token, without internal fields (costs, internal notes). */
export const publicLinks = new Hono<AppEnv>();

publicLinks.get("/doc/:token{[A-Za-z0-9_-]{20,64}}", async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const link = await db
    .prepare("SELECT id, doc_type, doc_id FROM doc_links WHERE token = ?1 AND revoked_at IS NULL AND expires_at > ?2")
    .bind(c.req.param("token"), now)
    .first<{ id: number; doc_type: string; doc_id: number }>();
  if (!link || !(link.doc_type === "letter" || isSalesDocType(link.doc_type))) return c.json({ error: "This link is not valid or has expired. Please ask us for a new one." }, 404);
  if (link.doc_type === "letter") {
    const doc = await db.prepare(`${LETTER_SELECT} WHERE l.id = ?1`).bind(link.doc_id).first<Record<string, unknown>>();
    if (!doc || !APPROVED_STATUSES.includes(String(doc.status))) return c.json({ error: "This document is no longer available." }, 404);
    for (const k of ["internal_notes", "created_by", "updated_by", "submitted_by", "approved_by", "rejected_by", "rejection_comment", "pdf_key"]) delete doc[k];
    const [, division] = await db.batch([
      db.prepare("UPDATE doc_links SET view_count = view_count + 1, last_viewed_at = ?2 WHERE id = ?1").bind(link.id, now),
      db.prepare(DIVISION_SELECT).bind(doc.division_id),
    ]);
    return c.json({ type: "letter", doc, division: division?.results?.[0] });
  }
  const type: SalesDocType = link.doc_type;
  const cfg = SALES_DOCS[type];
  const doc = await db
    .prepare(
      `SELECT d.*, c.code AS client_code, c.name AS client_name, c.address AS client_address, c.city AS client_city, c.po_box AS client_po_box, c.country AS client_country,
              ct.title AS contact_title, ct.name AS contact_name, p.code AS project_code, p.description AS project_name
       FROM ${cfg.table} d ${PARTY[cfg.party].join} LEFT JOIN projects p ON p.id = d.project_id
       WHERE d.id = ?1`,
    )
    .bind(link.doc_id)
    .first<Record<string, unknown>>();
  if (!doc || !APPROVED_STATUSES.includes(String(doc.status))) return c.json({ error: "This document is no longer available." }, 404);
  for (const k of ["internal_notes", "expected_cost", "created_by", "updated_by", "submitted_by", "approved_by", "rejected_by", "rejection_comment", "lost_reason", "pdf_key", "scan_key"]) delete doc[k];
  const division = await db.prepare(DIVISION_SELECT).bind(doc.division_id).first();
  const stmts: D1PreparedStatement[] = [
    db.prepare("UPDATE doc_links SET view_count = view_count + 1, last_viewed_at = ?2 WHERE id = ?1").bind(link.id, now),
    cfg.linesTable ? db.prepare(linesSelect(type)).bind(link.doc_id) : db.prepare("SELECT 1 WHERE 0"),
    db.prepare("SELECT client_po_number AS clientPoNumber FROM client_purchase_orders WHERE id = ?1").bind(Number(doc.client_po_id) || 0),
    db.prepare("SELECT number FROM invoices WHERE id = ?1").bind(Number(doc.invoice_id) || 0),
    type === "invoice" ? bankDetailsStatement(db, Number(doc.division_id)) : db.prepare("SELECT 1 WHERE 0"),
  ];
  const [, lines, po, inv, banks] = await db.batch(stmts);
  const cleanLines = ((lines?.results ?? []) as Record<string, unknown>[]).map(({ unitCost: _c, stockQty: _s, productId: _p, ...l }) => l);
  return c.json({
    type,
    doc,
    lines: cleanLines,
    related: { clientPo: po?.results ?? [], invoice: inv?.results ?? [], banks: banks?.results ?? [] },
    division,
  });
});
