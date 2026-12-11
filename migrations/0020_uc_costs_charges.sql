-- Dad #490/#492/#496: Urban Capital rentals, phase 2. Unit costs are ordinary expenses (bank, cheque, approval) that may
-- name a unit of the property; charges to tenants (Kahramaa, contract fee, damage...) are their own list.
ALTER TABLE `expenses` ADD `uc_unit_id` integer REFERENCES `uc_units`(`id`);
--> statement-breakpoint
CREATE INDEX `expenses_uc_unit_idx` ON `expenses` (`uc_unit_id`);
--> statement-breakpoint
CREATE TABLE `uc_charges` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`lease_id` integer NOT NULL REFERENCES `uc_leases`(`id`),
	`charge_date` text NOT NULL,
	`month` text NOT NULL,
	`type` text NOT NULL,
	`description` text,
	`amount` integer NOT NULL,
	`paid_date` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `uc_charges_lease_idx` ON `uc_charges` (`lease_id`);
