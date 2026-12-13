-- Dad #1071: a project name typed with its own code in front ("516-1 - Panel Oxygen 300 Bar") showed the code twice.
-- The code is shown in front of the name already, so drop it from the name.
UPDATE projects SET description = TRIM(LTRIM(SUBSTR(description, LENGTH(code) + 1), ' -'))
WHERE description LIKE code || ' -%' AND LENGTH(TRIM(LTRIM(SUBSTR(description, LENGTH(code) + 1), ' -'))) > 0;
