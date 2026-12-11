-- Dad #785: expenses paid in cash need a cash account; give every company without one a "Cash · Petty Cash" box (QAR, opening 0).
INSERT INTO `bank_accounts` (`division_id`, `kind`, `bank_name`, `account_name`, `currency`, `opening_balance`, `show_on_documents`)
SELECT d.id, 'cash', 'Cash', 'Petty Cash', 'QAR', 0, 0 FROM `divisions` d
WHERE d.status = 'active' AND NOT EXISTS (SELECT 1 FROM `bank_accounts` b WHERE b.division_id = d.id AND b.kind = 'cash' AND b.status = 'active');
