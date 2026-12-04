/**
 * Elec Qatar Group CRM — Cloudflare Worker entry point.
 * Serves the JSON API under /api/*. Everything else is the React app (static assets).
 */
import { Hono } from "hono";
import type { AppEnv } from "./env";
import { AuthError, getVerifiedEmail } from "./lib/auth";
import { loadCurrentUser } from "./lib/users";
import { core } from "./routes/core";
import { clients } from "./routes/clients";
import { search } from "./routes/search";
import { admin } from "./routes/admin";

const app = new Hono<AppEnv>().basePath("/api");

app.get("/health", (c) => c.json({ ok: true }));

// Every other API call needs a signed-in user.
app.use("*", async (c, next) => {
  try {
    let ctx: { access?: unknown } | undefined;
    try {
      ctx = c.executionCtx as unknown as { access?: unknown };
    } catch {
      ctx = undefined; // no execution context (tests)
    }
    const email = await getVerifiedEmail(c.req.raw, c.env, ctx as Parameters<typeof getVerifiedEmail>[2]);
    c.set("user", await loadCurrentUser(c.env.DB, email));
  } catch (e) {
    if (e instanceof AuthError) {
      const status = e.code === "access_not_configured" ? 503 : e.code === "disabled" ? 403 : 401;
      return c.json({ error: e.message, code: e.code }, status);
    }
    throw e;
  }
  await next();
});

app.route("/", core);
app.route("/clients", clients);
app.route("/search", search);
app.route("/admin", admin);

app.notFound((c) => c.json({ error: "Not found" }, 404));
app.onError((err, c) => {
  console.error(err);
  return c.json({ error: "Something went wrong. Please try again." }, 500);
});

export default app;
