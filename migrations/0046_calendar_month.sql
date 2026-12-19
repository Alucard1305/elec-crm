-- Dad #1671: the month a project's order came in ("2020-08"); the project calendar shows it in that year and month.
ALTER TABLE `projects` ADD `calendar_month` text;
-- Dad #1673: a cash expense's Month ("December", #1140) becomes a calendar month with its year ("2026-12"): the year of the
-- expense date, or the year before when the month is later than the date (a 3 Jan 2027 expense for December is December 2026).
UPDATE `expenses` SET `expense_month` = (
  SELECT printf('%04d-%02d', CAST(substr(`expense_date`, 1, 4) AS integer) - (m.n > CAST(substr(`expense_date`, 6, 2) AS integer)), m.n)
  FROM (SELECT 1 AS n, 'January' AS name UNION ALL SELECT 2, 'February' UNION ALL SELECT 3, 'March' UNION ALL SELECT 4, 'April'
        UNION ALL SELECT 5, 'May' UNION ALL SELECT 6, 'June' UNION ALL SELECT 7, 'July' UNION ALL SELECT 8, 'August'
        UNION ALL SELECT 9, 'September' UNION ALL SELECT 10, 'October' UNION ALL SELECT 11, 'November' UNION ALL SELECT 12, 'December') m
  WHERE m.name = `expense_month`)
WHERE `expense_month` IN ('January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December');
