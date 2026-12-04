CREATE TABLE `doc_links` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`token` text NOT NULL,
	`doc_type` text NOT NULL,
	`doc_id` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`revoked_at` integer,
	`view_count` integer DEFAULT 0 NOT NULL,
	`last_viewed_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `doc_links_token_uq` ON `doc_links` (`token`);--> statement-breakpoint
CREATE INDEX `doc_links_doc_idx` ON `doc_links` (`doc_type`,`doc_id`);--> statement-breakpoint
-- Electronic stamps taken from the divisions' own documents (docs/assets samples). Replaceable in Admin.
UPDATE `divisions` SET `stamp_key` = '/brand/stamp-eq-technical.png' WHERE `slug` = 'eq-technical' AND `stamp_key` IS NULL;--> statement-breakpoint
UPDATE `divisions` SET `stamp_key` = '/brand/stamp-carlen.png' WHERE `slug` = 'carlen' AND `stamp_key` IS NULL;
