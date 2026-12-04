# Progress

## Phase 0 — Foundation ✅ (code complete, 04 Dec 2026)

Done
- Project: one Cloudflare Worker (Hono API + React/Vite app via the Cloudflare Vite plugin), D1 with
  Drizzle migrations, R2 binding, TypeScript strict, ESLint, Vitest, Playwright.
- Database: all 50 tables for every entity in SPEC §6 with indexes on every foreign key and filter
  column (`migrations/0000_init.sql`).
- Demo data (`scripts/build-seed.ts`): 4 divisions with logos, colors and details from the sample
  documents; 15 demo clients (codes 9xxxx, "(Demo)"), contacts, 6 suppliers, 22 products,
  18 projects, 4 AMC contracts, bank and cash accounts, email templates, settings.
- Sign-in: Cloudflare Access (Worker-level identity, or JWT check with ACCESS_TEAM_DOMAIN +
  ACCESS_AUD). Email mapped to `users`; first sign-in becomes Group Super Admin.
- App shell: header with group/division logo, division switcher (All Divisions + 4), global search
  (clients, projects), notifications bell, user menu, navigation tabs with "More" overflow, phone
  drawer menu. Division accent colors switch the whole app.
- Design system: buttons, cards, status pills, form fields (two-column grid, inline errors),
  modal, empty/loading/error states, list view (saved views, search, sort, column chooser, totals
  row, CSV export, pagination, phone cards), record page (highlights panel, path bar, details,
  related lists, activity timeline).
- Formatting helpers (SPEC §4) and number sequence service (YY-NNN, yearly reset, padding,
  starting number, atomic allocation, never backwards) with 16 unit tests.
- Screens that work now: Home (client-code jump, projects per division, cash in each bank),
  Clients list + record page (read-only demo), Admin (divisions, document numbering).
- GitHub Actions: test on every push; deploy to Cloudflare on `main` (creates D1/R2, migrates,
  seeds once).

Waiting on the owner
- Cloudflare account + 2 GitHub secrets, then switch on Access (README › Deploying).
- Switch on R2 before Phase 2.

## After Phase 0
- Live at https://elec-crm.natali-alberto01.workers.dev (04 Dec 2026).
- Sign-in changed to email + password like the Workforce Tracker, with Admin › Users.

- Login with employee code or email; Admin › User access (only Alberto and Claudio for now).
- Client edit + delete, darker menu bar (04 Dec 2026).

## Phase 1 — Clients, products & projects ✅ (04 Dec 2026)

Done
- Shared field definitions (`src/shared/entities.ts`) drive API validation, forms and the import
  wizard; generic form dialog (`components/record/entity-form.tsx`); every create/update/delete
  writes the audit log with the changed fields (`lib/entity.ts`).
- Clients: New client (suggests next free code, 9xxxx demo range ignored), edit, delete (Super
  Admin, soft), contacts add/edit/remove with one primary, saved views (active, with open
  projects, in Qatar, outside Qatar, inactive). Client 360°: contacts, projects with open/completed
  totals and "New project", document lists ready for Phase 2.
- Suppliers: list (views: active, all, Qatar, abroad), record page with contacts and products,
  create/edit/delete.
- Products: list with stock, cost (any currency), selling price (QAR), margin % (cost converted
  with the latest exchange rate), views (in stock, low stock, no price, inactive); record page with
  stock movements; stock edits are recorded as corrections. `GET /api/products/search` is the fast
  search for line items (every word must match code, description or brand; exact code first).
- Projects: code = client code + next number per client (one SQL statement, unique index backstop),
  division, type, status path, dates, client contact; list per division with views; project page
  with cost-vs-revenue placeholder.
- Global search: clients, projects, products, suppliers.
- Import wizard (Admin › Import): .xlsx/.csv/.tab, FileMaker CSV without header row, Mac text
  encoding, auto column matching (English/Italian names), saved matchings, dry-run check with
  errors and "similar name" warnings, duplicates inside the file, skip or update existing records,
  12-row chunks per request (D1 free-plan query limit), progress, stop, problem list download,
  import history. Targets: clients, contacts, suppliers, products, projects.
- Tests: 40 unit tests (formatting, numbering, passwords, import parsing, project codes), e2e for
  the client → contact → project flow and product search.

## Next: Phase 2 — Sales & money
See `docs/PHASE-PROMPTS.md`. Remove demo data (codes 9xxxx) before importing real FileMaker data.
