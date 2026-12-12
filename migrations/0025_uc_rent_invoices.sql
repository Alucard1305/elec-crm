-- Dad #842/#844/#846: rent invoices. A rent invoice is an invoice of type 'rent' for one contract period;
-- contracts link to a Tenant (client); charges put on an invoice remember it.
ALTER TABLE `invoices` ADD `uc_lease_id` integer REFERENCES `uc_leases`(`id`);
--> statement-breakpoint
ALTER TABLE `invoices` ADD `period_start` text;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `period_end` text;
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_rent_period_idx` ON `invoices` (`uc_lease_id`, `period_start`) WHERE `uc_lease_id` IS NOT NULL AND `is_latest_revision` = 1 AND `status` <> 'cancelled';
--> statement-breakpoint
ALTER TABLE `uc_leases` ADD `client_id` integer REFERENCES `clients`(`id`);
--> statement-breakpoint
ALTER TABLE `uc_charges` ADD `invoice_id` integer REFERENCES `invoices`(`id`);
