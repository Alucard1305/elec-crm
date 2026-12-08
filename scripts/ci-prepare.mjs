/**
 * Run by the GitHub deploy workflow before building.
 * Makes sure the Cloudflare D1 database and R2 bucket exist and writes the database id into
 * wrangler.jsonc, so nobody has to copy ids by hand.
 * If R2 is not switched on in the Cloudflare account yet, the R2 binding is removed for this deploy
 * (Phase 0 does not need it) and a warning is printed.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, appendFileSync } from "node:fs";

const DB_NAME = "elec-crm-db";
const BUCKET = "elec-crm-files";

const wrangler = (args) => execFileSync("npx", ["wrangler", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" }); // Windows: npx is npx.cmd
const warn = (msg) => {
  console.log(`::warning::${msg}`);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `- ⚠️ ${msg}\n`);
};

// 1. D1 database
let dbs = JSON.parse(wrangler(["d1", "list", "--json"]));
let db = dbs.find((d) => d.name === DB_NAME);
if (!db) {
  console.log(`Creating D1 database ${DB_NAME}…`);
  wrangler(["d1", "create", DB_NAME]);
  dbs = JSON.parse(wrangler(["d1", "list", "--json"]));
  db = dbs.find((d) => d.name === DB_NAME);
}
if (!db) throw new Error("Could not create or find the D1 database");
let config = readFileSync("wrangler.jsonc", "utf8");
config = config.replace(/"database_id":\s*"[^"]*"/, `"database_id": "${db.uuid}"`);
console.log(`D1 database: ${DB_NAME} (${db.uuid})`);

// 2. R2 bucket (optional in Phase 0)
let r2ok = false;
try {
  const list = wrangler(["r2", "bucket", "list"]);
  if (!list.includes(BUCKET)) wrangler(["r2", "bucket", "create", BUCKET]);
  r2ok = true;
  console.log(`R2 bucket: ${BUCKET}`);
} catch (e) {
  warn(`R2 is not available yet (${String(e.stderr || e.message).split("\n").find(Boolean)}). Deploying without file storage. Switch on R2 in the Cloudflare dashboard before Phase 2.`);
}
if (!r2ok) config = config.replace(/,\s*"r2_buckets":\s*\[[\s\S]*?\]/, "");

writeFileSync("wrangler.jsonc", config);
