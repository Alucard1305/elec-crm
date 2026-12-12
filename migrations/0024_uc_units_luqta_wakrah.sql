-- Dad #836/#838/#840: Urban Capital properties and units from Dad's lists (12 Dec 2026).
-- Landlord and ground rent per property (project), and what the tenant pays besides rent per unit:
-- furnished (F/UF), Kahramaa (K) and wifi (WF), for the rent invoices to come (#842/#844).
ALTER TABLE `projects` ADD `uc_landlord` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `uc_ground_rent` integer;--> statement-breakpoint
ALTER TABLE `uc_units` ADD `furnished` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `uc_units` ADD `tenant_pays_kahramaa` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `uc_units` ADD `tenant_pays_wifi` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Villa Luqta (1170) and Wakrah (1174) only; Airport (1001) and Ain Khalid (493) wait for Dad's answers.
-- Each property becomes project <client>-1 of Dad's client, only if that client exists and has no such project (the demo database has neither).
-- Amounts: QAR per month in minor units. owner_rent = Dad's untitled column (what UC pays the owner); monthly_costs = his wifi column.
INSERT INTO `projects` (`division_id`, `client_id`, `seq`, `code`, `description`, `type`, `status`, `currency`, `uc_landlord`, `uc_ground_rent`)
SELECT d.id, c.id, 1, '1170-1', '1170-1 - Villa Luqta 4 Units', 'other', 'open', 'QAR', 'JASSIM AL KATER', 750000
FROM `divisions` d, `clients` c WHERE d.slug = 'urban-capital' AND c.code = '1170' AND c.status <> 'deleted'
AND NOT EXISTS (SELECT 1 FROM `projects` WHERE `code` = '1170-1') AND NOT EXISTS (SELECT 1 FROM `projects` WHERE `client_id` = c.id AND `seq` = 1);--> statement-breakpoint
INSERT INTO `projects` (`division_id`, `client_id`, `seq`, `code`, `description`, `type`, `status`, `currency`, `uc_landlord`, `uc_ground_rent`)
SELECT d.id, c.id, 1, '1174-1', '1174-1 - Wakrah Building 10 Units', 'other', 'open', 'QAR', 'MOHAMMED AL QADI', 3500000
FROM `divisions` d, `clients` c WHERE d.slug = 'urban-capital' AND c.code = '1174' AND c.status <> 'deleted'
AND NOT EXISTS (SELECT 1 FROM `projects` WHERE `code` = '1174-1') AND NOT EXISTS (SELECT 1 FROM `projects` WHERE `client_id` = c.id AND `seq` = 1);--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1170-1-1', '2BHK - F + K', '2BHK', 350000, 10000, 1, 1, 0 FROM `projects` p
WHERE p.code = '1170-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1170-1-1');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1170-1-2', '1BHK - F + K', '1BHK', 200000, 10000, 1, 1, 0 FROM `projects` p
WHERE p.code = '1170-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1170-1-2');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1170-1-3', 'Studio - F + K', 'Studio', 60000, 10000, 1, 1, 0 FROM `projects` p
WHERE p.code = '1170-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1170-1-3');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1170-1-4', '1BHK - F + K', '1BHK', 140000, 10000, 1, 1, 0 FROM `projects` p
WHERE p.code = '1170-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1170-1-4');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-1', '2BHK - F + K', '2BHK', 369000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-1');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-2', '2BHK - F + K', '2BHK', 369000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-2');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-3', '2BHK - F + K', '2BHK', 369000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-3');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-4', '2BHK - UF - Google', '2BHK', 350000, 4400, 0, 0, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-4');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-5', '2BHK - UF - Google', '2BHK', 350000, 4400, 0, 0, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-5');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-6', '2BHK - F + K', '2BHK', 369000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-6');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-7', '2BHK - F + K', '2BHK', 350000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-7');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-8', '2BHK - F + K', '2BHK', 369000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-8');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-9', '2BHK - F + K', '2BHK', 369000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-9');--> statement-breakpoint
INSERT INTO `uc_units` (`project_id`, `code`, `description`, `unit_type`, `owner_rent`, `monthly_costs`, `furnished`, `tenant_pays_kahramaa`, `tenant_pays_wifi`)
SELECT p.id, '1174-1-10', '1BHK - F + K', '1BHK', 261000, 4400, 1, 1, 0 FROM `projects` p
WHERE p.code = '1174-1' AND NOT EXISTS (SELECT 1 FROM `uc_units` WHERE `code` = '1174-1-10');
