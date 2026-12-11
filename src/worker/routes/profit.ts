import { Hono } from "hono";
import { notPrivate } from "../lib/entity";
import { z } from "zod";
import type { AppEnv } from "../env";
import { profitOf } from "../../shared/purchasing";

/**
 * Project costing (SPEC §7, decision 27). All amounts in QAR at each document's stored rate.
 * Revenue: approved invoices before VAT. Cost: approved supplier POs before VAT, approved expenses not paying a PO,
 * and the cost of products delivered on approved delivery notes that were not bought on a PO of the same project.
 */
export const profit = new Hono<AppEnv>();

const DONE = "status NOT IN ('draft', 'submitted', 'rejected', 'cancelled')";
const COST_QAR = `COALESCE(CASE WHEN p.cost_currency = 'QAR' THEN p.cost_price
  ELSE (SELECT p.cost_price * fx.rate_micros / 1000000.0 FROM exchange_rates fx WHERE fx.currency = p.cost_currency ORDER BY fx.effective_date DESC, fx.id DESC LIMIT 1) END, 0)`;

/** One row per document with its part of revenue or cost; `?1`/`?2` are the from/to dates (null = no limit). */
const PARTS = `
  SELECT i.project_id AS pid, (i.total - i.vat_amount) * i.exchange_rate_micros / 1000000.0 AS revenue, 0 AS purchases, 0 AS expenses, 0 AS goods
  FROM invoices i WHERE i.is_latest_revision = 1 AND i.${DONE} AND i.project_id IS NOT NULL AND (?1 IS NULL OR i.doc_date >= ?1) AND (?2 IS NULL OR i.doc_date <= ?2)
  UNION ALL
  SELECT s.project_id, 0, (s.total - s.vat_amount) * s.exchange_rate_micros / 1000000.0, 0, 0
  FROM supplier_purchase_orders s WHERE s.is_latest_revision = 1 AND s.${DONE} AND s.project_id IS NOT NULL AND (?1 IS NULL OR s.doc_date >= ?1) AND (?2 IS NULL OR s.doc_date <= ?2)
  UNION ALL
  SELECT e.project_id, 0, 0, e.amount * e.exchange_rate_micros / 1000000.0, 0
  FROM expenses e WHERE e.status = 'approved' AND e.supplier_po_id IS NULL AND (?1 IS NULL OR e.expense_date >= ?1) AND (?2 IS NULL OR e.expense_date <= ?2)
  UNION ALL
  SELECT n.project_id, 0, 0, 0, l.qty_milli * ${COST_QAR} / 1000.0
  FROM delivery_notes n JOIN delivery_note_lines l ON l.delivery_note_id = n.id JOIN products p ON p.id = l.product_id
  WHERE n.is_latest_revision = 1 AND n.${DONE} AND n.project_id IS NOT NULL AND (?1 IS NULL OR n.doc_date >= ?1) AND (?2 IS NULL OR n.doc_date <= ?2)
    AND NOT EXISTS (SELECT 1 FROM supplier_po_lines sl JOIN supplier_purchase_orders s ON s.id = sl.supplier_po_id
                    WHERE sl.product_id = l.product_id AND s.project_id = n.project_id AND s.is_latest_revision = 1 AND s.${DONE})`;

const GROUPS = {
  project: { key: "pr.id", label: "pr.code || ' - ' || pr.description", extra: "cl.name AS clientName, d.name AS divisionName" },
  client: { key: "cl.id", label: "cl.code || ' · ' || cl.name", extra: "NULL AS clientName, NULL AS divisionName" },
  division: { key: "d.id", label: "d.name", extra: "NULL AS clientName, NULL AS divisionName" },
} as const;

const query = z.object({
  groupBy: z.enum(["project", "client", "division"]).default("project"),
  divisionId: z.coerce.number().int().positive().optional(),
  projectId: z.coerce.number().int().positive().optional(),
  clientId: z.coerce.number().int().positive().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(100).optional(),
  sort: z.enum(["label", "clientName", "revenue", "purchases", "expenses", "goods", "cost", "profit", "marginBp"]).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(2000).default(2000),
});

interface Row {
  id: number;
  label: string;
  clientName: string | null;
  divisionName: string | null;
  revenue: number;
  purchases: number;
  expenses: number;
  goods: number;
}

profit.get("/reports/profit", async (c) => {
  const q = query.safeParse(c.req.query());
  if (!q.success) return c.json({ error: "Invalid query" }, 400);
  const p = q.data;
  const user = c.get("user");
  // One project's costing is part of the project page; anything wider is the Reports module.
  const moduleKey = p.projectId ? "projects" : "reports";
  const hidden = user.isSuperAdmin ? [] : Object.entries(user.permissions[moduleKey] ?? {}).filter(([, l]) => l === "none").map(([d]) => Number(d));
  const where = [
    "(?3 IS NULL OR pr.division_id = ?3)",
    "(?4 IS NULL OR pr.id = ?4)",
    "(?5 IS NULL OR pr.client_id = ?5)",
    ...(hidden.length ? [`pr.division_id NOT IN (${hidden.join(",")})`] : []),
    notPrivate(user, "cl"),
  ].join(" AND ");
  const g = GROUPS[p.groupBy];
  const { results } = await c.env.DB.prepare(
    `SELECT ${g.key} AS id, ${g.label} AS label, ${g.extra},
            CAST(ROUND(SUM(x.revenue)) AS INTEGER) AS revenue, CAST(ROUND(SUM(x.purchases)) AS INTEGER) AS purchases,
            CAST(ROUND(SUM(x.expenses)) AS INTEGER) AS expenses, CAST(ROUND(SUM(x.goods)) AS INTEGER) AS goods
     FROM (${PARTS}) x JOIN projects pr ON pr.id = x.pid JOIN clients cl ON cl.id = pr.client_id JOIN divisions d ON d.id = pr.division_id
     WHERE ${where} GROUP BY ${g.key} LIMIT 2000`,
  )
    .bind(p.from ?? null, p.to ?? null, p.divisionId ?? null, p.projectId ?? null, p.clientId ?? null)
    .all<Row>();
  const needle = p.q?.toLowerCase();
  const key = p.sort ?? "profit";
  const sign = (p.dir ?? "asc") === "asc" ? 1 : -1;
  // Worst profit first by default: those are the projects to look at.
  const rows = results
    .filter((r) => !needle || `${r.label} ${r.clientName ?? ""}`.toLowerCase().includes(needle))
    .map((r) => ({ ...r, ...profitOf(r) }))
    .sort((a, b) => sign * (key === "label" || key === "clientName" ? (a[key] ?? "").localeCompare(b[key] ?? "") : (a[key] ?? -Infinity) - (b[key] ?? -Infinity)));
  const sum = (k: "revenue" | "purchases" | "expenses" | "goods") => rows.reduce((s, r) => s + r[k], 0);
  const totals = { revenue: sum("revenue"), purchases: sum("purchases"), expenses: sum("expenses"), goods: sum("goods") };
  return c.json({ rows: rows.slice((p.page - 1) * p.pageSize, p.page * p.pageSize), total: rows.length, totals: { ...totals, ...profitOf(totals) } });
});
