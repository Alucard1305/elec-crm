import { afterEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import type { AppEnv } from "../../src/worker/env";
import type { CurrentUser } from "../../src/shared/types";
import { email } from "../../src/worker/routes/email";
import { createD1 } from "./sqlite-adapter";

const owner = { id: 1, email: "owner@example.com", name: "Owner", isSuperAdmin: true, isAdmin: false, defaultDivisionId: null, hasPassword: true, mustChangePassword: false, permissions: {}, approverDivisionIds: [] } as CurrentUser;

function setup(env: Record<string, unknown>) {
  const { d1, raw } = createD1();
  raw.exec(`
    INSERT INTO users (id, email, name, is_super_admin) VALUES (1, 'owner@example.com', 'Owner', 1);
    INSERT INTO divisions (id, slug, name, legal_name, email) VALUES (2, 'eq-technical', 'EQ Technical', 'EQ Technical W.L.L.', 'info@eq-technical.com');
    INSERT INTO clients (id, code, name) VALUES (1, '10357', 'Vendome');
    INSERT INTO estimates (id, division_id, client_id, status, number, doc_date, currency, total) VALUES (1, 2, 1, 'approved', '26-001', '2026-12-09', 'QAR', 100000);
  `);
  const app = new Hono<AppEnv>();
  app.use("*", async (c, next) => {
    c.set("user", owner);
    await next();
  });
  app.route("/", email);
  return (json: unknown) => app.request("/docs/estimate/1/email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(json) }, { DB: d1, ...env } as never);
}

const msg = { to: ["client@example.com"], cc: [], subject: "Estimate 26-001", body: "Dear Sir,\nPlease receive our estimate.\nYou can view it here: {link}\nBest regards" };
const attachment = { fileName: "Estimate-26-001.pdf", base64: "JVBERi0xLjQK" };

describe("send by email (Dad #594)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("attaches the PDF and leaves out the link line when sent through Resend", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: "re_1" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await setup({ RESEND_API_KEY: "test" })({ ...msg, attachment });
    expect(((await res.json()) as { status: string }).status).toBe("sent");
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body) as { text: string; attachments: unknown };
    expect(sent.attachments).toEqual([{ filename: "Estimate-26-001.pdf", content: "JVBERi0xLjQK" }]);
    expect(sent.text).toBe("Dear Sir,\nPlease receive our estimate.\nBest regards");
  });

  it("keeps the link for the email app and refuses a bad file name", async () => {
    const send = setup({});
    const ok = (await (await send({ ...msg, attachment })).json()) as { status: string; mailto: string };
    expect(ok.status).toBe("mail_app");
    expect(decodeURIComponent(ok.mailto)).toContain("/d/");
    expect((await send({ ...msg, attachment: { ...attachment, fileName: "../x.exe" } })).status).toBe(400);
  });
});
