-- Dad #1671: the month a project's order came in ("2020-08"); the project calendar shows it in that year and month.
ALTER TABLE `projects` ADD `calendar_month` text;
-- Dad #1673: a cash expense's Month ("December", #1140) becomes a calendar month with its year ("2026-12"), taking the year of the expense date.
UPDATE `expenses` SET `expense_month` = substr(`expense_date`, 1, 4) || '-' || CASE `expense_month`
  WHEN 'January' THEN '01' WHEN 'February' THEN '02' WHEN 'March' THEN '03' WHEN 'April' THEN '04' WHEN 'May' THEN '05' WHEN 'June' THEN '06'
  WHEN 'July' THEN '07' WHEN 'August' THEN '08' WHEN 'September' THEN '09' WHEN 'October' THEN '10' WHEN 'November' THEN '11' WHEN 'December' THEN '12' END
WHERE `expense_month` IN ('January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December');
