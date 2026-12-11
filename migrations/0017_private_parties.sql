-- Dad #821: clients and suppliers that only a Super Admin can see (with their projects, documents, payments and expenses).
ALTER TABLE `clients` ADD `super_admin_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `suppliers` ADD `super_admin_only` integer DEFAULT false NOT NULL;
