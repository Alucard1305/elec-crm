/**
 * Elec Qatar Group CRM — Cloudflare Worker entry point.
 * Serves the JSON API under /api/*. Everything else is the React app (static assets).
 */
import { Hono } from "hono";
import type { AppEnv } from "./env";
import { AuthError, getAccessEmail } from "./lib/auth";
import { loadCurrentUser, userIdFromAccessEmail } from "./lib/users";
import { sessionUserId } from "./lib/sessions";
import { core } from "./routes/core";
import { clients } from "./routes/clients";
import { suppliers } from "./routes/suppliers";
import { products } from "./routes/products";
import { projects } from "./routes/projects";
import { search } from "./routes/search";
import { documents } from "./routes/documents";
import { approvals } from "./routes/approvals";
import { links, publicLinks } from "./routes/links";
import { email } from "./routes/email";
import { attachmentsApi } from "./routes/attachments";
import { money } from "./routes/money";
import { expenses } from "./routes/expenses";
import { amc } from "./routes/amc";
import { profit } from "./routes/profit";
import { people } from "./routes/people";
import { letters } from "./routes/letters";
import { deals } from "./routes/deals";
import { estimateCosts } from "./routes/estimate-costs";
import { rentals } from "./routes/rentals";
import { DocError } from "./lib/documents";
import { admin } from "./routes/admin";
import { authPublic, account } from "./routes/auth";

const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true }));
app.route("/auth", authPublic);
app.route("/public", publicLinks);

// Every other API call needs a signed-in user: password session first, then Cloudflare Access (if switched on).
app.use("*", async (c, next) => {
  try {
    let userId = await sessionUserId(c, c.env.DB);
    if (!userId) {
      let ctx: { access?: unknown } | undefined;
      try {
        ctx = c.executionCtx as unknown as { access?: unknown };
      } catch {
        ctx = undefined;
      }
      const email = await getAccessEmail(c.req.raw, c.env, ctx as Parameters<typeof getAccessEmail>[2]);
      if (email) userId = await userIdFromAccessEmail(c.env.DB, email);
    }
    if (!userId) throw new AuthError("login_required", "Please log in.");
    c.set("user", await loadCurrentUser(c.env.DB, userId));
  } catch (e) {
    if (e instanceof AuthError) return c.json({ error: e.message, code: e.code }, e.code === "disabled" ? 403 : 401);
    throw e;
  }
  await next();
});

app.route("/", core);
app.route("/account", account);
app.route("/clients", clients);
app.route("/suppliers", suppliers);
app.route("/products", products);
app.route("/projects", projects);
app.route("/search", search);
app.route("/docs", documents);
app.route("/", approvals);
app.route("/", links);
app.route("/", email);
app.route("/", attachmentsApi);
app.route("/", money);
app.route("/", expenses);
app.route("/", amc);
app.route("/", profit);
app.route("/", people);
app.route("/", letters);
app.route("/", deals);
app.route("/", estimateCosts);
app.route("/", rentals);
app.route("/admin", admin);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
  if (err instanceof DocError) return c.json({ error: err.message }, err.status);
  console.error(err);
  return c.json({ error: "Something went wrong. Please try again." }, 500);
});

export default app;
