-- Dad #1090, #1097: a Jan-Dec calendar of every project, with free cells for each month's orders
-- and a free Division column at the end (EQ, EQ TECH, CP...), filled in by hand.
CREATE TABLE project_calendar (
  project_id INTEGER NOT NULL REFERENCES projects(id),
  year INTEGER NOT NULL,
  month INTEGER NOT NULL CHECK (month BETWEEN 1 AND 12),
  text TEXT NOT NULL,
  updated_by INTEGER REFERENCES users(id),
  updated_at INTEGER NOT NULL DEFAULT (unixepoch() * 1000),
  PRIMARY KEY (project_id, year, month)
);
ALTER TABLE projects ADD COLUMN calendar_division TEXT;
