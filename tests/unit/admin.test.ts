import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { admin } from "../../src/worker/routes/admin";
import { attachmentsApi } from "../../src/worker/routes/attachments";
import { createD1 } from "./sqlite-adapter";
import { loadCurrentUser } from "../../src/worker/lib/users";

const owner: CurrentUser = { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] };

function setup() {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1), (2, 'staff@example.com', 'Staff', 0);
    INSERT INTO divisions (id, slug, name, legal_name) VALUES (1, 'elec-qatar', 'Elec Qatar', 'Elec Qatar W.L.L.'), (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
    INSERT INTO projects (id, division_id, client_id, seq, code, description) VALUES (1, 2, 1, 4, '10357-4', 'AMC VENDOME 2026');
    INSERT INTO attachments (id, entity_type, entity_id, r2_key, file_name) VALUES (1, 'project', 1, 'project/1/x.pdf', 'x.pdf');
  `);
  let user = owner;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    await next();
  });
  app.route("/admin", admin);
  app.route("/", attachmentsApi);
  app.onError((err, c) => c.json({ error: String(err) }, 500));
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) }, { DB: d1 } as never);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> & { error?: string } };
  };
  return { raw, d1, call, as: (u: CurrentUser) => (user = u) };
}

describe("admin", () => {
  it("Admin role (#776): permission rows ignored, Admin area still closed", async () => {
    const { call, raw, as, d1 } = setup();
    raw.exec("INSERT INTO user_permissions (user_id, division_id, module, level) VALUES (2, 1, 'projects', 'none')");
    expect((await call("PUT", "/admin/users/2", { isSuperAdmin: false, isAdmin: true })).status).toBe(200);
    const loaded = await loadCurrentUser(d1, 2);
    expect(loaded.isAdmin).toBe(true);
    expect(loaded.permissions).toEqual({});
    as({ ...owner, id: 2, isSuperAdmin: false, isAdmin: true });
    expect((await call("GET", "/admin/users")).status).toBe(403);
    expect((raw.prepare("SELECT is_admin FROM users WHERE id = 2").get() as { is_admin: number }).is_admin).toBe(1);
  });


  it("saves a permissions matrix that then limits files on records", async () => {
    const { call, raw, as } = setup();
    const rows = [
      { module: "projects", divisionId: 1, level: "edit" },
      { module: "projects", divisionId: 2, level: "view" },
      { module: "clients", divisionId: 1, level: "none" },
      { module: "clients", divisionId: 2, level: "none" },
    ];
    expect((await call("PUT", "/admin/users/2/permissions", { rows })).status).toBe(200);
    expect((await call("PUT", "/admin/users/2/permissions", { rows: [{ module: "admin", divisionId: 1, level: "edit" }] })).status).toBe(400);
    expect(((await call("GET", "/admin/users/2/permissions")).body.rows as unknown[]).length).toBe(4);

    const staff: CurrentUser = { ...owner, id: 2, isSuperAdmin: false, permissions: { projects: { "1": "edit", "2": "view" }, clients: { "1": "none", "2": "none" } } };
    as(staff);
    expect((await call("GET", "/admin/users")).status).toBe(403);
    expect((await call("GET", "/attachments?entityType=project&entityId=1")).status).toBe(200);
    expect((await call("POST", "/attachments/1/remove")).status).toBe(403);
    expect((await call("GET", "/attachments?entityType=client&entityId=1")).status).toBe(404);
    expect((raw.prepare("SELECT status FROM attachments WHERE id = 1").get() as { status: string }).status).toBe("active");
  });

  it("edits division details, templates, senders and salary rules, and logs them", async () => {
    const { call, raw } = setup();
    raw.exec("UPDATE divisions SET default_payment_terms = '30 days' WHERE id = 2");
    const div = { legalName: "EQ Technical W.L.L.", phone: "+974 4444 0000", primaryColor: "#112233", accentColor: "#F2E030", defaultPaymentTerms: "30 days" };
    expect((await call("PUT", "/admin/divisions/2", div)).status).toBe(200);
    expect((await call("PUT", "/admin/divisions/2", { ...div, primaryColor: "red" })).status).toBe(400);
    expect(raw.prepare("SELECT phone, primary_color AS c, default_payment_terms AS t FROM divisions WHERE id = 2").get()).toEqual({ phone: "+974 4444 0000", c: "#112233", t: "30 days" });

    const tpl = { docType: "invoice", divisionId: 2, subject: "Invoice {number}", body: "Dear {contact}" };
    await call("PUT", "/admin/email-templates", tpl);
    await call("PUT", "/admin/email-templates", { ...tpl, subject: "Our invoice {number}" });
    const tpls = (await call("GET", "/admin/email-templates")).body.rows as { subject: string }[];
    expect(tpls.map((t) => t.subject)).toEqual(["Our invoice {number}"]);

    expect((await call("POST", "/admin/sender-emails", { divisionId: 2, address: "Sales@EQ.example", displayName: "EQ Sales" })).status).toBe(201);
    expect((await call("POST", "/admin/sender-emails", { divisionId: 2, address: "sales@eq.example", displayName: "Again" })).status).toBe(409);
    expect(raw.prepare("SELECT is_default FROM division_sender_emails").get()).toEqual({ is_default: 1 });

    expect((await call("PUT", "/admin/salary-rules", { daysPerMonth: 30, hoursPerDay: 8, overtimeBp: 9000, holidayOvertimeBp: 15000 })).status).toBe(400);
    expect((await call("PUT", "/admin/salary-rules", { daysPerMonth: 26, hoursPerDay: 8, overtimeBp: 12500, holidayOvertimeBp: 15000 })).status).toBe(200);
    expect((await call("GET", "/admin/salary-rules")).body.daysPerMonth).toBe(26);

    const audit = await call("GET", "/admin/audit?entityType=division");
    expect((audit.body.rows as unknown[]).length).toBe(2);
    expect(audit.body.hasMore).toBe(false);
  });
});

describe("export", () => {
  it("lists tables without sessions and hides secret columns", async () => {
    const { call, raw } = setup();
    raw.exec("UPDATE users SET password_hash = 'secret-hash' WHERE id = 1");
    const tables = (await call("GET", "/admin/export")).body.tables as string[];
    expect(tables).toContain("invoices");
    expect(tables).not.toContain("sessions");
    expect((await call("GET", "/admin/export/sessions")).status).toBe(404);
    const users = await call("GET", "/admin/export/users");
    const first = (users.body.rows as Record<string, unknown>[])[0]!;
    expect(first.email).toBe("owner@example.com");
    expect(Object.keys(first).some((k) => /password/.test(k))).toBe(false);
    expect(users.body.nextOffset).toBeNull();
  });
});
