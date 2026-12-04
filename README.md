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

**4. Switch on sign-in (Cloudflare Access)**
Until this is done the app shows "Sign-in is not switched on yet" and nobody can see data.
1. Workers & Pages › **elec-crm** › **Access** tab › **Protect this Worker behind Access**.
2. Choose **All traffic**. As policy choose **Cloudflare account** for now (only you).
3. Click **Apply Access**. If Cloudflare asks you to pick a Zero Trust team name and plan,
   pick any name and the **Free** plan.
4. Open the live address, enter your email, type the code you receive. The first person who signs
   in becomes the **Group Super Admin**.

**Adding colleagues** (dad, sales staff): Zero Trust › **Access › Applications** › the elec-crm
application › **Policies** › edit the policy › add an *Include* rule **Emails** with their
addresses › Save. They sign in with a one-time code sent to their email.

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

Cloudflare D1 keeps 7 days of history (Time Travel): restore with
`npx wrangler d1 time-travel restore elec-crm-db --timestamp=<time>`. Weekly backups to R2 and an
"Export everything to Excel" button come in Phase 4.
