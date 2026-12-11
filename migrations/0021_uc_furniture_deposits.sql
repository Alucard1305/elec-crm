-- Dad #494/#492/#498: Urban Capital rentals, phase 3. Furniture list per property/unit (bought and replaced; the money
-- is an Expense in category Furniture), deposit returned date on contracts. Photos use attachments (uc_unit, uc_lease).
CREATE TABLE `uc_furniture` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`project_id` integer NOT NULL REFERENCES `projects`(`id`),
	`unit_id` integer REFERENCES `uc_units`(`id`),
	`item_date` text NOT NULL,
	`code` text,
	`description` text NOT NULL,
	`quantity` integer DEFAULT 1 NOT NULL,
	`unit_cost` integer,
	`supplier` text,
	`cash_ref` text,
	`replaced_date` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `uc_furniture_project_idx` ON `uc_furniture` (`project_id`);
--> statement-breakpoint
ALTER TABLE `uc_leases` ADD `deposit_returned_date` text;
