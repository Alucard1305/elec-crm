# Urban Capital rentals module: spec draft

Status: **phase 1 built 2026-12-11 (branch dad-2026-12-11, migration 0019): Rentals tab in Urban Capital.**
Units (`uc_units`), tenancy contracts with the tenant on the contract (`uc_leases`), rent received per contract and
month (`uc_rent_receipts`), occupancy year grid, net profit and margin per unit. Dad confirmed (#561) there is no
further data export, so nothing is imported: units and contracts are typed in.
**Phase 2 (2026-12-11, migration 0020):** unit costs are ordinary Expenses (bank, cheque, approval) with an optional
`uc_unit_id` and UC categories (maintenance ordinary/extraordinary, Kahramaa, Wifi, Furniture). Rentals shows rent
received, approved costs and net per month, a month detail grouped by category (#490, #492), and a list of charges
to tenants, due until paid (`uc_charges`, #496).
**Phase 3 (2026-12-11, migration 0021):** furniture list per property/unit with "replaced on" (`uc_furniture`, #494;
the money stays an Expense in category Furniture), deposit list with "deposit returned on" on the contract (#492),
photos and documents as attachments on units (maintenance) and contracts (check-in / check-out) (#498).
Not built: Kahramaa meter readings. Waits on Dad: the full Tenant_Due_Utilities formula (cut off in the screenshot),
and whether 0.11 QAR/kWh, 4.4 QAR/m3 and the 200 QAR allowance apply to every unit (open question 3).
Sources: Dad's Telegram requests #484-#498 (screenshots of his FileMaker layouts) and #523-#531
(the field list of his FileMaker table "Urban Capital", 211 fields), all 2026-12-09.

**Phase 4 (2026-12-12, migration 0025): rent invoicing (#842, #844, #846).** Rentals has a "Rent due" card: pick a date (default today + 7 days), see each contract's rent periods that started by then with no invoice yet, plus the tenant's open charges, tick and press Issue invoices. Each contract gets one numbered Urban Capital invoice of type Rent (rent for the period + open charges, no VAT), approved at once for approvers, otherwise sent for approval. Periods anchor on the contract's start day; a short last period is charged by day (rent × 12 ÷ 365 × days, to confirm with Dad). Contracts link to a Tenant record (`uc_leases.client_id`); invoices carry `uc_lease_id`, `period_start`, `period_end` with a unique index so a period cannot be invoiced twice; cancelling frees the period and its charges. Payments go through the normal Payments screen and the occupancy grid reads paid / part / due from the rent invoice. Months already recorded as rent receipts are never billed again. Not built: automatic emailing (waits on Dad's answer to "elettronicamente").

## What the FileMaker file is

One flat table holds everything. A field `Type_of_Record` says what each row is (for example
"UNIT Costs"). Rows carry many fields that only make sense for one record type, plus 12 month
columns (`January`…`December` as text "Sold"/"Empty", and `Jan_Qar`…`Dec_Qar` as amounts).

Property codes are CRM project codes: `1170-1 - Villa Luqta 4 units`, `1174-1 - Wakrah Building 10 units`,
`493-1 - Villa Ain Khalid 21 units`. Unit codes add a number: `1174-1-10`. The Projects export
(#521) already lists Urban Capital as a division, so **a property = a CRM project of the Urban
Capital division** and needs no new table.

## FileMaker fields, grouped (211; formulas as Dad wrote them)

**Property and unit**: Property_Code, Property_Name, Unit, Unit_Code, Description_of_Unit, Type_of_Unit,
Type_of_Layout, BHK, Studio, Hall, Flat, Area_SQM, Number_of_Units, Status_of_Unit, Location, Address,
Street, City, City_Country, Country, PO Box, Postal_Code.

**Unit economics (the "UNIT Costs" layout, #484)**: Cost_Unit (cost of the unit; reads like the rent paid to the owner, to confirm),
Office_Costs, Maintenance, Kahramaa, Refund_Kahramaa, Wifi, Refund_Wifi, Paint, Cleaning, Damage,
Contract_Fees, Security_Cheque, Unit_Rent_Sell, Proposed_Sell_Unit, Property_Unit_Sell, Ground_Rent,
Fitout_Cost, Fitout_Cost_Contract, Furniture, Agency_Fees, Commission_Agent, Investment_Recovey.
- Total_Unit_Costs = Cost_Unit + Office_Costs + Maintenance + … (rest of the formula cut off in the screenshot)
- Net_Profit_Unit = Unit_Rent_Sell - Total_Unit_Costs
- Margin_Unit = 1 - (Total_Unit_Costs / Unit_Rent_Sell)
- Margin_Proposed_Unit = 1 - (Total_Unit_Costs / Proposed_Sell_Unit)

**Tenant and contract**: Tenant_Code, Tenant_Name, First_Name_Last_Name, Nationality, Qatari_ID, Passport,
Date_Of_Birth, Mobile, Email, Tenancy_Period, Period_of_Rent, Duration, Date_Start, Date_End,
Month_Calendar_End_Rent, Tenancy_Month_Rent_Qar, Tenant_Deposit, UC_Type_of Deposit, Payment_Terms,
Mode_of_Payment, Validity, Ongoing_Yes_No.

**Utilities (meter readings)**: Kwh_Old_Reading, Kwh_New_Reading, Water_Old, Water_New,
Kahramaa_Due_To_Collect, Utilities_to_collect, Status_Tentant_Due.
- Kwh_Consumed_Qar = (Kwh_New_Reading - Kwh_Old_Reading) × 0.11
- Water_Consumed_Qar = (Water_New - Water_Old) × 4.4
- Tenant_Due_Utilities = 200 - (Kwh_Consumed_Qar + Water_Consumed_Qar …) (cut off; reads as a 200 QAR allowance)

**Monthly money**: Month_Calendar, UC_Month, Filter_Month, Year_Chart, Year_Summary, Revenue_Sum_Month,
Costs_Sum_Month, Balance_Month (= Revenue_Sum_Month - Costs_Sum_Month), Credit_Bank_Month, Month_Sum_Yes,
the 12 month status fields and the 12 `*_Qar` month amounts.

**Payments and bank**: Date_of_Payment, Status_of_Payment, Pending_Payments, Bounced_Cheque,
Cash_Reference_Number, Date_Bank, Bank_Descritption, Credit_Card_Details, Advance_1, Advance_2,
Charges_To_Tenant, Descritpion_of_Charges_1.

**Expenses and suppliers**: Type_of_Expenses, Cash_Office_Espenses, Notes_Cash_Expenses, Cost_Entry, Supplier,
Paid_To, Purchase_Order_Number, Status_PO, Code_Article, Description_Product, Quantity, Unit_Cost_Supplier
(repeating ×45), Total_Cost_Supplier (= Quantity × Unit_Cost_Supplier), PO_Amount, Delivery_Note, Delivery_Period.
- Toal_Costs_Furniture = Quantity × Cost_Unit

**Tasks**: Task, Task_Date, Task_Notes, Task_Property, UC_Ref_Task, Tag.

**Photos**: Photo_1 … Photo_6 (containers).

**Other**: Account_Code, Account_Name, Company, Division, Currency, Date, Description_1/2, Notes,
Notes_Costing_1174_1, Object, Revision, Approval, Auditors_Report, Search_Tool, Your_Ref, Type_of_Record,
Creation/Modification date and time.

**Summary fields** (`Sum_*`, about 30): totals of the fields above. In the CRM these become report queries,
not stored columns.

## Proposed CRM model (to approve)

| Table | One row per | Main fields | Covers |
|---|---|---|---|
| `projects` (exists) | property | Urban Capital division, code `1174-1` | property list |
| `uc_units` | unit | project_id, unit code, description, type/BHK, area, owner rent (Cost_Unit), monthly fixed costs (office, maintenance, Kahramaa, wifi), proposed rent, status | #484 unit costs, margin and net profit computed |
| `uc_tenants` | tenant (person or company) | name, nationality, QID, passport, mobile, email | #488 |
| `uc_leases` | tenancy contract | unit, tenant, start, end, monthly rent, deposit and type, payment terms/mode, contract fee | #488, #492 "duration of tenancy", deposit list |
| `uc_rent_months` | unit × month | status (let/empty), rent due, rent received, payment date, mode, cheque ref, bounced, bank account | #490 occupancy grid; links payments to banks |
| `uc_meter_readings` | unit × month | kWh old/new, water old/new; amounts computed with the 0.11 and 4.4 rates and the 200 QAR allowance stored as settings | Kahramaa due to collect |
| `uc_charges` | charge to a tenant | lease, date, type (damage, paint, cleaning, contract fee, other), amount, description | #496 |
| `uc_costs` | cost on a unit or property | unit or property, month, group (#492 list: unit costs, maintenance ordinary/extraordinary, Kahramaa, wifi, furniture, office), supplier, amount, PO ref | #490 month detail, #492 columns |
| `uc_furniture` | item bought or replaced | unit, date, item, qty, unit cost, supplier, replaced-item note | #494 |
| `uc_photos` | photo | unit or lease, kind (maintenance, check-in, check-out), caption, file in R2 | #498 |

Reports (no extra tables): occupancy year and month grid (#490), per-unit margin and net profit (#484),
month detail with ordinary and extraordinary maintenance (#490), expense groups as columns (#492),
charges to tenants (#496).

## Open questions for Dad (after he sends the records export)

1. What values does `Type_of_Record` take besides "UNIT Costs"? (Decides how the import splits rows.)
2. The full formula for Total_Unit_Costs and Tenant_Due_Utilities (cut off in the screenshots).
3. Are the 0.11 QAR/kWh and 4.4 QAR/m³ rates and the 200 QAR allowance the same for every unit?
4. Maintenance "ordinary" vs "extraordinary": which expense types count as which?
5. Does a tenant ever rent more than one unit at a time?
