-- Phase 3: outgoing cheques on expenses (pending until cleared), AMC visit periods for per-period invoicing.
ALTER TABLE `expenses` ADD `cheque_status` text;--> statement-breakpoint
ALTER TABLE `amc_visits` ADD `period_no` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
CREATE INDEX `expenses_cheque_idx` ON `expenses` (`cheque_status`);
