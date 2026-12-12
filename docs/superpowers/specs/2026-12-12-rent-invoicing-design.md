# Rent invoicing (Dad #842, #844, #846): design

Status: approved by Alberto 2026-12-12. Two answers from Dad pending (asked on Telegram 2026-12-12), see "Open".

## Why

Dad (Urban Capital) bills about 37 units by hand. He wants each tenant invoiced on their own due date, all due
invoices issued with one button, and payments tracked against the bank, so he sees at a glance who has not paid.

## Goals

- A "Rent due" screen in Rentals: pick a date (default today + 7 days), see every active contract with a rent period
  starting on or before that date and not yet invoiced, plus the tenant's open charges. Untick lines, press
  **Issue invoices**: one numbered Urban Capital invoice per contract (rent for the period + open charges).
- Rent periods anchor on the contract's start day (start 17 Mar: 17 Mar - 16 Apr, 17 Apr - 16 May...). A last
  period shorter than a month is prorated by day.
- Charges put on an invoice are marked as invoiced and do not come back.
- Payments are recorded through the existing Payments screen (bank account, cheque, bounced) against those invoices.
- The Rentals occupancy grid reads paid / part / due from rent invoices for months that have one.
- Each contract links to a Tenant record (clients table, Urban Capital division), as invoices need a client.
- New charge type: bounced cheque fee (#844 H).

## Non-goals

- Automatic sending on a timer, Resend setup, cron (option (a) of question 1). Can be added later on top.
- Kahramaa meter readings (stays a manual charge, Dad 12-12).
- Migrating old `uc_rent_receipts`: they stay and still count for months with no rent invoice.

## Anti-goals

- Rent entered twice (once as a receipt, once as a payment) for the same month.
- An invoice issued twice for the same contract period (double click, two users).
- Changing how Elec Qatar / EQ Technical / Carlen invoices behave.

## Approaches

1. **Reuse invoices + payments, add rent periods (picked).** Rent invoices are ordinary `invoices` of the UC division,
   tagged with the contract and period. PDF, numbering, email link, payment allocation, bounced cheques all exist.
   Same pattern as AMC visits -> invoice.
2. **Separate rent ledger in Rentals.** Own tables for rent bills and payments. Duplicates numbering, PDF, bank
   tracking; payments would not appear in the bank screens. Rejected.
3. **Auto-email by cron (question 1 option a).** Needs Resend, sender domain, scheduled Worker; sends unchecked.
   Deferred until Dad answers; builds on approach 1.

## Decided how

- Invoice `type` = `rent`; new columns on `invoices`: `uc_lease_id`, `period_start`, `period_end`; unique index on
  (`uc_lease_id`, `period_start`) stops double issue.
- `uc_charges` gets `invoice_id`; a charge with one is "invoiced", paid when the invoice is paid.
- `uc_leases` gets `client_id` (nullable for old rows; required to issue an invoice).
- Due date = period start; doc date = issue day.
- Proration in one shared function so Dad's answer changes one line.

## Open (Dad)

1. "Elettronicamente": auto-email vs button + PDF. Design builds the button; auto-email would be a later phase.
2. Part-month formula: rent × 12 ÷ 365 × days (default in code), rent ÷ days in that month × days, or full month.

## Left to the builder

Screen layout details, wording, where the "Rent due" entry sits in the Rentals tab.
