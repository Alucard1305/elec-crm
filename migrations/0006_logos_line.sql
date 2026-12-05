-- Alberto (2026-12-05): Elec Qatar and EQ Technical logos without the text underneath, only the black line, everywhere.
UPDATE `divisions` SET `logo_key` = '/brand/logo-elec-qatar-line.png' WHERE `logo_key` = '/brand/logo-elec-qatar.png';--> statement-breakpoint
UPDATE `divisions` SET `logo_key` = '/brand/logo-eq-technical-line.png' WHERE `logo_key` = '/brand/logo-eq-technical.png';
