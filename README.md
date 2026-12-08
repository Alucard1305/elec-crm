# Elec Qatar Group CRM

The office system for the Elec Qatar group: Elec Qatar, EQ Technical, Carlen Pools and Urban Capital.
It keeps clients, suppliers, products and projects, makes estimates, invoices, purchase orders and
letters on each company's letterhead, follows payments and bank balances, and prepares salaries.
It runs on Cloudflare's free plan, so there is no server to look after.

## For the owner

**Opening it.** Go to the CRM address (it ends in `.workers.dev`) on a computer or phone and log in
with your employee code or email and your password. At the top, choose one company or
**All Divisions**.

**Who can do what.** **Admin › User access** lists everyone who can log in. There you add a person,
give them a temporary password, and under **⋯ › Permissions** choose for each tab and company whether
they can edit, only view, or not see it. **Admin › Approvers and VAT** sets who approves each company's
documents (Super Admins can approve everything).

**How a document goes.** Every estimate, invoice, purchase order, payment, expense, salary run and
letter starts as a **draft**. It is **submitted**, then **approved** (or rejected with a reason). Only
approval gives it a number like `26-014`, the stamp, and lets it be emailed. Approved documents are
never changed: you make a revision (REV. 1) or cancel them, and the history stays.

**Moving in the old data.** Do this once, in this order, from **Admin › Import from FileMaker / Excel**:
1. Ask the developer to remove the demo data first (see *Before the real data* below).
2. Clients, then suppliers, then products, then projects.
3. Past invoices, then past payments.
4. Employees, then each month's attendance sheet.

Each import first shows what it will do; nothing is saved until you confirm. Files (scans, signed
copies, photos) are added on each record under **Files**.

**Monthly salaries.** **Employees › Attendance**: choose the company and month, import the sheet or
type the days, then **Prepare salaries**. Check the lines, approve, download the **Bank transfer
Excel**, and once the bank has paid, **Record payment**. The rules (125% overtime, 150% on Fridays and
holidays, one day's basic per unpaid absence) are in **Admin › Salary rules**.

**Keeping a copy.** The database is copied automatically every Sunday. Any time you can also use
**Admin › Export everything › Export to Excel** to keep your own copy. See *Backups* below.

**Something looks wrong?** **Admin › Audit log** shows who changed what and when.

## Before the real data

The first deploy fills the CRM with demo data (clients with codes 9xxxx and "(Demo)", demo banks,
products and documents) so it can be tried out. Before importing the real data, a developer runs:

```bash
node scripts/ci-prepare.mjs   # writes the real database id into wrangler.jsonc
npx wrangler d1 export elec-crm-db --remote --output=before-clear.sql
npx wrangler d1 execute elec-crm-db --remote --file=scripts/clear-business-data.sql
git checkout wrangler.jsonc   # put the placeholder id back
```

This keeps the companies, users, permissions, approvers, templates and settings, and removes every
client, supplier, product, project, document, payment, bank account and employee. Then add the real
bank accounts in **Banks**, set where numbering continues in **Admin › Document numbering**, and import.

## For developers

The full specification is in [`docs/SPEC.md`](docs/SPEC.md); progress is tracked in
[`docs/PROGRESS.md`](docs/PROGRESS.md) and choices in [`docs/DECISIONS.md`](docs/DECISIONS.md).
One Worker serves the app and its API, D1 holds the database and R2 stores files.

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
- **Admin › User access › Add a person**: enter the name, email, employee code (optional) and a temporary password, and give the
  password to the person. At their first login they choose their own.
- Employee code for an existing user: **⋯ › Add employee code**.
- Forgotten password: **Admin › User access › Change password**.
- Five wrong passwords lock the account for 15 minutes.
- Someone leaves: **⋯ › Remove access** (they are logged out at once).

## R2 file storage

R2 must be switched on once in the dashboard (**R2 Object Storage › Purchase R2 / Get started**;
the free tier costs nothing but Cloudflare may ask for a card). Uploaded files and the weekly
backups need it. The next deploy creates the bucket automatically.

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
