# Elec Qatar Group CRM

The CRM / ERP for the Elec Qatar group (Elec Qatar, EQ Technical, Carlen Pools, Urban Capital).
It runs entirely on Cloudflare's free plan: one Worker serves the app and its API, D1 holds the
database and R2 stores files. The full specification is in [`docs/SPEC.md`](docs/SPEC.md);
progress is tracked in [`docs/PROGRESS.md`](docs/PROGRESS.md) and choices in
[`docs/DECISIONS.md`](docs/DECISIONS.md).

## What is where

| Folder | What it holds |
|---|---|
| `src/client` | The React app (screens, design system) |
| `src/worker` | The API (Hono on Cloudflare Workers) and sign-in check |
| `src/db/schema.ts` | The whole database: every table in SPEC §6 |
| `src/shared` | Code used by both: number/date formatting, document numbering |
| `migrations/` | Database changes, applied in order |
| `scripts/` | Demo data and deploy helpers |
| `tests/unit`, `e2e/` | Automatic tests |

## Deploying (first time, about 15 minutes)

Every push to `main` on GitHub tests the code and, if the tests pass, deploys it to Cloudflare.
The deploy creates the database and file storage by itself and loads the 4 divisions with demo data.
It only needs two secrets from you.

**1. Cloudflare account**
1. Sign up at <https://dash.cloudflare.com/sign-up> (free plan).
2. In the left menu click **Compute (Workers) › Workers & Pages** once, so Cloudflare creates your
   `workers.dev` address.
3. Copy your **Account ID**: on the Workers & Pages page it is in the right-hand column
   (or account menu › **Copy account ID**).

**2. API token** (lets GitHub deploy for you)
1. Click your profile icon (top right) › **Profile** › **API Tokens** › **Create Token**.
2. Next to **Edit Cloudflare Workers** click **Use template**.
3. Under *Permissions* click **+ Add more** and choose **Account · D1 · Edit**.
4. Under *Account Resources* choose your account. Click **Continue to summary** › **Create Token**.
5. Copy the token (it is shown only once).

**3. Put both into GitHub**
1. In the GitHub repository open **Settings › Secrets and variables › Actions**.
2. **New repository secret** `CLOUDFLARE_API_TOKEN` = the token.
3. **New repository secret** `CLOUDFLARE_ACCOUNT_ID` = the account ID.
4. Open the **Actions** tab › **Test and deploy** › **Run workflow**. After ~3 minutes the log of
   the *Build and deploy* step ends with the live address, `https://elec-crm.<your-name>.workers.dev`.

**4. Logging in**
People log in with their **employee code or email** and a password, like the Elec Qatar Workforce Tracker.
- **Admin › Users › Add user**: enter the name, email, employee code (optional) and a temporary password, and give the
  password to the person. At their first login they choose their own.
- Employee code for an existing user: **⋯ › Add employee code**.
- Forgotten password: **Admin › Users › ⋯ › Set temporary password**.
- Five wrong passwords lock the account for 15 minutes.
- Leaving someone: **⋯ › Disable account** (they are logged out at once).

## R2 file storage

R2 must be switched on once in the dashboard (**R2 Object Storage › Purchase R2 / Get started**;
the free tier costs nothing but Cloudflare may ask for a card). Phase 0 works without it; PDFs
and uploads (Phase 2) need it. The next deploy creates the bucket automatically.

## Running on your own computer (developers)

```bash
npm install
cp .dev.vars.example .dev.vars     # pretend to be a signed-in user locally
npm run db:reset:local             # create the local database and load demo data
npm run dev                        # open http://localhost:5173
npm test                           # unit tests
npm run test:e2e                   # browser smoke test (desktop + phone)
```

After changing `src/db/schema.ts`, run `npm run db:generate` to create a new migration.

## Backups

There are three safety nets, from quickest to most complete:

1. **Undo the last 7 days (Time Travel).** Cloudflare keeps every change to the database for 7 days.
   To put the whole database back to how it was at a moment:
   `npx wrangler d1 time-travel restore elec-crm-db --timestamp=2026-12-08T10:00:00+03:00`.
   Everything after that moment is lost, so first note what was entered since.
2. **Weekly copy (automatic).** Every Sunday at 02:00 Qatar time GitHub saves the whole database to R2 as
   `backups/YYYY-MM-DD.sql` (workflow *Weekly database backup*; run it by hand from the **Actions** tab
   any time). The last 12 weeks are kept. Uploaded files are never deleted by the app, so they need no copy.
   GitHub pauses scheduled jobs in a repository with no commits for 60 days: if that happens, the
   **Actions** tab shows a button to switch it back on.
3. **Your own Excel copy.** **Admin › Export everything › Export to Excel** downloads every table into
   one Excel file. Keep it somewhere safe; it contains salaries and bank details.

**Restoring a weekly copy** (needs a developer, about 15 minutes):
1. Cloudflare dashboard › **R2** › `elec-crm-files` › `backups/` › download the `.sql` file you want.
2. Load it into a new, empty database and check it:
   ```bash
   npx wrangler d1 create elec-crm-check
   npx wrangler d1 execute elec-crm-check --remote --file=2026-12-06.sql
   ```
3. To make it the live database: export the current one first (`npx wrangler d1 export elec-crm-db --remote --output=before-restore.sql`),
   delete `elec-crm-db` in the dashboard, create it again with the same name, load the file into it as in step 2,
   then run **Actions › Test and deploy › Run workflow** so the app points at the new database.
