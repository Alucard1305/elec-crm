-- Dad #1671: the month a project's order came in ("2020-08"); the project calendar shows it in that year and month.
ALTER TABLE `projects` ADD `calendar_month` text;
-- Dad #1673: a cash expense's Month ("December", #1140) becomes a calendar month with its year ("2026-12"): the year of the
-- expense date, or the year before when the month is later than the date (a 3 Jan 2027 expense for December is December 2026).
-- Month number from its first 3 letters' place in one string (D1 refuses a 12-way UNION).
UPDATE `expenses` SET `expense_month` = printf('%04d-%02d',
    CAST(substr(`expense_date`, 1, 4) AS integer)
      - ((instr('JanFebMarAprMayJunJulAugSepOctNovDec', substr(`expense_month`, 1, 3)) + 2) / 3 > CAST(substr(`expense_date`, 6, 2) AS integer)),
    (instr('JanFebMarAprMayJunJulAugSepOctNovDec', substr(`expense_month`, 1, 3)) + 2) / 3)
WHERE `expense_month` IN ('January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December');
