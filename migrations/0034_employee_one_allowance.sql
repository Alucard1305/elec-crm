-- Dad #1287: "Other allowances" leaves the employee form and "Housing allowance" becomes "Allowance".
-- Amounts typed as other allowances are added to the Allowance so pay stays the same. The column stays (always 0).
UPDATE employees SET housing_allowance = housing_allowance + other_allowance, other_allowance = 0 WHERE other_allowance <> 0;
