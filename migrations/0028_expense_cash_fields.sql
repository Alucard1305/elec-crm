-- Dad #889: Expenses get the FileMaker cash-office fields that were missing.
ALTER TABLE expenses ADD COLUMN expense_type TEXT;
ALTER TABLE expenses ADD COLUMN description_2 TEXT;
ALTER TABLE expenses ADD COLUMN location TEXT;
ALTER TABLE expenses ADD COLUMN vehicle_plate TEXT;
ALTER TABLE expenses ADD COLUMN receipt_to_auditors INTEGER NOT NULL DEFAULT 0;
