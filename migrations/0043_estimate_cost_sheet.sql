-- Dad #1372, #1465: a cost sheet per estimate (REF, DESCRIPTION, UNIT, QUANTITY, UNIT COST, TOTAL COST), Super Admin only.
-- It only works out the costs: nothing flows into the estimate's prices. The rows are kept as one JSON list.
CREATE TABLE estimate_cost_sheets (
  estimate_id INTEGER PRIMARY KEY NOT NULL REFERENCES estimates(id),
  lines TEXT NOT NULL DEFAULT '[]',
  updated_by INTEGER REFERENCES users(id),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000)
);
