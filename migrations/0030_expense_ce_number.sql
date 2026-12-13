-- Dad #990, #1002, #1036: a CE number (e.g. 2629-26) groups the cash expenses paid together by one transfer to the cash office.
-- One sequence for all divisions that never resets (waiting on Dad's confirmation); the first CE is 2629.
ALTER TABLE expenses ADD COLUMN ce_number TEXT;
ALTER TABLE expenses ADD COLUMN ce_seq INTEGER;
CREATE INDEX expenses_ce_seq_idx ON expenses (ce_seq);
