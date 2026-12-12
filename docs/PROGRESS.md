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

## Phase 2 — Sales & money ✅ (04 Dec 2026)

Done
- Approvals: approvers per division (Admin › Approvers, Super Admins if none), submit / approve /
  reject (reason required) / recall, "Approve now" for approvers, Pending approvals page with
  mobile Yes/No cards, notifications bell with list. Numbers YY-NNN are given at first approval.
- Estimates, client POs, invoices (advance %, progress %, final with previous advances deducted),
  delivery notes (stock out on approval, back on cancel). One-click conversions, revisions with
  REV. N and side-by-side compare, copy, internal cost and margin per line.
- PDFs in the browser (A4, division logo, stamp only when approved, "DRAFT – NOT VALID" watermark,
  bank details on invoices), secure links `/d/<token>` valid 60 days.
- Banks and cash: accounts with balances (QAR total with exchange rates), manual money in/out,
  transfers, cancel entries (crossed out, never deleted), pending cheques.
- Payments received: allocation to invoices (oldest first button), cheques pending → cleared or
  bounced, approval, invoice balances and payment status recomputed.
- Owner dashboard: unpaid invoices KPI + list by days late, invoiced vs collected chart per month /
  per year, uncompleted estimates, cash per bank with pending cheques, pending approvals.
- Email: "Email" on approved documents, recipients from client contacts, template text, secure link,
  email log + timeline entry. Opens the user's email app until `RESEND_API_KEY` is set.
- Import: past invoices and past payments.
- Tests: 48 unit tests, e2e estimate → PO → invoice → payment → dashboard.

Waiting on Alberto
- Switch on R2 (scans and attachments).
- Choose the email service (Resend recommended; then add the `RESEND_API_KEY` secret and verify each
  division's sending domain).

## Phase 3 — Purchasing, expenses, AMC, profit ✅ (08 Dec 2026)

Done
- RFQs to suppliers: from scratch or from an estimate's items, PDF and email like other documents,
  supplier reply (price and lead time per line, reply reference), views "awaiting reply"/"replied".
- Supplier POs (QAR/EUR/USD with exchange rate) from an RFQ reply or from scratch, with the sample
  PO's Object, Delivery, Goods, Payment and ATT.; goods receipt (partial allowed) puts the products
  into stock with a stock movement; payments to the supplier counted on the PO.
- Expenses on a project code: cash / transfer / cheque from a bank or cash account of the project's
  division, receipt upload, approval, numbering, bank entry (cheques when cleared), cancel.
- AMC contracts: start/end, monthly / quarterly / twice a year / yearly, visits per period, visit
  schedule, visit done (date, technician, report) / skipped, draft AMC invoice per period or per
  visit, renew, cancel. Home card: contracts to renew and late visits.
- Profit: revenue vs cost (supplier POs, expenses, goods from stock) per project, client and
  division in QAR. Reports › Profit with year filter and CSV export, project page card, Home card.
- Files can be attached to RFQs, supplier POs, expenses and AMC contracts.
- Tests: 56 unit tests, e2e RFQ → reply → PO → receipt → expense and AMC visit → invoice → report.

Known limits
- Outgoing expense cheques are not yet listed with pending cheques on the Banks page and Home.
- A renewed AMC contract stays on the same project code.

## Phase 4 — People, letters, admin & polish ✅ (08 Dec 2026)

Done
- Employees: list (active, terminated, missing IBAN, QID/passport expiring in 60 days), record page
  with attendance, salaries and files; import from Excel.
- Attendance per division and month: edit on screen or import a monthly Excel sheet (month taken
  from the sheet or chosen once). Locked once that month's salaries are submitted.
- Salary runs: prepared from attendance, line adjustments on drafts, approval and numbering, bank
  transfer Excel (IBAN, amount, reference), payment from a QAR account of the division (bank entry),
  cancel. Rules editable in Admin › Salary rules.
- Letters: rich text editor (bold, italic, underline, lists), templates with {client}, {contact},
  {project}, {date}, {company}, to a client, a supplier or "to whom it may concern", approval and
  numbering, revisions (REV. 1 keeps the number), PDF on the letterhead with stamp, email and secure link,
  enclosures.
- Admin: permissions matrix per person (tab × division: edit / view only / hidden), division
  letterhead details and colours, sender emails, email templates, salary rules, audit log, Export
  everything to Excel. Files on records now follow the record's permissions.
- Backups: weekly database copy to R2 (12 weeks kept), restore guide in the README.
- `scripts/clear-business-data.sql` removes the demo data before the real import.
- Tests: 86 unit tests.

Skipped / known limits
- Arabic translation (not needed for now).
- Logo and stamp images are changed by a developer, not in Admin.
- In "All Divisions", a tab shows the best level any division gives; actions are still checked per
  division by the server.
- The weekly backup deletes the copy from exactly 12 weeks earlier; a missed week leaves one extra
  old copy behind.

Before go-live
- Run `scripts/clear-business-data.sql` (see the README), then import in this order: clients,
  suppliers, products, projects, past invoices, past payments, employees, attendance.

## After Phase 4
- Rent invoicing (Dad #842 #844 #846), migration 0025, branch dad-rent-invoicing, not deployed (12 Dec 2026).
