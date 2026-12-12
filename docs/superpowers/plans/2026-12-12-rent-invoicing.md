# Rent Invoicing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Rent due" screen in Urban Capital Rentals that issues one numbered invoice per tenancy (rent for the period + open charges) with one button, paid through the existing Payments screen.

**Architecture:** Rent invoices are ordinary `invoices` rows (type `rent`) tagged with the contract and period, the same way AMC invoices carry `amc_contract_id`. Rent periods are computed by one pure function in `src/shared/rentals.ts`. Two new routes in `src/worker/routes/rentals.ts` list what is due and issue it through `createDoc` + `runAction`.

**Tech Stack:** Cloudflare Worker + Hono, D1 (SQLite) with plain SQL migrations, Drizzle schema, zod, React + TanStack Query, Vitest with the SQLite shim (`tests/unit/sqlite-adapter.ts` runs every `migrations/*.sql`).

**Spec:** `docs/superpowers/specs/2026-12-12-rent-invoicing-design.md`

## Global Constraints

- Money is integer hundredths (500_000 = QAR 5,000.00). Every amount stays an integer; round with `Math.round`.
- Dates are ISO `YYYY-MM-DD` text; "today" is `todayInQatar()` (`src/shared/format.ts`).
- Next migration is `migrations/0025_uc_rent_invoices.sql`; mirror every column in `src/db/schema.ts`.
- Urban Capital is division id 4 in tests (as in `tests/unit/rentals.test.ts`). Rent invoices use `vatBp: 0`.
- Part-month formula: `Math.round(monthlyRent * 12 * days / 365)`. Kept in one function (`prorate`) because Dad has not confirmed it (spec "Open" 2).
- No automatic sending, no cron, no Resend (spec non-goal).
- Other divisions' invoices behave exactly as before.
- Wording: "Tenant", never "Client", in Urban Capital screens (Dad #850).
- No em dashes in UI copy.

## Review Focus

1. **Double issue.** If someone presses Issue twice, or two users issue the same period, the period gets exactly one invoice and the second attempt is reported as skipped (Task 4 test `issuing twice skips`).
2. **Revising a rent invoice.** A new revision of a rent invoice must not hit the unique index, and must stay linked to the contract period (Task 3 test `revision keeps the period`).
3. **Cancelling a rent invoice.** The period and its charges must become due again (Task 3 test `cancel frees period and charges`).
4. **Old months already recorded as rent receipts.** Since March 2026, months typed into Rentals as receipts must not show as due again (Task 4 test `months with a receipt are not due`).
5. **A tenancy not linked to a Tenant record.** It still shows in Rent due, but can't be ticked; the API refuses it with "Link a Tenant first" (Task 4 test `unlinked lease refused`).

---

### Task 1: Rent periods and proration (pure functions)

**Files:**
- Modify: `src/shared/rentals.ts`
- Test: `tests/unit/rentals.test.ts` (new `describe("rentPeriods")`)

**Interfaces:**
- Consumes: `addMonths(iso, months)` from `src/shared/purchasing.ts` (clamps day to month end).
- Produces:
  - `export interface RentPeriod { start: string; end: string; days: number; full: boolean; amount: number }`
  - `export function prorate(monthlyRent: number, days: number): number`
  - `export function rentPeriods(lease: Pick<RentalLease, "startDate" | "endDate" | "monthlyRent">, upTo: string): RentPeriod[]`: every period whose `start <= upTo`, in order.
  - `CHARGE_TYPES` gains `"bounced_cheque"`, label `"Bounced cheque fee"`.

- [ ] **Step 1: Write the failing tests**

```ts
describe("rentPeriods (#842)", () => {
  it("anchors on the start day", () => {
    const p = rentPeriods({ startDate: "2026-03-17", endDate: null, monthlyRent: 500_000 }, "2026-05-17");
    expect(p.map((x) => [x.start, x.end])).toEqual([["2026-03-17", "2026-04-16"], ["2026-04-17", "2026-05-16"], ["2026-05-17", "2026-06-16"]]);
    expect(p.every((x) => x.full && x.amount === 500_000)).toBe(true);
  });
  it("prorates a short last period by day", () => {
    const p = rentPeriods({ startDate: "2026-03-17", endDate: "2026-04-26", monthlyRent: 365_000 }, "2026-12-31");
    expect(p[1]).toEqual({ start: "2026-04-17", end: "2026-04-26", days: 10, full: false, amount: 120_000 });
  });
  it("day 31 start clamps to month end and returns to 31", () => {
    const p = rentPeriods({ startDate: "2026-01-31", endDate: null, monthlyRent: 1 }, "2026-03-31");
    expect(p.map((x) => x.start)).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"]);
    expect(p[0]!.end).toBe("2026-02-27");
  });
  it("nothing before the start", () => {
    expect(rentPeriods({ startDate: "2026-03-17", endDate: null, monthlyRent: 1 }, "2026-03-16")).toEqual([]);
  });
  it("prorate", () => expect(prorate(365_000, 10)).toBe(120_000));
});
```

- [ ] **Step 2: Run** `npx vitest run tests/unit/rentals.test.ts -t rentPeriods`. Expected: FAIL, `rentPeriods` is not exported.
- [ ] **Step 3: Implement** in `src/shared/rentals.ts`. Period k starts at `addMonths(startDate, k)`, computed from the original start each time, not chained, so day 31 comes back. The end is the next start minus one day, capped at `endDate`. `full` is true when not capped. `days` is inclusive. `amount` is `monthlyRent` when full, otherwise `prorate`. Stop when `start > upTo` or `start > endDate`. Add `bounced_cheque` to `CHARGE_TYPES` and `CHARGE_TYPE_LABEL`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `rentals: rent periods anchored on the start day, prorated last period (Dad #842)`

### Task 2: Migration, schema, lease linked to a Tenant

**Files:**
- Create: `migrations/0025_uc_rent_invoices.sql`
- Modify: `src/db/schema.ts`, `src/worker/routes/rentals.ts` (lease body and the lease list query), `src/shared/documents.ts` (`INVOICE_TYPES`)
- Test: `tests/unit/rentals.test.ts`

**Interfaces:**
- Produces: the columns `invoices.uc_lease_id`, `invoices.period_start`, `invoices.period_end`, `uc_leases.client_id` and `uc_charges.invoice_id`. The lease API accepts and returns `clientId: number | null`. `INVOICE_TYPES` gains `{ value: "rent", label: "Rent" }`.

Migration content (exact):

```sql
-- Dad #842/#844/#846: rent invoices. A rent invoice is an invoice of type 'rent' for one contract period;
-- contracts link to a Tenant (client); charges put on an invoice remember it.
ALTER TABLE `invoices` ADD `uc_lease_id` integer REFERENCES `uc_leases`(`id`);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `period_start` text;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `period_end` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_rent_period_idx` ON `invoices` (`uc_lease_id`, `period_start`) WHERE `uc_lease_id` IS NOT NULL AND `is_latest_revision` = 1 AND `status` <> 'cancelled';
--> statement-breakpoint
ALTER TABLE `uc_leases` ADD `client_id` integer REFERENCES `clients`(`id`);
--> statement-breakpoint
ALTER TABLE `uc_charges` ADD `invoice_id` integer REFERENCES `invoices`(`id`);
```

- [ ] **Step 1: Write the failing tests**: `lease saves its Tenant`. POST a lease with `clientId: 3`, where client 3 is a Urban Capital client inserted in `setup()` with a `client_divisions` row for division 4. Then GET it back and expect `clientId` to be 3. Second test, `lease refuses a Tenant of another division`: `clientId: 2` (Vendome, Elec Qatar) gets a 400 with `"Choose a Tenant of Urban Capital."`. Third test, `bounced cheque charge accepted`: POST a charge with `type: "bounced_cheque"` and expect 201.
- [ ] **Step 2: Run** `npx vitest run tests/unit/rentals.test.ts`. Expected: the three new tests FAIL.
- [ ] **Step 3: Implement.** Add the migration and the matching Drizzle columns. Add `clientId: z.number().int().positive().nullable().optional()` to the lease body, and check it against `client_divisions` for division 4. Add `client_id AS clientId` to the lease select. Add the `rent` invoice type.
- [ ] **Step 4: Run** `npx vitest run` (the whole suite, because the migration changes every test database). Expected: PASS.
- [ ] **Step 5: Commit** `rentals: contracts link to a Tenant, rent invoice columns (migration 0025)`

### Task 3: Rent invoices in the document engine

**Files:**
- Modify: `src/worker/lib/documents.ts`
- Test: `tests/unit/rentals.test.ts` (new `describe("rent invoices in the document engine")`)

**Interfaces:**
- Consumes: Task 2 columns.
- Produces:
  - `checkInput` lets the invoice's Tenant differ from the property owner (`clients.id` of the project) when `data.type === "rent"`. The project must still be in the invoice's division.
  - Revisions copy `uc_lease_id`, `period_start` and `period_end`. Add them to the `invoice` list next to `amc_contract_id`, at about line 684.
  - Cancelling an invoice also runs `UPDATE uc_charges SET invoice_id = NULL WHERE invoice_id IN (SELECT id FROM invoices WHERE revision_group_id = ?1)`, next to the AMC line at about line 532.

- [ ] **Step 1: Write the failing tests.** Build the rent invoice with `createDoc` directly, using type `rent` and `links { uc_lease_id, period_start, period_end }`.
  - `rent invoice to a tenant on the owner's property`: it is created.
  - `final invoice still refuses another client's project`: 400 with `"The project belongs to another client."`.
  - `revision keeps the period`: approve it, revise it, then expect the new revision to have the same `uc_lease_id` and `period_start` and no SQL error.
  - `cancel frees period and charges`: link a charge, cancel the invoice, then expect the charge's `invoice_id` to be null. A new rent invoice for the same period then succeeds.
- [ ] **Step 2: Run** `npx vitest run tests/unit/rentals.test.ts -t "document engine"`. Expected: FAIL.
- [ ] **Step 3: Implement** the three changes listed under Produces.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS, including `documents.test.ts` and `phase4.test.ts` unchanged.
- [ ] **Step 5: Commit** `documents: rent invoices may bill a tenant on the owner's property; revisions and cancel keep rent links right`

### Task 4: Rent due list and Issue invoices API

**Files:**
- Modify: `src/worker/routes/rentals.ts`
- Test: `tests/unit/rentals.test.ts` (new `describe("rent due (#842/#844)")`)

**Interfaces:**
- Consumes: `rentPeriods`, `CHARGE_TYPE_LABEL` (Task 1); `createDoc`, `runAction`, `canApprove`, `docSchema` (`src/worker/lib/documents.ts`), following the AMC invoice route in `src/worker/routes/amc.ts` (about lines 245-300); `formatDocDate`, `todayInQatar`.
- Produces:
  - `GET /rentals/due?date=YYYY-MM-DD` returns `{ date, rows: DueRow[] }`. `date` defaults to today + 7. The `DueRow` interface is exported from `src/shared/rentals.ts`:
    `{ leaseId: number; unitCode: string; projectId: number; tenantName: string; clientId: number | null; period: RentPeriod; late: boolean; charges: { id: number; type: string; description: string | null; amount: number }[] }`.
    It returns one row per period that has started by `date`, has no live rent invoice (latest revision, not cancelled) and has no `uc_rent_receipts` row for the month of `period.start`. `late` is true when `period.start < today`. `charges` lists the lease's charges with `invoice_id IS NULL AND paid_date IS NULL`; they go on the earliest due row of that lease only.
  - `POST /rentals/invoices` takes `{ items: { leaseId: number; periodStart: string; chargeIds: number[] }[] }` and returns `{ issued: { leaseId: number; invoiceId: number; number: string | null }[]; skipped: { leaseId: number; reason: string }[] }`.
    For each item, recompute the period on the server, ignoring any amount the browser sends. Then build the lines:
    - Rent: `Rent {unitCode}\n{formatDocDate(start)} to {formatDocDate(end)}`, unit `MONTH` when full or `DAYS` when not, quantity 1, price `period.amount`.
    - One line per chosen charge: `{label}` or `{label} - {description}`, unit `LS`.

    Create the invoice with `type: "rent"`, `dueDate: period.start`, `docDate: todayInQatar()`, `vatBp: 0`, `projectId` set to the unit's project and `clientId` set to the lease's client. Then call `runAction(..., "approve_now")` when `canApprove(user, 4)`, otherwise `"submit"`. Finally, set `uc_charges.invoice_id` for the chosen charges where `invoice_id IS NULL`.
    A lease with no Tenant, a period that is already invoiced, or a unique-index error does not stop the batch; the item is skipped with a reason.
  - Permission: `canEditModule(user, "rentals", 4)`, otherwise 403.

- [ ] **Step 1: Write the failing tests**
  - `lists periods due by the date`: lease from 2026-03-17 with a Tenant and date `2026-05-20`. Expect 3 rows; the first two are `late` when today is mocked after them. Use `vi.setSystemTime(new Date("2026-05-15T08:00:00Z"))`.
  - `months with a receipt are not due`: add a receipt for `2026-03`, then expect the March row to be gone.
  - `issues one numbered invoice per lease with charges`: POST one item with one charge. Expect 1 issued with a non-null number, `invoices.total` equal to rent + charge, `type` `rent`, `due_date` `2026-03-17`, and the charge's `invoice_id` set. GET due again and expect that period gone.
  - `issuing twice skips`: POST the same item again. Expect `issued: []` and 1 skipped.
  - `unlinked lease refused`: a lease without `clientId` is skipped with `"Link a Tenant first"`.
  - `view-only user gets 403`: `as(staff("view"))`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/rentals.test.ts -t "rent due"`. Expected: FAIL (404 routes).
- [ ] **Step 3: Implement** both routes as specified in Produces.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `rentals: rent due list and Issue invoices (Dad #842 #844)`

### Task 5: Occupancy grid reads rent invoices

**Files:**
- Modify: `src/shared/rentals.ts` (`monthCell`), `src/worker/routes/rentals.ts` (the GET `/rentals` year payload)
- Test: `tests/unit/rentals.test.ts` (extend `describe("monthCell")`)

**Interfaces:**
- Produces: `export interface RentInvoice { leaseId: number; month: string; total: number; paid: number }`. The month is `period_start.slice(0, 7)` and the amounts come from `total` and `amount_paid`. The signature becomes `monthCell(leases, receipts, month, invoices: RentInvoice[] = [])`. When an invoice matches the lease and month, it decides the cell: `due` = total, `received` = paid, status `paid`, `part` or `due`. Otherwise the cell falls back to receipts as today. The `/rentals` payload gains `rentInvoices: RentInvoice[]` (latest revision, not cancelled).

- [ ] **Step 1: Write the failing test** `rent invoice decides the cell`. An invoice with total 1000 and paid 400 for `2026-04` gives `{ status: "part", due: 1000, received: 400 }`. An invoice with paid equal to total gives `paid`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/rentals.test.ts -t monthCell`. Expected: FAIL.
- [ ] **Step 3: Implement** the change in `monthCell` and the payload.
- [ ] **Step 4: Run** `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit** `rentals: grid shows paid / part / due from rent invoices`

### Task 6: Screens: Rent due card, Tenant on the contract

**Files:**
- Modify: `src/client/pages/rentals.tsx`
- Test: manual in local preview (Task 7). The page has no unit tests today.

**Interfaces:**
- Consumes: `GET /rentals/due`, `POST /rentals/invoices` (Task 4); `DueRow` (Task 4); lease `clientId` (Task 2); `ClientPicker` from `src/client/components/record/client-picker.tsx`.
- Produces: the UI only.

- [ ] **Step 1: Add the `RentDueCard`** above `ChargesCard`, following its table style.
  - A date input defaulting to today + 7.
  - One row per `DueRow`: tick box, unit, Tenant, period, rent and charges with their amounts, and a total.
  - A `late` row shows a red "Late" pill (`StatusPill`).
  - An unlinked row's tick box is disabled, with the text "Link a Tenant first" that opens `LeaseModal`.
  - The **Issue invoices (n)** button POSTs the ticked rows. It then shows "Issued n, skipped m" plus each skip reason, and invalidates `["rentals"]` and the due query.
  - Each issued invoice number links to `/invoices/{id}`.
- [ ] **Step 2: Add the "Tenant" field to `LeaseModal`** with `ClientPicker`, limited to the Urban Capital division, saving `clientId`.
- [ ] **Step 3: Run** `npm run typecheck` and `npm run lint`. Expected: no errors.
- [ ] **Step 4: Commit** `rentals: Rent due card with Issue invoices, Tenant on the contract`

### Task 7: Verify in local preview and update docs

**Files:**
- Modify: `docs/URBAN-CAPITAL.md` (add a "Phase 4: rent invoicing" paragraph at the top), `docs/PROGRESS.md`

- [ ] **Step 1:** Apply the migrations locally (`npx wrangler d1 migrations apply DB --local`) and start the dev server with preview_start.
- [ ] **Step 2:** In Urban Capital, link one tenancy to a Tenant and add a Damage charge. Open Rent due, tick that row and press Issue.
  - Expect a numbered invoice with two lines.
  - Its PDF should show the Urban Capital letterhead with no signature line.
  - Record a cheque payment in Payments, then check the grid shows the month as paid.
  - Cancel the invoice and check the period shows in Rent due again.
  - Take a screenshot as proof.
- [ ] **Step 3:** Run `npx vitest run`, `npm run typecheck` and `npm run lint`. Expected: all pass.
- [ ] **Step 4: Commit** `docs: rent invoicing phase 4`

Deploy is out of scope for this plan. It follows the usual rule: back up the live database, then Alberto's yes, then merge to `main`, push, and confirm migration 0025 applied.
