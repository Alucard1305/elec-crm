-- Dad #484/#488/#490 (fields #523): Urban Capital rentals, phase 1. A property is a UC project; units, tenancy contracts
-- (tenant details on the contract) and the rent received each month. Occupancy = a contract covers the month.
CREATE TABLE `uc_units` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL REFERENCES `projects`(`id`),
	`code` text NOT NULL,
	`description` text,
	`unit_type` text,
	`area_sqm` real,
	`owner_rent` integer,
	`monthly_costs` integer,
	`proposed_rent` integer,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uc_units_code_idx` ON `uc_units` (`code`);
--> statement-breakpoint
CREATE TABLE `uc_leases` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`unit_id` integer NOT NULL REFERENCES `uc_units`(`id`),
	`tenant_name` text NOT NULL,
	`nationality` text,
	`qatari_id` text,
	`passport` text,
	`mobile` text,
	`email` text,
	`start_date` text NOT NULL,
	`end_date` text,
	`monthly_rent` integer NOT NULL,
	`deposit` integer,
	`deposit_type` text,
	`payment_mode` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `uc_leases_unit_idx` ON `uc_leases` (`unit_id`);
--> statement-breakpoint
CREATE TABLE `uc_rent_receipts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lease_id` integer NOT NULL REFERENCES `uc_leases`(`id`),
	`month` text NOT NULL,
	`amount` integer NOT NULL,
	`paid_date` text,
	`mode` text,
	`reference` text,
	`bounced` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `uc_rent_receipts_lease_month_idx` ON `uc_rent_receipts` (`lease_id`, `month`);
