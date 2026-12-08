# Decisions

Choices made where the spec left room (SPEC header: "pick the simplest reasonable option").

1. **One Worker with the Cloudflare Vite plugin.** `/api/*` runs the Worker first; every other path
   is the React app with single-page fallback. Static files never cost Worker CPU.
2. **Money as integer minor units, percentages in basis points (1% = 100), quantities × 1000,
   exchange rates × 1,000,000.** Exact arithmetic with no floating point.
3. **Dates as ISO text (`YYYY-MM-DD`), timestamps as Unix milliseconds.** Qatar time zone is applied
   when formatting.
4. **Revisions are separate rows** sharing `revision_group_id`, with `is_latest_revision`. All
   revisions are kept and can be compared side by side.
5. **Document numbers are allocated by one atomic SQL upsert** (`INSERT … ON CONFLICT DO UPDATE …
   RETURNING`). A new year copies the previous year's padding. Admin can set the next number to
   continue from the old system, but never lower than numbers already used.
   EQ Technical supplier POs start at 26-987 (the sample PO was 986).
6. **Sign-in.** Preferred: "Protect this Worker behind Access" (Worker > Access tab); Cloudflare
   then hands the Worker the verified identity, so no settings need copying. Fallback: a
   hostname-based Access application, verified with `ACCESS_TEAM_DOMAIN` + `ACCESS_AUD` variables.
   Without either, the API refuses every request (the app shows how to switch it on).
   In practice (Dec 2026) the Worker-level identity was not passed to our Worker, so the
   application's AUD tag and team domain (shown on the Worker's Access tab) are stored as `vars`
   in `wrangler.jsonc` and the JWT is verified. Both values are public identifiers.
7. **First sign-in becomes Group Super Admin.** Access already limits who can reach the app, so this
   avoids storing the owner's email in the code. Anyone else Access lets in gets a user with the
   default permissions (view + edit everything, SPEC §5).
8. **Missing permission rows mean "edit"** (SPEC §5 default). The admin matrix will store only
   restrictions.
9. **Logos for the 4 divisions are served as static files** (`/brand/*.png`); `divisions.logo_key`
   holds that path. Logos uploaded later through Admin will be R2 keys.
10. **R2 is optional for Phase 0.** If R2 is not switched on in the account, the deploy drops the
    binding and warns. It must be on before Phase 2 (PDFs, uploads).
11. **Demo data is clearly marked**: client codes 9xxxx and names ending "(Demo)", demo bank
    accounts, `.example` emails. It is loaded only when the production database is empty.
12. **List export is CSV (opens in Excel)** for now; real `.xlsx` export arrives with the
    "Export everything to Excel" feature in Phase 4.
13. **Deploys from GitHub Actions** with an API token, because this keeps every deploy tested and
    lets the workflow create the database by itself.
14. **Email + password login, like the Elec Qatar Workforce Tracker** (owner's request, 04 Dec 2026).
    This is the SPEC §2 fallback: PBKDF2-SHA256 (WebCrypto, 50,000 iterations ≈ 7 ms CPU, stored
    in the hash so it can be raised later), cookie sessions in D1 (`sessions`, token hashed,
    30 days, HttpOnly, SameSite=Lax), lockout for 15 minutes after 5 wrong attempts. The office
    creates users in Admin › Users with a temporary password; the person must choose their own at
    the first login. "Forgot your password? Ask the office to set a new one." Cloudflare Access is
    still accepted if it is switched on (it was used once to create the first Super Admin).

15. **Employee code or email at login.** Like the Workforce Tracker, the login box accepts either
    the email or an optional employee code (`users.employee_code`, unique, case-insensitive). The
    code is set in Admin › Users (Add user, or ⋯ › Add/Change employee code). Cloudflare Access was
    removed from the Worker on 2026-12-04; password login is now the only way in.

16. **User access page.** Admin › User access (`/admin/users`, also in the user menu) lists who can
    log in, like the Workforce Tracker's page: login (code/email), name, role, password state, last
    login, Set/Change password, employee code, Remove access (disables, never deletes). Migration 0003
    adds Claudio Natali (info@elec-qatar.com, Super Admin, no password yet) and disables every other
    user except the first (Alberto). It only acts on a database that already has users.

17. **Client edit and delete (brought forward from Phase 1 at Alberto's request).** Edit opens one
    form with every client field; changes are written to the audit log field by field. The client
    code is locked once the client has projects (project codes start with it). DELETE (bottom of the
    client page, Super Admin only) sets status "deleted": hidden from lists, search and the record
    URL, history kept. The main menu bar is now dark charcoal with the division accent underline.

18. **Phase 1 data rules.** Clients, suppliers and contacts are never hard-deleted (status
    "deleted"/"inactive"). Products are switched off with "Active" instead of deleted. Project codes
    come from one INSERT … SELECT so the sequence is atomic; imported projects keep their old
    number (10357-4) and new ones continue after the highest. Margin uses cost converted to QAR with
    the latest exchange rate; without a rate the margin shows "—".
19. **Import runs in the browser in chunks of 12 rows.** The free D1 plan allows 50 queries per
    request, so each chunk is checked with 2–4 reads and written in one batch (rolled back as a
    whole on error). The same endpoint does the dry-run check. Number cells accept both 1,900.00 and
    1.900,00; dates are day-first.

20. **Document totals.** Line = qty × price − line discount (rounded to the cent). Net = subtotal −
    document discount. VAT is charged on net; retention is held from net; total = net + VAT −
    retention. Editing a draft replaces all its lines; editing an approved document makes a new
    revision with the same number.
21. **Cheques.** A cheque payment is approved first (it pays the invoices) and stays "pending" until
    marked cleared, which posts it to the bank. Bounced reverses the allocation and the invoices open
    again. Payments and bank entries are cancelled, never deleted.
22. **Stamps** were taken from the sample PDFs (EQ Technical, Carlen) and are printed only on
    approved documents.
23. **Imported history.** Past invoices are saved as approved with one summary line and the numbering
    continues after the highest imported number. Past payments only move a bank balance when dated on
    or after the account's opening date, because opening balances already include older money.
24. **Email before a provider is chosen.** The CRM prepares the message with the secure link and logs
    it, and the user's own email app sends it. With `RESEND_API_KEY` the Worker sends directly from
    the division's sender address.
25. **Suppliers are a "party" like clients.** RFQs and supplier POs use the same document engine as
    sales documents (approval, numbering, revisions, PDF, email); only the party (supplier and
    supplier contact instead of client and contact) changes.
26. **Supplier POs follow the SPEC numbering (YY-NNN) and number format (2,950.00)**, with the
    sample PO's Object, Delivery, Goods, Payment and ATT. fields and the "return signed and stamped
    copy" note. A PO is made from an RFQ reply at the quoted prices (only quoted lines). Received
    goods go into stock; deliveries can be partial, never more than ordered.
27. **Profit rule.** Revenue = approved invoices before VAT. Cost = approved supplier POs before VAT
    + approved expenses that do not pay a PO (a PO payment would count the PO twice) + cost price of
    products delivered on approved delivery notes that were not bought on a PO of the same project.
    Everything in QAR at each document's stored rate (the product's cost at today's rate).
28. **Expenses.** Always on a project; their division is the project's division. The account must
    be of that division, of the right kind (cash account for cash) and in the expense's currency.
    Approval numbers the expense and takes the money out; a cheque stays pending until "Cheque
    cleared". Cancelling crosses out the bank entry.
29. **AMC contracts have no approval step; their invoices do.** Visits are generated from the start
    date, frequency and visits per period. Editing a contract re-plans only visits that are not done,
    skipped or invoiced. Invoicing per period needs no visit done; per visit only done visits.
    Cancelling the invoice frees the visits. Renewal makes a new contract for the same length from
    the day after the end, on the same project.
30. **D1 limits.** At most 5 SELECTs per UNION in one statement, so lists that span many tables
    (Pending approvals) run one statement per table in a batch.
31. **Salaries.** Hourly pay = basic ÷ 30 ÷ 8; overtime 125%, 150% on Fridays and holidays (Qatar
    Labour Law art. 74); an employee's own overtime rate replaces the 125% rate. Each unpaid absent
    day costs basic ÷ 30; paid leave costs nothing. Allowances are always paid in full, never
    prorated. Net never goes below zero. Rules live in settings (`salary_rules`) and apply when a run
    is prepared or recalculated.
32. **Attendance in whole days**, overtime in hours stored × 100. A month's attendance is locked
    once its salary run is submitted; one run per division and month.
33. **Salaries are paid in QAR** from a bank or cash account of the same division; the payment is
    one bank entry for the run's total.
34. **Letters** are stored as cleaned HTML (simple tags only, no attributes). A revision copies the
    approved letter as a draft with the same number and REV. n+1. Letter templates are hard-deleted
    (letters already written keep their text).
35. **Permissions matrix** writes a row for every tab and division, so "All Divisions" can show the
    best level. Shared lists (clients, products, suppliers) get the same level in every division.
36. **Backups** are a weekly `wrangler d1 export` to R2 kept 12 weeks, on top of D1's 7-day Time
    Travel; the Excel export leaves out sessions, passwords and link codes.
37. **Demo data** is cleared once with a SQL script run by a developer, not a button, because it
    empties every business table.
