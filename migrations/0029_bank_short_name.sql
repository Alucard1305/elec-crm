-- Dad #996, #998: banks get a short name (CBQ, QNB) shown in Paid by and the home page.
ALTER TABLE bank_accounts ADD COLUMN short_name TEXT;
-- The Carlen Pools account was typed "QATAR NATION ABANK".
UPDATE bank_accounts SET bank_name = 'QATAR NATIONAL BANK' WHERE kind = 'bank' AND UPPER(TRIM(bank_name)) = 'QATAR NATION ABANK';
UPDATE bank_accounts SET short_name = 'QNB' WHERE kind = 'bank' AND UPPER(TRIM(bank_name)) = 'QATAR NATIONAL BANK';
UPDATE bank_accounts SET short_name = 'CBQ' WHERE kind = 'bank' AND UPPER(TRIM(bank_name)) = 'COMMERCIAL BANK OF QATAR';
