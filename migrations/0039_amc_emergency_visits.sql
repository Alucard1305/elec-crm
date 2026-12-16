-- Dad #1329: emergency visits in an AMC contract (a count, stored like other quantities: x 1000).
ALTER TABLE amc_contracts ADD COLUMN emergency_visits INTEGER;
