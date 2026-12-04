ALTER TABLE `supplier_contacts` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
CREATE INDEX `products_code_desc_idx` ON `products` (`is_active`,`code`);