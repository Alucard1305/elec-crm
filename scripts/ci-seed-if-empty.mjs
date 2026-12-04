/** Seeds the production database once, when it has no divisions yet. */
import { execFileSync } from "node:child_process";

const run = (args) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
const out = JSON.parse(run(["d1", "execute", "DB", "--remote", "--json", "--command", "SELECT COUNT(*) AS n FROM divisions"]));
const n = out?.[0]?.results?.[0]?.n ?? 0;
if (n > 0) {
  console.log(`Database already has ${n} divisions; not seeding.`);
} else {
  console.log("Empty database: loading divisions and demo data…");
  execFileSync("npx", ["tsx", "scripts/build-seed.ts"], { stdio: "inherit" });
  run(["d1", "execute", "DB", "--remote", "--yes", "--file=seed/seed.sql"]);
  console.log("Seed loaded.");
}
