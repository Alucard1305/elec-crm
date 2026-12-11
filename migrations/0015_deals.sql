-- Dad #791/#797: Deals area, Super Admin only. Incoming requests (emails to info@elec-qatar.com, calls, ...),
-- urgency reminders, notes and negotiation files. No estimate or client code needed (#625).
CREATE TABLE `deals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`received_date` text NOT NULL,
	`company` text NOT NULL,
	`contact` text,
	`source` text DEFAULT 'email' NOT NULL,
	`subject` text NOT NULL,
	`stage` text DEFAULT 'new' NOT NULL,
	`urgent` integer DEFAULT false NOT NULL,
	`reminder_date` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `deals_stage_idx` ON `deals` (`stage`);
