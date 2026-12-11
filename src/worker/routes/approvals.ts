import { Hono } from "hono";
import type { AppEnv } from "../env";
import { PARTY, SALES_DOCS } from "../../shared/documents";
import { notPrivate, notPrivateClientOf } from "../lib/entity";

/** "Pending approvals" list and in-app notifications (SPEC §5). */
export const approvals = new Hono<AppEnv>();

/** Everything waiting for a decision that the current user may approve. */
approvals.get("/approvals", async (c) => {
  const user = c.get("user");
  const divs = user.isSuperAdmin ? null : user.approverDivisionIds;
  if (divs && !divs.length) return c.json({ rows: [] });
  const divFilter = divs ? `AND d.division_id IN (${divs.map(Number).join(",")})` : "";
  const hide = (...aliases: string[]) => `AND ${notPrivate(user, ...aliases)} AND ${notPrivateClientOf(user, "p")}`;
  const parts = Object.values(SALES_DOCS).map(
    (cfg) => `SELECT '${cfg.type}' AS docType, d.id, d.number, d.revision, d.doc_date AS docDate, d.currency, d.total, d.submitted_at AS submittedAt,
                 u.name AS submittedBy, c.code AS clientCode, c.name AS clientName, p.code AS projectCode, p.description AS projectName, dv.name AS divisionName
              FROM ${cfg.table} d ${PARTY[cfg.party].join} LEFT JOIN projects p ON p.id = d.project_id
              JOIN divisions dv ON dv.id = d.division_id LEFT JOIN users u ON u.id = d.submitted_by
              WHERE d.status = 'submitted' ${divFilter} ${hide("c")}`,
  );
  parts.push(
    `SELECT 'payment' AS docType, d.id, d.number, 0 AS revision, d.payment_date AS docDate, d.currency, d.amount AS total, d.submitted_at AS submittedAt,
            u.name AS submittedBy, c.code AS clientCode, c.name AS clientName, p.code AS projectCode, p.description AS projectName, dv.name AS divisionName
     FROM payments_received d JOIN clients c ON c.id = d.client_id LEFT JOIN projects p ON p.id = d.project_id
     JOIN divisions dv ON dv.id = d.division_id LEFT JOIN users u ON u.id = d.submitted_by
     WHERE d.status = 'submitted' ${divFilter} ${hide("c")}`,
  );
  parts.push(
    `SELECT 'expense' AS docType, d.id, d.number, 0 AS revision, d.expense_date AS docDate, d.currency, d.amount AS total, d.submitted_at AS submittedAt,
            u.name AS submittedBy, NULL AS clientCode, COALESCE(s.name, d.description) AS clientName, p.code AS projectCode, p.description AS projectName, dv.name AS divisionName
     FROM expenses d LEFT JOIN suppliers s ON s.id = d.supplier_id LEFT JOIN projects p ON p.id = d.project_id
     JOIN divisions dv ON dv.id = d.division_id LEFT JOIN users u ON u.id = d.submitted_by
     WHERE d.status = 'submitted' ${divFilter} ${hide("s")}`,
  );
  parts.push(
    `SELECT 'salary_run' AS docType, d.id, d.number, 0 AS revision, d.month || '-01' AS docDate, 'QAR' AS currency, d.total_net AS total, d.submitted_at AS submittedAt,
            u.name AS submittedBy, NULL AS clientCode, 'Salaries ' || d.month AS clientName, NULL AS projectCode, NULL AS projectName, dv.name AS divisionName
     FROM salary_runs d JOIN divisions dv ON dv.id = d.division_id LEFT JOIN users u ON u.id = d.submitted_by
     WHERE d.status = 'submitted' ${divFilter}`,
  );
  parts.push(
    `SELECT 'letter' AS docType, d.id, d.number, d.revision, d.doc_date AS docDate, NULL AS currency, NULL AS total, d.submitted_at AS submittedAt,
            u.name AS submittedBy, COALESCE(c.code, s.code) AS clientCode, COALESCE(d.subject, '') || COALESCE(' · ' || c.name, ' · ' || s.name, '') AS clientName,
            p.code AS projectCode, p.description AS projectName, dv.name AS divisionName
     FROM letters d LEFT JOIN clients c ON c.id = d.client_id LEFT JOIN suppliers s ON s.id = d.supplier_id LEFT JOIN projects p ON p.id = d.project_id
     JOIN divisions dv ON dv.id = d.division_id LEFT JOIN users u ON u.id = d.submitted_by
     WHERE d.status = 'submitted' ${divFilter} ${hide("c", "s")}`,
  );
  // One statement per table: D1 allows at most 5 terms in a compound SELECT.
  const db = c.env.DB;
  const out = await db.batch(parts.map((sql) => db.prepare(`${sql} LIMIT 200`)));
  const rows = out
    .flatMap((r) => (r.results ?? []) as { submittedAt: number | null }[])
    .sort((x, y) => (x.submittedAt ?? 0) - (y.submittedAt ?? 0))
    .slice(0, 200);
  return c.json({ rows });
});

approvals.get("/notifications", async (c) => {
  const user = c.get("user");
  const { results } = await c.env.DB.prepare(
    `SELECT id, kind, title, body, link, doc_type AS docType, doc_id AS docId, read_at AS readAt, created_at AS at
     FROM notifications WHERE user_id = ?1 ORDER BY created_at DESC, id DESC LIMIT 40`,
  )
    .bind(user.id)
    .all();
  return c.json({ rows: results });
});

/** Marks one notification (body { id }) or all of them as read. */
approvals.post("/notifications/read", async (c) => {
  const user = c.get("user");
  const body = (await c.req.json().catch(() => ({}))) as { id?: number };
  const db = c.env.DB;
  if (body.id) await db.prepare("UPDATE notifications SET read_at = ?1 WHERE id = ?2 AND user_id = ?3 AND read_at IS NULL").bind(Date.now(), body.id, user.id).run();
  else await db.prepare("UPDATE notifications SET read_at = ?1 WHERE user_id = ?2 AND read_at IS NULL").bind(Date.now(), user.id).run();
  return c.json({ ok: true });
});
