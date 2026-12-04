# How to build the CRM with Claude Code

## Before you start (one time, about 20 minutes)

1. Create free accounts: **Cloudflare** (cloudflare.com), **GitHub** (github.com), and an email
   service such as **Resend** (resend.com) — the last one can wait until Phase 2.
2. Install **Node.js** (LTS version) from nodejs.org and **Git**.
3. Make an empty folder, e.g. `elec-crm`, and inside it a folder `docs/`.
4. Put these files in it:
   - `docs/SPEC.md` ← the SPEC.md file
   - `docs/assets/` ← the four logo PNGs, plus the PO and invoice sample PDFs
5. Open a terminal in the `elec-crm` folder and run `claude`.

## How to run each phase

- Start a **fresh Claude Code session** for each phase (type `/clear` or open a new terminal), so
  each phase fits within your Pro plan limits.
- Paste the phase prompt below. Claude Code will first show you a plan; read it, then approve.
- If you hit the usage limit in the middle of a phase, wait for it to reset and type:
  *"Continue Phase N from where you stopped. Check docs/PROGRESS.md."*
- At the end of each phase, open the app, click through it, and write down anything to change.
  Start the next phase with those changes at the top of the prompt.

---

## Phase 0 — Foundation

```
Read docs/SPEC.md completely. It is the master specification for a multi-division CRM/ERP for
the Elec Qatar group. We will build it in phases; this is Phase 0 (Foundation). I am not an
experienced developer, so explain every command I need to run in simple words and tell me exactly
where to click in Cloudflare when I must do something myself.

Phase 0 scope:
1. Set up the project exactly with the stack in SPEC §2 (one Cloudflare Worker serving a React +
   Vite frontend and a Hono API, D1 with Drizzle migrations, R2 bucket), TypeScript strict,
   ESLint, Vitest, Playwright, and a git repository pushed to my GitHub.
2. Create the full database schema for ALL entities in SPEC §6 now (so later phases don't need
   rewrites), with indexes, plus a seed script with the 4 divisions (logos from docs/assets) and
   realistic demo data.
3. Authentication via Cloudflare Access with email one-time codes (SPEC §2). Walk me through
   enabling it. Map the logged-in email to the users table; make me the Group Super Admin.
4. The application shell and design system from SPEC §3: global header with division switcher,
   global search box (wire it up later), navigation tabs, list-view and record-page components
   (highlights panel, path/stage bar, related lists, activity timeline), forms, number/date
   formatting helpers from SPEC §4, per-division accent colors, responsive mobile layout.
5. Number sequence service (SPEC §4) with unit tests: YY-NNN per division/doc type/year, yearly
   reset, configurable padding and starting number, atomic allocation.
6. Deploy to Cloudflare and give me the live URL.
7. Create docs/PROGRESS.md (what is done, what is next) and docs/DECISIONS.md.

Respect the free-plan rules in SPEC §2. Show me your plan before writing code.
```

## Phase 1 — Clients, products & projects

```
Read docs/SPEC.md, docs/PROGRESS.md and docs/DECISIONS.md. This is Phase 1.

Build, following SPEC §3 design patterns:
1. Clients (shared across divisions, unique client code), Contacts, Suppliers: list views with
   saved filters, record pages, create/edit forms.
2. Products with stock quantity, cost and selling price, units, brands; fast search-as-you-type
   that later phases will reuse in line-item grids.
3. Projects with project code = <client code>-<sequence per client> and description
   (e.g. "10357-4 - AMC VENDOME 2026"), type, status; linked to a division and client.
4. Client 360° page (SPEC §7) with related lists (empty for documents not built yet).
5. Global search (client code, client name, project code, product code; later doc numbers).
6. Excel/CSV Import wizard (SPEC §10) for Clients, Contacts, Suppliers, Products, Projects, with
   column mapping, preview, validation, de-duplication.
7. Audit log and activity timeline for these records.
Add tests, deploy, update docs/PROGRESS.md. Show me your plan first.
```

## Phase 2 — Sales & money (the core flow)

```
Read docs/SPEC.md, docs/PROGRESS.md and docs/DECISIONS.md. This is Phase 2, the most important
phase: the core flow in SPEC §1.

Build:
1. Approval workflow (SPEC §5): Draft → Submitted → Approved/Rejected, two approvers per division
   (either can approve), Super Admin can approve all, notifications, "Pending approvals" list
   that works well on a phone, revisions REV. 0/1/2… with all versions kept and comparable.
2. Estimates with line items (product search, discount, internal cost and margin per line),
   validity, status path, uncompleted-estimates logic.
3. Client Purchase Orders (record client's PO, link to estimate, upload scan).
4. Invoices (advance/progress/final), created in one click from an approved estimate or client
   PO; discount, retention, VAT lines; balance and Unpaid/Partially paid/Paid/Overdue status;
   retention held.
5. Delivery Notes created from client PO/invoice; reduce stock.
6. Bank accounts and cash accounts per division; payments received (transfer, cash, cheque with
   post-dated cheque tracking), allocated to one or many invoices, partial payments; bank
   transactions and live balances.
7. PDF documents generated in the browser for Estimate, Invoice, Delivery Note following SPEC §8
   and matching the samples in docs/assets (division letterhead, stamp only when approved,
   DRAFT watermark otherwise).
8. Email sending (SPEC §9) with the email service, per-division sender addresses, templates,
   secure PDF link, email log. Guide me through verifying the domains.
9. Owner dashboard (SPEC §7): unpaid invoices list + monthly/yearly chart, uncompleted
   estimates, cash in each bank, pending approvals; All Divisions vs single division; jump to a
   client by client code.
10. Extend the import wizard to historical Invoices and Payments.
Money as integer minor units. Unit tests for totals, retention, partial payments and balances;
a Playwright test of estimate → approval → invoice → payment → dashboard. Deploy, update
docs/PROGRESS.md. Show me your plan first.
```

## Phase 3 — Purchasing, AMC & project profit

```
Read docs/SPEC.md, docs/PROGRESS.md and docs/DECISIONS.md. This is Phase 3.

Build:
1. RFQs to suppliers (PDF + email), recording supplier replies and prices.
2. Supplier Purchase Orders matching the PO sample in docs/assets exactly (Object, Delivery,
   Goods, Payment, ATT., footer notes), in QAR/EUR/USD with exchange rate; created from an RFQ
   reply; goods receipt updates stock.
3. Expenses linked to a project code (cash/transfer/cheque, bank account, receipt upload),
   creating bank transactions.
4. AMC contracts: start/end dates, visit frequency (monthly, quarterly, twice a year, yearly),
   auto-generated visit schedule, visit completion, invoicing per visit/period, renewal reminders
   on the dashboard.
5. Project costing: revenue vs cost (supplier POs, expenses, cost of goods delivered), profit and
   margin per project, per client, per division; add a "Profit" report and a dashboard widget.
All through the approval workflow. Tests, deploy, update docs/PROGRESS.md. Plan first.
```

## Phase 4 — People, letters, admin & polish

```
Read docs/SPEC.md, docs/PROGRESS.md and docs/DECISIONS.md. This is Phase 4, the last phase.

Build:
1. Employees (up to ~300) per division.
2. Attendance import from our existing Excel attendance sheets (column mapping), monthly view.
3. Salary runs per division from attendance (basic + allowances + overtime − deductions),
   approval, payment from a bank account, bank-transfer Excel export.
4. Letters with templates, rich text, numbering, approval, PDF on letterhead, email.
5. Full Admin area: permissions matrix (user × division × module: No access/View/Edit, approver
   flag), division branding and sender emails, number sequences, email templates, VAT and
   exchange rates, audit log viewer.
6. Backups: weekly GitHub Action running wrangler d1 export into R2 (keep 12 weeks) and an
   "Export everything to Excel" button; README section on how to restore.
7. Polish: review every screen on desktop and phone, empty states, loading states, error
   messages, keyboard navigation; make sure every UI string is in the translation file ready for
   Arabic later.
Tests, deploy, final README for a non-technical owner. Plan first.
```
