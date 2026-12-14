-- Dad #1140: cash expenses get Month, Activity, Payment (pending / paid) and Lock (closes an expense once it is paid).
-- The Vehicle plate field leaves the form: Description becomes "Description / Vehicle plate #", so plates typed so far are
-- added to the description. The vehicle_plate column stays, untouched, as a record of the old values.
ALTER TABLE expenses ADD COLUMN expense_month TEXT;
ALTER TABLE expenses ADD COLUMN activity TEXT;
ALTER TABLE expenses ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'pending';
ALTER TABLE expenses ADD COLUMN is_locked INTEGER NOT NULL DEFAULT 0;
UPDATE expenses SET description = substr(description || ' / ' || trim(vehicle_plate), 1, 300)
  WHERE trim(coalesce(vehicle_plate, '')) <> '' AND instr(description, trim(vehicle_plate)) = 0;
