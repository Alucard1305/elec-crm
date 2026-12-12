-- Dad #895/#897: Carlen footer as on its own documents. Only replaces the seed values, so an Admin edit is kept.
UPDATE `divisions` SET `phone` = '7766 5980' WHERE `slug` = 'carlen' AND `phone` = '4001 3604';--> statement-breakpoint
UPDATE `divisions` SET `activity_line` = 'FM Facilities:     BOILERS HOT WATER - STEAM BOILERS - SOLAR - HVAC - POOLS - INSTALLATION & MAINTENANCE' WHERE `slug` = 'carlen' AND `activity_line` = 'SWIMMING POOLS, FOUNTAINS - SAUNA, SPA, STEAM ROOMS - REVERSE OSMOSIS - CIVIL, MEP & POOLS';
