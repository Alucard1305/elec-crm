-- Dad #1683: one running supplier number from 0001 (Qatar and overseas together), existing suppliers kept in their old code order
-- (numeric codes by value, then any others; deleted suppliers last). Two steps, so no new code clashes with an old one (codes are unique).
UPDATE suppliers SET code = 'tmp-' || (
  SELECT printf('%04d', n) FROM (
    SELECT id AS sid, ROW_NUMBER() OVER (
      ORDER BY status = 'deleted', code NOT GLOB '[0-9]*', CASE WHEN code GLOB '[0-9]*' THEN CAST(code AS INTEGER) END, code, id
    ) AS n FROM suppliers
  ) WHERE sid = suppliers.id
);
UPDATE suppliers SET code = substr(code, 5) WHERE code LIKE 'tmp-%';
