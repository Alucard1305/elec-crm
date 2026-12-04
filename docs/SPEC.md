# Elec Qatar Group CRM / ERP — Master Specification

> **For Claude Code:** This is the master specification for the whole system. Keep this file in the
> repository at `docs/SPEC.md` and treat it as the source of truth. Each build phase is requested
> separately (see `PHASE-PROMPTS.md`). Build only what the current phase asks for, but design the
> database and code so that later phases fit without rewrites. When something here is ambiguous,
> pick the simplest reasonable option, note it in `docs/DECISIONS.md`, and continue.

---

## 1. Business context

**Elec Qatar W.L.L.** is a Doha-based group (Office 57, 2nd Floor, Al Mamoura Plaza, Abu Hamour).
It is an EPC / electro-mechanical contractor: industrial boilers, hot water and steam systems,
solar hot water, HVAC (chillers, AHUs, FCUs), MEP contracting, industrial automation, metal
works, explosion-proof AC, swimming pools and facility maintenance. It sells and installs Italian
brands (Riello, Aermec, Unical, Tecnolux, GPE). Clients are mostly companies (hotels, banks,
schools, developers, contractors) and sometimes individuals.

The group has **four divisions**, each a separate company with its own letterhead:

| Division | Legal name on documents | Logo file | Brand colors |
|---|---|---|---|
| Elec Qatar (group + division) | Elec Qatar W.L.L. — "Grade A – Kahramaa Certified" | `logo-elec-qatar.png` | Black #1A1A1A + yellow #F2E030 |
| EQ Technical | E Q Technical Maintenance Trading and Contracting W.L.L. — "Maintenance, Trading & Contracting" | `logo-eq-technical.png` | Black #1A1A1A + yellow #F2E030 |
| Carlen Pools | Carlen Pools Contracting W.L.L. | `logo-carlen.png` | Navy #3A2E73 + sky blue #1BA3E0 |
| Urban Capital | Urban Capital Real Estate | `logo-urban-capital.png` | Red #E0312B |

(Hex values are approximations from the logos; make them editable in Division settings.)

**Users:** the owner plus a few office/sales staff (fewer than 5 today; design for up to ~20).
**Main problem today:** data is duplicated because nothing is linked. Every record must be entered
once and reused everywhere, and any user must be able to find everything about a client or
project from one screen without asking a colleague.

**Core flow (80% of the value):**
1. A client asks for an **Estimate**.
2. Staff open a project, search **Products** (price + stock availability) and build the estimate.
3. Estimate is approved internally, sent as PDF, and confirmed by the client.
4. The client sends their order → recorded as a **Client Purchase Order**.
5. An **Invoice** is issued (advance, progress or final; immediate or deferred payment).
6. A **Delivery Note** is issued for goods delivered.
7. **Payments** (full or partial; transfer, cash or cheque) are recorded against invoices and
   linked to a **Bank** account.

---

## 2. Technology (must run on Cloudflare's free plan)

- **Hosting:** Cloudflare Workers (free plan) serving both the API and the built frontend
  (Workers static assets). One Worker, one repository.
- **Frontend:** React + TypeScript + Vite, Tailwind CSS, shadcn/ui components, TanStack Query,
  TanStack Table, React Hook Form + Zod, Recharts for charts, lucide-react icons.
- **API:** Hono on Workers, TypeScript, Zod validation shared with the frontend.
- **Database:** Cloudflare D1 (SQLite) with Drizzle ORM and versioned migrations.
- **Files:** Cloudflare R2 (generated PDFs, logos, stamps/signatures, attachments, backups).
- **PDF generation:** in the **browser** with `@react-pdf/renderer`, then uploaded to R2.
  Do not generate PDFs on the server (the free plan allows only ~10 ms CPU per request).
- **Email:** a transactional email API with a free tier (for example Resend), called from the
  Worker. Each division can have several verified sender addresses (see §9).
- **Authentication:** prefer **Cloudflare Access** (Zero Trust, free for small teams) in front of
  the app with one-time email codes; the Worker reads the verified user email from the Access
  JWT and maps it to a `users` row for permissions. If Access is not possible, fall back to
  email + password with sessions in D1 (use WebCrypto PBKDF2, keep hashing within CPU limits).
- **Free-plan rules for all code:** keep each API request light (no heavy loops, no server-side
  PDF/image work), paginate every list (50 rows default), add indexes for every foreign key and
  every column used in filters/search, avoid full-table scans, and batch D1 writes.
- **Backups:** (a) D1 Time Travel (7 days on free plan); (b) a weekly **GitHub Action** that runs
  `wrangler d1 export` and stores the SQL dump in R2 (keep 12 weeks); (c) an admin button
  "Export everything to Excel" (generated in the browser).
- **Quality:** TypeScript strict mode, ESLint, Vitest unit tests for money/numbering/approval
  logic, Playwright smoke test for the core flow. Seed script with realistic demo data.

---

## 3. Look and feel — professional enterprise CRM

The app must look like a top-tier enterprise CRM in the style of **Salesforce Lightning**
(layout and interaction patterns), but it is an original design with the Elec Qatar group's own
branding. **Do not use Salesforce's name, logos, icons, illustrations or proprietary assets.**

**Layout**
- **Global header:** group logo, a **Division switcher** ("app launcher" grid: All Divisions,
  Elec Qatar, EQ Technical, Carlen Pools, Urban Capital), a **global search** bar (searches client
  code, client name, project code, document numbers, product codes), notifications bell
  (pending approvals), user menu.
- **Navigation tabs** under the header: Home, Clients, Projects, Estimates, Client POs, Invoices,
  Delivery Notes, Payments, Banks, Products, Suppliers, RFQs, Supplier POs, Expenses, AMC,
  Employees, Letters, Reports, Admin. Tabs the user has no access to are hidden. Overflow goes in
  a "More" menu.
- **List views:** dense data tables with saved filters ("My open estimates", "Unpaid > 60 days"),
  column sorting, column chooser, inline search, status pills, totals row, bulk export to Excel,
  pagination.
- **Record pages:** a **highlights panel** at the top (key fields + primary actions), a **path /
  stage bar** showing status (e.g. Draft → Submitted → Approved → Sent → Accepted), a details
  section in two columns, **related lists** on the right (e.g. a client shows Projects, Estimates,
  Invoices, Payments, Contacts), and an **activity timeline** (created, edited, submitted,
  approved, emailed, paid — with user and time).
- **Forms:** modal or full-page, two-column, inline validation, line-item grid with product
  search-as-you-type, live totals.
- **Branding per division:** when a division is selected, the header accent color and logo switch
  to that division's colors. Neutral base: white cards on a light grey background (#F3F3F3),
  dark slate text, one accent color, rounded-md corners, subtle shadows, Inter or system font.
- **Responsive:** full desktop experience; on phones, lists become cards, record pages stack, and
  the core actions (look up client, view invoice, record payment, approve) work well.
- Dark mode is not required. English only for now, but put every UI string in one translation
  file and use logical CSS properties so **Arabic (right-to-left)** can be added later.

---

## 4. Formatting rules

- **Numbers:** always comma for thousands and dot for decimals: `1,900.00`. Two decimals for
  money; quantities up to 3 decimals.
- **Dates:** `DD-MM-YY` on documents (e.g. `18-11-26`), `DD MMM YYYY` in the app. Time zone
  Asia/Qatar.
- **Currencies:** QAR, EUR, USD. Each client has a default currency (QAR for Qatar clients; EUR or
  USD for foreign clients). Estimates and invoices use the client's currency (normally QAR).
  Supplier purchases can be in QAR, EUR or USD. Store an exchange rate to QAR on every foreign
  currency document so reports can total in QAR.
- **Document numbers:** `YY-NNN` per **division**, per **document type**, per **year**; restarts
  every January (e.g. `26-1002`, then `27-001` on 1 Jan 2027). Padding (default 3) and the
  starting number for the current year are configurable per division and document type, so the
  numbering can continue from the old system. Numbers are allocated atomically when a document is
  first approved, never reused, and never skipped silently. Revisions keep the same number with
  `REV. 0`, `REV. 1`, …

---

## 5. Divisions, users, permissions and approval

- **Group view:** "All Divisions" shows combined dashboards and lists across divisions (with a
  Division column). Selecting a division filters everything to that division.
- **Shared data:** Clients, Contacts, Products and Suppliers are shared by all divisions.
  Each client has a **client code** unique across the whole group (numeric, e.g. `10357`).
- **Per-division data:** documents, document numbering, bank accounts, sender emails, letterhead,
  approvers.
- **Permissions area (Admin):** a matrix per user × division × module with levels
  **No access / View / Edit**, plus an **Approver** flag per division. Default: everyone can
  view and edit everything (owner will tighten later). A **Group Super Admin** (the owner) can do
  everything and manage users, divisions and settings.
- **Approval workflow (every document created by users):**
  - Status flow: `Draft → Submitted → Approved` or `Rejected` (with a required comment).
  - Each division has **two Admins (approvers)**; either one can approve. The Super Admin can
    approve anything.
  - Submitting notifies the division's approvers (in-app + email). Approve/Reject is a simple
    Yes / No with optional comment, available from the notification, the record page and a
    "Pending approvals" list (also usable on phone).
  - Only approved documents can be numbered, stamped, emailed or used downstream (e.g. an invoice
    can only be created from an approved estimate or client PO).
  - Editing an approved document creates a **new revision** (REV. n+1) in Draft, which must be
    approved again. **All revisions are kept** and viewable side by side.
  - Documents that apply: Estimates, Client POs (record), Invoices, Delivery Notes, RFQs,
    Supplier POs, Expenses, Payments, Letters, Salary runs.
- **Audit log:** every create / update / delete / approve / email, with user, time and changed
  fields. Records are never hard-deleted; use "Cancelled"/"Archived" status.

---

## 6. Data model (main entities)

Use integer primary keys, `created_at/updated_at/created_by/updated_by` on every table, and
`division_id` on every per-division table. Names are suggestions.

**Setup**
- `divisions` — name, legal name, tagline, address, phone, email, CR number, logo (R2 key),
  stamp/signature image (R2 key), colors, footer text, default payment terms, VAT number.
- `division_sender_emails` — division, address, display name, verified flag.
- `users`, `user_permissions` (user, division, module, level), `division_approvers`.
- `number_sequences` — division, doc type, year, next number, padding.
- `settings` — VAT default rate (0% today; show "VAT IS NOT CONSIDERED IN THIS INVOICE" when 0),
  exchange rates, email templates.

**Clients and products (shared)**
- `clients` — client code (unique), type (company / individual), name, country, default currency,
  address, PO box, phone, email, CR / tax number, payment terms, credit limit, notes, status.
- `contacts` — client, name, title (e.g. "Mr."), role, phone, email, is_primary. (Documents show
  "ATT. <contact>".)
- `suppliers` — code, name, country, currency, address, contacts, payment terms.
- `products` — code, description, category, brand, unit (PCS, DRUM, SET, LS, M, …), cost price +
  cost currency, selling price (QAR), stock quantity, reorder level, default supplier, active.
- `stock_movements` — product, qty in/out, reason (delivery note, supplier PO receipt, adjustment),
  linked document.

**Projects**
- `projects` — division, client, **sequence per client**, **project code = `<client code>-<seq>`**
  (e.g. `10357-4`), description (e.g. `AMC VENDOME 2026`), full label `10357-4 - AMC VENDOME 2026`,
  type (Supply / Installation / Maintenance / AMC / Other), status, site location, start/end dates.
  Every document and expense is linked to a project.
- `amc_contracts` — project, start date, end date, visit frequency (monthly / quarterly / twice a
  year / yearly), visits per period, value per visit or per period, scope text, renewal reminder.
- `amc_visits` — contract, scheduled date, done date, technician, report notes, invoiced flag.
  Invoices for AMCs are generated per visit/period from the contract.

**Sales documents** (all have: division, project, client, contact, number, revision, status,
dates, currency, exchange rate, payment terms, subject/object, notes, lines, totals, PDF key)
- `estimates` + `estimate_lines` — line: product (optional), code, description (multi-line),
  unit, qty, unit price, discount %, line total. Validity date. Status adds `Sent → Accepted /
  Lost`. **Uncompleted** = not Accepted/Lost/Cancelled.
- `client_purchase_orders` — client's own PO number and date, linked estimate, amount, scanned
  file (R2).
- `invoices` + `invoice_lines` — type (Advance / Progress / Final / AMC), linked estimate and/or
  client PO, due date. Totals block: Subtotal → Discount → Retention % → VAT % → **Total**.
  Track **amount paid**, **balance**, status `Unpaid / Partially paid / Paid / Overdue`, and
  **retention held** (to be invoiced/released later).
- `delivery_notes` + lines — linked client PO/invoice, delivered quantities (reduce stock),
  received-by name, signed copy upload.

**Money**
- `bank_accounts` — division, bank name, account name, IBAN, currency, opening balance, plus one
  "Cash" account per division.
- `payments_received` — client, date, method (**Transfer / Cash / Cheque**), cheque number +
  cheque date + drawn-on bank (post-dated cheques show as "pending" until the cheque date and
  then "cleared"/"bounced"), amount, bank account, reference, attachment.
- `payment_allocations` — payment ↔ invoice, amount (one payment can pay several invoices; one
  invoice can have several partial payments).
- `bank_transactions` — every money in/out per bank account (generated from payments, expenses,
  supplier payments, salary runs, manual entries, transfers between accounts). **Bank balance**
  = opening balance + sum of transactions.

**Purchasing**
- `rfqs` + lines — request for quotation **to suppliers**, sent by email as PDF; record supplier
  replies with prices.
- `supplier_purchase_orders` + lines — created from an RFQ reply or from scratch; fields as on
  the existing PO: number, REV., date, Object (project label), Delivery (e.g. "YOUR STORES – DOHA
  QATAR"), Goods (e.g. "IMMEDIATE"), Payment (e.g. "CASH"), supplier + ATT. contact, lines (Ref,
  Code, Description, Unit, Qty, Unit price, Total), currency, total. Footer note: "RETURN SIGNED
  AND STAMPED COPY, FOR ACCEPTANCE". Receiving goods updates stock.
- `expenses` — division, **project (required)**, supplier, date, category, description, amount,
  currency, method (Cash / Transfer / Cheque), bank account, linked supplier PO, receipt upload.

**Costing and profit**
- Per project: **revenue** (invoices) vs **cost** (supplier POs + expenses + product cost of goods
  delivered + optional labour), showing **profit** and **margin %**. Estimates show expected cost
  and margin per line (internal only; never on the client PDF).

**People**
- `employees` — employee number, name, division, job title, nationality, QID, passport, joining
  date, basic salary, allowances, bank/IBAN, status. Up to ~300 employees.
- `attendance` — imported from the existing attendance sheets (Excel import with column mapping);
  days worked, overtime hours, absences per month.
- `salary_runs` + lines — monthly per division, calculated from basic + allowances + overtime −
  deductions based on attendance; approval; paid from a bank account (creates bank transactions);
  export a bank-transfer file in Excel. (Integration with the attendance system comes later.)

**Communication**
- `letters` — division, client/supplier, project, subject, body (rich text), from template,
  number, approval, PDF on letterhead.
- `email_templates` — per document type, e.g. *"Dear {contact}, please receive our {doc type}
  number {number} for {project} with a value of {currency} {total}. You can view and download it
  here: {link}."*
- `email_log` — document, sender, recipients, cc, subject, sent at, status.
- `attachments` — any record can have uploaded files (R2).

---

## 7. Screens

- **Home (owner dashboard)** — filters: All Divisions / one division, period.
  1. **Unpaid invoices**: KPI total outstanding, a list (client, invoice, date, due, days overdue,
     balance) sorted by most overdue, and a bar chart of invoiced vs collected **per month** for
     the current year with a toggle for **per year**.
  2. **Uncompleted estimates**: count, total value, list with age in days and status.
  3. **Cash in each bank**: a card per bank/cash account with current balance (by division and
     group total in QAR), plus pending post-dated cheques.
  4. **Pending my approval** list.
  From the dashboard the owner can jump into a **Division area** and type a **client code** to
  open that client's full 360° page.
- **Client 360° page** — highlights (code, name, balance due, credit limit), contacts, and related
  lists of projects, estimates, POs, invoices, delivery notes, payments, letters, with totals.
- **Project page** — header with project code, path bar, all linked documents, AMC schedule (if
  AMC), cost vs revenue panel.
- List + record + form screens for every entity in §6.
- **Document preview** — exact on-screen preview of the PDF before sending.
- **Admin** — divisions and branding, sender emails, users and permissions matrix, approvers,
  number sequences, email templates, VAT and exchange rates, data import, backups/export, audit log.

**Conversions (one click, no re-typing):** Estimate → Client PO → Invoice → Delivery Note;
RFQ → Supplier PO → Expense/stock receipt; AMC contract → visit → invoice; Invoice → Record payment.

---

## 8. Document PDFs (A4)

All documents share one template family per division, modelled on the current documents:
- **Header:** division logo top right (or left), document title and number in a framed box
  ("Purchase Order # 26-986"), block with Date, REV., Object (project label), Delivery, Goods,
  Payment; recipient block on the right (name, address, PO box, city, "ATT. <contact>") with the
  **client code** shown small.
- **Lines table:** Ref, Code, Description (multi-line), Unit, Qty, Unit <cur>, Total <cur>.
- **Totals box** bottom right (Subtotal, Discount, Retention, VAT, **TOTAL <cur>**).
- Notes such as "VAT IS NOT CONSIDERED IN THIS INVOICE" and "RETURN SIGNED AND STAMPED COPY, FOR
  ACCEPTANCE"; "This document is electronically signed and is valid without a handwritten
  signature."
- **Electronic stamp/signature image** of the division, placed automatically only when the document
  is **approved**. Drafts carry a "DRAFT – NOT VALID" watermark.
- **Footer:** division activity line (e.g. "BOILERS HOT WATER & STEAM – SOLAR – HVAC – MEP – POOLS
  – SUPPLY & MAINTENANCE"), legal name, address, phone, email, CR number, certification logos.
- Revisions show "REV. n" and keep their own PDF.

---

## 9. Email sending

- From any approved document: **Send by email** → choose sender address from the division's list,
  pick recipients from the client/supplier contacts (+ free cc), template pre-filled, edit, send.
- The email contains a **secure link** to the PDF (signed, expiring R2 URL or app route with a
  random token), optionally also the PDF attached.
- Log every send on the document's timeline. Sending requires each division's email domain to be
  verified with the email provider (DNS records); the Admin area should show the verification
  status and setup instructions.

---

## 10. Data import from FileMaker

- The old data is in FileMaker and can be exported to **Excel**. Build an **Import wizard** (Admin):
  upload `.xlsx`/`.csv` → choose target (Clients, Contacts, Products, Suppliers, Projects,
  Invoices, Payments, Employees, Attendance) → map columns (auto-match by name, saved mappings) →
  preview with validation errors → import → summary report.
- De-duplicate on client code / product code / document number; show possible duplicates
  (similar names) for manual merge. Imports run in the browser in batches so each API call stays
  small.

---

## 11. Non-functional

- Every list loads in under 1 second for 10,000 rows (server pagination + indexes).
- All money stored as integer cents (or minor units) — never floating point.
- Input validation on both client and server. Friendly error messages.
- Accessible (keyboard navigation, labels, contrast).
- `README.md` with plain-language instructions for running locally, deploying, adding a user,
  restoring a backup.

---

## 12. Build phases (summary)

0. **Foundation:** repo, Cloudflare setup, auth, divisions, layout shell, design system, deploy.
1. **Clients, products & projects:** clients, contacts, suppliers, products/stock, projects,
   global search, client 360°, Excel import wizard.
2. **Sales & money (core flow):** estimates (revisions, approval, PDF, email), client POs,
   invoices, delivery notes, payments, banks, owner dashboard.
3. **Purchasing & cost:** RFQs, supplier POs, expenses, stock receipts, AMC contracts and visits,
   project costing and profit.
4. **People, letters & admin:** employees, attendance import, salary runs, letters, full
   permissions matrix, audit log, backups, polish and mobile review.
