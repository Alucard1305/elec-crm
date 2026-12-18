import { describe, expect, it } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { deals } from "../../src/worker/routes/deals";
import { attachmentsApi } from "../../src/worker/routes/attachments";
import { createD1 } from "./sqlite-adapter";
import { sortDeals } from "../../src/shared/deals";

const owner: CurrentUser = { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] };
const admin: CurrentUser = { ...owner, id: 2, isSuperAdmin: false, isAdmin: true };

function setup() {
  const { d1, raw } = createD1();
  raw.exec("INSERT INTO users (id, email, name, is_super_admin, is_admin) VALUES (1, 'owner@example.com', 'Owner', 1, 0), (2, 'juvil@example.com', 'Juvil', 0, 1)");
  let user = owner;
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", user);
    await next();
  });
  app.route("/", deals);
  app.route("/", attachmentsApi);
  const call = async (method: string, path: string, json?: unknown) => {
    const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: json === undefined ? undefined : JSON.stringify(json) }, { DB: d1 } as never);
    return { status: res.status, body: (await res.json()) as never };
  };
  return { raw, call, as: (u: CurrentUser) => (user = u) };
}

const deal = { receivedDate: "2026-12-10", company: "Al Faisal", contact: "x@alfaisal.qa", source: "email", subject: "Chiller quote", stage: "new", urgent: false, reminderDate: "", notes: "" };

describe("deals (#797)", () => {
  it("Super Admin adds and updates; urgent and due reminders sort first, closed last", async () => {
    const { call } = setup();
    const a = await call("POST", "/deals", deal);
    expect(a.status).toBe(201);
    await call("POST", "/deals", { ...deal, company: "Lost Co", stage: "lost", urgent: true });
    await call("POST", "/deals", { ...deal, company: "Urgent Co", urgent: true, reminderDate: "2026-12-12" });
    const id = (a.body as { id: number }).id;
    expect((await call("PUT", `/deals/${id}`, { ...deal, stage: "offer_sent", notes: "sent rev A" })).status).toBe(200);
    expect((await call("PUT", "/deals/999", deal)).status).toBe(404);
    expect((await call("POST", "/deals", { ...deal, company: " " })).status).toBe(400);
    const list = (await call("GET", "/deals")).body as { company: string; stage: string; urgent: boolean }[];
    expect(list.map((d) => d.company)).toEqual(["Urgent Co", "Al Faisal", "Lost Co"]);
    expect(list[1]).toMatchObject({ stage: "offer_sent", urgent: false });
  });

  it("Admin (not Super Admin) cannot see deals or their files", async () => {
    const { call, as, raw } = setup();
    await call("POST", "/deals", deal);
    raw.exec("INSERT INTO attachments (id, entity_type, entity_id, r2_key, file_name) VALUES (1, 'deal', 1, 'deal/1/x.pdf', 'x.pdf')");
    expect((await call("GET", "/attachments?entityType=deal&entityId=1")).status).toBe(200);
    as(admin);
    expect((await call("GET", "/deals")).status).toBe(403);
    expect((await call("PUT", "/deals/1", deal)).status).toBe(403);
    expect((await call("GET", "/attachments?entityType=deal&entityId=1")).status).toBe(404);
  });

  it("Super Admin deletes a deal without files; one with files is refused (Dad #1386)", async () => {
    const { call, as, raw } = setup();
    await call("POST", "/deals", deal);
    await call("POST", "/deals", { ...deal, company: "With files" });
    raw.exec("INSERT INTO attachments (id, entity_type, entity_id, r2_key, file_name) VALUES (1, 'deal', 2, 'deal/2/x.pdf', 'x.pdf')");
    expect((await call("DELETE", "/deals/2")).status).toBe(409);
    expect((await call("DELETE", "/deals/999")).status).toBe(404);
    as(admin);
    expect((await call("DELETE", "/deals/1")).status).toBe(403);
    as(owner);
    expect((await call("DELETE", "/deals/1")).status).toBe(200);
    expect(((await call("GET", "/deals")).body as { company: string }[]).map((d) => d.company)).toEqual(["With files"]);
  });
});

describe("sortDeals (Dad #1297)", () => {
  const d = (company: string, stage: "new" | "won" | "in_progress", reminderDate: string | null) => ({ company, stage, reminderDate, receivedDate: "2026-12-01", subject: "s", project: null, margin: null, source: "email" });
  const rows = [d("beta", "won", "2026-12-20"), d("Alpha", "new", null), d("gamma", "in_progress", "2026-12-18")];
  it("sorts by text without caring about capitals, both ways", () => {
    expect(sortDeals(rows, { key: "company", desc: false }).map((r) => r.company)).toEqual(["Alpha", "beta", "gamma"]);
    expect(sortDeals(rows, { key: "company", desc: true }).map((r) => r.company)).toEqual(["gamma", "beta", "Alpha"]);
  });
  it("sorts stage in pipeline order and puts empty reminders last", () => {
    expect(sortDeals(rows, { key: "stage", desc: false }).map((r) => r.stage)).toEqual(["new", "in_progress", "won"]);
    expect(sortDeals(rows, { key: "reminderDate", desc: true }).map((r) => r.company)).toEqual(["beta", "gamma", "Alpha"]);
  });
  it("keeps the server order without a sort", () => {
    expect(sortDeals(rows, null)).toBe(rows);
  });
});
