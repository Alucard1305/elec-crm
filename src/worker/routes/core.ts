import { Hono } from "hono";
import type { AppEnv } from "../env";
import type { Division } from "../../shared/types";

/** Divisions, current user, notifications count. */
export const core = new Hono<AppEnv>();

core.get("/me", (c) => c.json(c.get("user")));

core.get("/divisions", async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT id, slug, name, legal_name AS legalName, tagline, activity_line AS activityLine, address, po_box AS poBox,
            city, country, phone, email, website, cr_number AS crNumber, vat_number AS vatNumber, logo_key AS logoKey, stamp_key AS stampKey, footer_text AS footerText, primary_color AS primaryColor,
            accent_color AS accentColor, is_group AS isGroup, sort_order AS sortOrder
     FROM divisions WHERE status = 'active' ORDER BY sort_order, id`,
  ).all<Omit<Division, "isGroup"> & { isGroup: number }>();
  return c.json(results.map((d) => ({ ...d, isGroup: !!d.isGroup })));
});

core.get("/notifications/count", async (c) => {
  const row = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM notifications WHERE user_id = ?1 AND read_at IS NULL")
    .bind(c.get("user").id)
    .first<{ n: number }>();
  return c.json({ unread: row?.n ?? 0 });
});

/** Home page data available in Phase 0: projects per division and cash in each bank (SPEC §7 widget 3). */
core.get("/home/summary", async (c) => {
  const divisionId = Number(c.req.query("divisionId")) || null;
  const db = c.env.DB;
  const [projects, banks, clients] = await db.batch([
    db.prepare(
      `SELECT division_id AS divisionId, COUNT(*) AS total,
              SUM(CASE WHEN status IN ('open','in_progress','on_hold') THEN 1 ELSE 0 END) AS open
       FROM projects GROUP BY division_id`,
    ),
    db.prepare(
      `SELECT b.id, b.division_id AS divisionId, d.name AS divisionName, b.kind, b.bank_name AS bankName, b.account_name AS accountName,
              b.currency, b.opening_balance + COALESCE((SELECT SUM(t.amount) FROM bank_transactions t WHERE t.bank_account_id = b.id AND t.status = 'posted'), 0) AS balance,
              COALESCE((SELECT rate_micros FROM exchange_rates r WHERE r.currency = b.currency ORDER BY effective_date DESC LIMIT 1), 1000000) AS rateMicros
       FROM bank_accounts b JOIN divisions d ON d.id = b.division_id
       WHERE b.status = 'active' AND (?1 IS NULL OR b.division_id = ?1)
       ORDER BY d.sort_order, b.kind, b.bank_name`,
    ).bind(divisionId),
    db.prepare("SELECT COUNT(*) AS n FROM clients WHERE status = 'active'"),
  ]);
  type BankRow = { currency: string; balance: number; rateMicros: number };
  const bankRows = (banks?.results ?? []) as BankRow[];
  const totalQar = bankRows.reduce((s, b) => s + (b.currency === "QAR" ? b.balance : Math.round((b.balance * b.rateMicros) / 1_000_000)), 0);
  return c.json({
    projectsByDivision: projects?.results ?? [],
    banks: bankRows,
    totalCashQar: totalQar,
    activeClients: (clients?.results?.[0] as { n: number } | undefined)?.n ?? 0,
  });
});

/** Jump to a client by its code (dashboard "type a client code" box). */
core.get("/clients/by-code/:code", async (c) => {
  const row = await c.env.DB.prepare("SELECT id FROM clients WHERE code = ?1 AND status <> 'deleted'").bind(c.req.param("code").trim()).first<{ id: number }>();
  if (!row) return c.json({ error: "No client with this code." }, 404);
  return c.json(row);
});
