CREATE TABLE `amc_contracts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`visit_frequency` text NOT NULL,
	`visits_per_period` integer DEFAULT 1 NOT NULL,
	`billing_basis` text DEFAULT 'per_period' NOT NULL,
	`value_per_unit` integer DEFAULT 0 NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`scope` text,
	`renewal_reminder_days` integer DEFAULT 30 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `amc_division_idx` ON `amc_contracts` (`division_id`);--> statement-breakpoint
CREATE INDEX `amc_project_idx` ON `amc_contracts` (`project_id`);--> statement-breakpoint
CREATE INDEX `amc_end_date_idx` ON `amc_contracts` (`end_date`);--> statement-breakpoint
CREATE TABLE `amc_visits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`contract_id` integer NOT NULL,
	`scheduled_date` text NOT NULL,
	`done_date` text,
	`technician` text,
	`report_notes` text,
	`invoice_id` integer,
	`is_invoiced` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'scheduled' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`contract_id`) REFERENCES `amc_contracts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `amc_visits_contract_idx` ON `amc_visits` (`contract_id`);--> statement-breakpoint
CREATE INDEX `amc_visits_date_idx` ON `amc_visits` (`scheduled_date`);--> statement-breakpoint
CREATE INDEX `amc_visits_invoice_idx` ON `amc_visits` (`invoice_id`);--> statement-breakpoint
CREATE TABLE `approval_actions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`doc_type` text NOT NULL,
	`doc_id` integer NOT NULL,
	`action` text NOT NULL,
	`user_id` integer NOT NULL,
	`comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `approval_doc_idx` ON `approval_actions` (`doc_type`,`doc_id`);--> statement-breakpoint
CREATE INDEX `approval_division_idx` ON `approval_actions` (`division_id`);--> statement-breakpoint
CREATE INDEX `approval_user_idx` ON `approval_actions` (`user_id`);--> statement-breakpoint
CREATE TABLE `attachments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` integer NOT NULL,
	`division_id` integer,
	`r2_key` text NOT NULL,
	`file_name` text NOT NULL,
	`content_type` text,
	`size_bytes` integer,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `attachments_entity_idx` ON `attachments` (`entity_type`,`entity_id`);--> statement-breakpoint
CREATE INDEX `attachments_division_idx` ON `attachments` (`division_id`);--> statement-breakpoint
CREATE TABLE `attendance` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`employee_id` integer NOT NULL,
	`month` text NOT NULL,
	`days_worked` integer DEFAULT 0 NOT NULL,
	`overtime_hours_centi` integer DEFAULT 0 NOT NULL,
	`absence_days` integer DEFAULT 0 NOT NULL,
	`leave_days` integer DEFAULT 0 NOT NULL,
	`import_batch` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_emp_month_uq` ON `attendance` (`employee_id`,`month`);--> statement-breakpoint
CREATE INDEX `attendance_division_month_idx` ON `attendance` (`division_id`,`month`);--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer,
	`division_id` integer,
	`entity_type` text NOT NULL,
	`entity_id` integer NOT NULL,
	`action` text NOT NULL,
	`changes` text,
	`summary` text,
	`at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `audit_entity_idx` ON `audit_log` (`entity_type`,`entity_id`,`at`);--> statement-breakpoint
CREATE INDEX `audit_user_idx` ON `audit_log` (`user_id`);--> statement-breakpoint
CREATE INDEX `audit_division_idx` ON `audit_log` (`division_id`);--> statement-breakpoint
CREATE INDEX `audit_at_idx` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE `bank_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`kind` text DEFAULT 'bank' NOT NULL,
	`bank_name` text NOT NULL,
	`account_name` text NOT NULL,
	`account_number` text,
	`iban` text,
	`swift` text,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`opening_balance` integer DEFAULT 0 NOT NULL,
	`opening_date` text,
	`show_on_documents` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bank_accounts_division_idx` ON `bank_accounts` (`division_id`);--> statement-breakpoint
CREATE TABLE `bank_transactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`bank_account_id` integer NOT NULL,
	`txn_date` text NOT NULL,
	`amount` integer NOT NULL,
	`source_type` text NOT NULL,
	`source_id` integer,
	`project_id` integer,
	`description` text,
	`reference` text,
	`transfer_group_id` integer,
	`status` text DEFAULT 'posted' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `bank_txn_division_idx` ON `bank_transactions` (`division_id`);--> statement-breakpoint
CREATE INDEX `bank_txn_account_date_idx` ON `bank_transactions` (`bank_account_id`,`txn_date`);--> statement-breakpoint
CREATE INDEX `bank_txn_source_idx` ON `bank_transactions` (`source_type`,`source_id`);--> statement-breakpoint
CREATE INDEX `bank_txn_project_idx` ON `bank_transactions` (`project_id`);--> statement-breakpoint
CREATE TABLE `client_purchase_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`client_id` integer NOT NULL,
	`contact_id` integer,
	`estimate_id` integer,
	`client_po_number` text NOT NULL,
	`client_po_date` text,
	`scan_key` text,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimates`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cpo_division_idx` ON `client_purchase_orders` (`division_id`);--> statement-breakpoint
CREATE INDEX `cpo_project_idx` ON `client_purchase_orders` (`project_id`);--> statement-breakpoint
CREATE INDEX `cpo_client_idx` ON `client_purchase_orders` (`client_id`);--> statement-breakpoint
CREATE INDEX `cpo_contact_idx` ON `client_purchase_orders` (`contact_id`);--> statement-breakpoint
CREATE INDEX `cpo_estimate_idx` ON `client_purchase_orders` (`estimate_id`);--> statement-breakpoint
CREATE INDEX `cpo_status_idx` ON `client_purchase_orders` (`status`);--> statement-breakpoint
CREATE INDEX `cpo_client_po_number_idx` ON `client_purchase_orders` (`client_po_number`);--> statement-breakpoint
CREATE TABLE `clients` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`type` text DEFAULT 'company' NOT NULL,
	`name` text NOT NULL,
	`country` text DEFAULT 'Qatar' NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`address` text,
	`po_box` text,
	`city` text,
	`phone` text,
	`email` text,
	`website` text,
	`cr_number` text,
	`tax_number` text,
	`payment_terms` text,
	`credit_limit` integer,
	`industry` text,
	`notes` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `clients_code_uq` ON `clients` (`code`);--> statement-breakpoint
CREATE INDEX `clients_name_idx` ON `clients` (`name`);--> statement-breakpoint
CREATE INDEX `clients_status_idx` ON `clients` (`status`);--> statement-breakpoint
CREATE TABLE `contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`client_id` integer NOT NULL,
	`title` text,
	`name` text NOT NULL,
	`role` text,
	`phone` text,
	`mobile` text,
	`email` text,
	`is_primary` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `contacts_client_idx` ON `contacts` (`client_id`);--> statement-breakpoint
CREATE INDEX `contacts_name_idx` ON `contacts` (`name`);--> statement-breakpoint
CREATE TABLE `delivery_note_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`delivery_note_id` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`product_id` integer,
	`code` text,
	`description` text NOT NULL,
	`unit` text DEFAULT 'PCS' NOT NULL,
	`qty_milli` integer DEFAULT 1000 NOT NULL,
	`unit_price` integer DEFAULT 0 NOT NULL,
	`discount_bp` integer DEFAULT 0 NOT NULL,
	`line_total` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`delivery_note_id`) REFERENCES `delivery_notes`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `dn_lines_dn_idx` ON `delivery_note_lines` (`delivery_note_id`);--> statement-breakpoint
CREATE INDEX `dn_lines_product_idx` ON `delivery_note_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `delivery_notes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`client_id` integer NOT NULL,
	`contact_id` integer,
	`client_po_id` integer,
	`invoice_id` integer,
	`delivery_address` text,
	`delivered_at` text,
	`received_by_name` text,
	`signed_copy_key` text,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_po_id`) REFERENCES `client_purchase_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `dn_division_idx` ON `delivery_notes` (`division_id`);--> statement-breakpoint
CREATE INDEX `dn_project_idx` ON `delivery_notes` (`project_id`);--> statement-breakpoint
CREATE INDEX `dn_client_idx` ON `delivery_notes` (`client_id`);--> statement-breakpoint
CREATE INDEX `dn_contact_idx` ON `delivery_notes` (`contact_id`);--> statement-breakpoint
CREATE INDEX `dn_cpo_idx` ON `delivery_notes` (`client_po_id`);--> statement-breakpoint
CREATE INDEX `dn_invoice_idx` ON `delivery_notes` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `dn_status_idx` ON `delivery_notes` (`status`);--> statement-breakpoint
CREATE INDEX `dn_number_idx` ON `delivery_notes` (`division_id`,`number`);--> statement-breakpoint
CREATE INDEX `dn_rev_group_idx` ON `delivery_notes` (`revision_group_id`);--> statement-breakpoint
CREATE TABLE `division_approvers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `div_approver_uq` ON `division_approvers` (`division_id`,`user_id`);--> statement-breakpoint
CREATE INDEX `div_approver_user_idx` ON `division_approvers` (`user_id`);--> statement-breakpoint
CREATE TABLE `division_sender_emails` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`address` text NOT NULL,
	`display_name` text NOT NULL,
	`is_verified` integer DEFAULT false NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `dse_division_idx` ON `division_sender_emails` (`division_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `dse_address_uq` ON `division_sender_emails` (`division_id`,`address`);--> statement-breakpoint
CREATE TABLE `divisions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`legal_name` text NOT NULL,
	`tagline` text,
	`activity_line` text,
	`address` text,
	`po_box` text,
	`city` text,
	`country` text DEFAULT 'Qatar',
	`phone` text,
	`email` text,
	`website` text,
	`cr_number` text,
	`vat_number` text,
	`logo_key` text,
	`stamp_key` text,
	`primary_color` text DEFAULT '#1A1A1A' NOT NULL,
	`accent_color` text DEFAULT '#F2E030' NOT NULL,
	`footer_text` text,
	`default_payment_terms` text,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`is_group` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `divisions_slug_uq` ON `divisions` (`slug`);--> statement-breakpoint
CREATE TABLE `email_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer,
	`doc_type` text NOT NULL,
	`doc_id` integer NOT NULL,
	`sender_email_id` integer,
	`from_address` text NOT NULL,
	`to_addresses` text NOT NULL,
	`cc_addresses` text,
	`subject` text NOT NULL,
	`body` text,
	`link_token` text,
	`link_expires_at` integer,
	`provider_id` text,
	`status` text DEFAULT 'queued' NOT NULL,
	`error` text,
	`sent_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`sender_email_id`) REFERENCES `division_sender_emails`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `email_log_doc_idx` ON `email_log` (`doc_type`,`doc_id`);--> statement-breakpoint
CREATE INDEX `email_log_division_idx` ON `email_log` (`division_id`);--> statement-breakpoint
CREATE INDEX `email_log_sender_idx` ON `email_log` (`sender_email_id`);--> statement-breakpoint
CREATE INDEX `email_log_token_idx` ON `email_log` (`link_token`);--> statement-breakpoint
CREATE TABLE `email_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer,
	`doc_type` text NOT NULL,
	`name` text NOT NULL,
	`subject` text NOT NULL,
	`body` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `email_templates_division_doc_idx` ON `email_templates` (`division_id`,`doc_type`);--> statement-breakpoint
CREATE TABLE `employees` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`employee_number` text NOT NULL,
	`name` text NOT NULL,
	`job_title` text,
	`nationality` text,
	`qid` text,
	`qid_expiry` text,
	`passport_number` text,
	`passport_expiry` text,
	`joining_date` text,
	`basic_salary` integer DEFAULT 0 NOT NULL,
	`housing_allowance` integer DEFAULT 0 NOT NULL,
	`transport_allowance` integer DEFAULT 0 NOT NULL,
	`other_allowance` integer DEFAULT 0 NOT NULL,
	`overtime_rate` integer DEFAULT 0 NOT NULL,
	`bank_name` text,
	`iban` text,
	`phone` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `employees_number_uq` ON `employees` (`employee_number`);--> statement-breakpoint
CREATE INDEX `employees_division_idx` ON `employees` (`division_id`);--> statement-breakpoint
CREATE INDEX `employees_name_idx` ON `employees` (`name`);--> statement-breakpoint
CREATE INDEX `employees_status_idx` ON `employees` (`status`);--> statement-breakpoint
CREATE TABLE `estimate_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`estimate_id` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`product_id` integer,
	`code` text,
	`description` text NOT NULL,
	`unit` text DEFAULT 'PCS' NOT NULL,
	`qty_milli` integer DEFAULT 1000 NOT NULL,
	`unit_price` integer DEFAULT 0 NOT NULL,
	`discount_bp` integer DEFAULT 0 NOT NULL,
	`line_total` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`unit_cost` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `estimate_lines_estimate_idx` ON `estimate_lines` (`estimate_id`);--> statement-breakpoint
CREATE INDEX `estimate_lines_product_idx` ON `estimate_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `estimates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`client_id` integer NOT NULL,
	`contact_id` integer,
	`valid_until` text,
	`delivery_terms` text,
	`expected_cost` integer DEFAULT 0 NOT NULL,
	`sent_at` integer,
	`accepted_at` integer,
	`lost_reason` text,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `estimates_division_idx` ON `estimates` (`division_id`);--> statement-breakpoint
CREATE INDEX `estimates_project_idx` ON `estimates` (`project_id`);--> statement-breakpoint
CREATE INDEX `estimates_client_idx` ON `estimates` (`client_id`);--> statement-breakpoint
CREATE INDEX `estimates_contact_idx` ON `estimates` (`contact_id`);--> statement-breakpoint
CREATE INDEX `estimates_status_idx` ON `estimates` (`status`);--> statement-breakpoint
CREATE INDEX `estimates_number_idx` ON `estimates` (`division_id`,`number`);--> statement-breakpoint
CREATE INDEX `estimates_rev_group_idx` ON `estimates` (`revision_group_id`);--> statement-breakpoint
CREATE INDEX `estimates_date_idx` ON `estimates` (`doc_date`);--> statement-breakpoint
CREATE TABLE `exchange_rates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`currency` text NOT NULL,
	`rate_micros` integer NOT NULL,
	`effective_date` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `fx_currency_date_idx` ON `exchange_rates` (`currency`,`effective_date`);--> statement-breakpoint
CREATE TABLE `expenses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer NOT NULL,
	`supplier_id` integer,
	`supplier_po_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`expense_date` text NOT NULL,
	`category` text NOT NULL,
	`description` text NOT NULL,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`method` text NOT NULL,
	`cheque_number` text,
	`cheque_date` text,
	`bank_account_id` integer,
	`receipt_key` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_po_id`) REFERENCES `supplier_purchase_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `expenses_division_idx` ON `expenses` (`division_id`);--> statement-breakpoint
CREATE INDEX `expenses_project_idx` ON `expenses` (`project_id`);--> statement-breakpoint
CREATE INDEX `expenses_supplier_idx` ON `expenses` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `expenses_spo_idx` ON `expenses` (`supplier_po_id`);--> statement-breakpoint
CREATE INDEX `expenses_bank_idx` ON `expenses` (`bank_account_id`);--> statement-breakpoint
CREATE INDEX `expenses_date_idx` ON `expenses` (`expense_date`);--> statement-breakpoint
CREATE INDEX `expenses_status_idx` ON `expenses` (`status`);--> statement-breakpoint
CREATE INDEX `expenses_category_idx` ON `expenses` (`category`);--> statement-breakpoint
CREATE TABLE `goods_receipt_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`goods_receipt_id` integer NOT NULL,
	`supplier_po_line_id` integer NOT NULL,
	`product_id` integer,
	`qty_milli` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_po_line_id`) REFERENCES `supplier_po_lines`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `gr_lines_gr_idx` ON `goods_receipt_lines` (`goods_receipt_id`);--> statement-breakpoint
CREATE INDEX `gr_lines_spo_line_idx` ON `goods_receipt_lines` (`supplier_po_line_id`);--> statement-breakpoint
CREATE INDEX `gr_lines_product_idx` ON `goods_receipt_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `goods_receipts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`supplier_po_id` integer NOT NULL,
	`receipt_date` text NOT NULL,
	`received_by` text,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_po_id`) REFERENCES `supplier_purchase_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `gr_division_idx` ON `goods_receipts` (`division_id`);--> statement-breakpoint
CREATE INDEX `gr_spo_idx` ON `goods_receipts` (`supplier_po_id`);--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`target` text NOT NULL,
	`file_name` text NOT NULL,
	`rows_total` integer DEFAULT 0 NOT NULL,
	`rows_imported` integer DEFAULT 0 NOT NULL,
	`rows_skipped` integer DEFAULT 0 NOT NULL,
	`rows_failed` integer DEFAULT 0 NOT NULL,
	`report` text,
	`status` text DEFAULT 'running' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `import_batches_target_idx` ON `import_batches` (`target`);--> statement-breakpoint
CREATE TABLE `import_mappings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`target` text NOT NULL,
	`name` text NOT NULL,
	`mapping` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE INDEX `import_mappings_target_idx` ON `import_mappings` (`target`);--> statement-breakpoint
CREATE TABLE `invoice_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`invoice_id` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`product_id` integer,
	`code` text,
	`description` text NOT NULL,
	`unit` text DEFAULT 'PCS' NOT NULL,
	`qty_milli` integer DEFAULT 1000 NOT NULL,
	`unit_price` integer DEFAULT 0 NOT NULL,
	`discount_bp` integer DEFAULT 0 NOT NULL,
	`line_total` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`unit_cost` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `invoice_lines_invoice_idx` ON `invoice_lines` (`invoice_id`);--> statement-breakpoint
CREATE INDEX `invoice_lines_product_idx` ON `invoice_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `invoices` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`client_id` integer NOT NULL,
	`contact_id` integer,
	`type` text DEFAULT 'final' NOT NULL,
	`estimate_id` integer,
	`client_po_id` integer,
	`amc_contract_id` integer,
	`due_date` text,
	`retention_bp` integer DEFAULT 0 NOT NULL,
	`retention_amount` integer DEFAULT 0 NOT NULL,
	`retention_released` integer DEFAULT 0 NOT NULL,
	`amount_paid` integer DEFAULT 0 NOT NULL,
	`balance` integer DEFAULT 0 NOT NULL,
	`payment_status` text DEFAULT 'unpaid' NOT NULL,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`estimate_id`) REFERENCES `estimates`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_po_id`) REFERENCES `client_purchase_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`amc_contract_id`) REFERENCES `amc_contracts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `invoices_division_idx` ON `invoices` (`division_id`);--> statement-breakpoint
CREATE INDEX `invoices_project_idx` ON `invoices` (`project_id`);--> statement-breakpoint
CREATE INDEX `invoices_client_idx` ON `invoices` (`client_id`);--> statement-breakpoint
CREATE INDEX `invoices_contact_idx` ON `invoices` (`contact_id`);--> statement-breakpoint
CREATE INDEX `invoices_estimate_idx` ON `invoices` (`estimate_id`);--> statement-breakpoint
CREATE INDEX `invoices_cpo_idx` ON `invoices` (`client_po_id`);--> statement-breakpoint
CREATE INDEX `invoices_amc_idx` ON `invoices` (`amc_contract_id`);--> statement-breakpoint
CREATE INDEX `invoices_status_idx` ON `invoices` (`status`);--> statement-breakpoint
CREATE INDEX `invoices_payment_status_idx` ON `invoices` (`payment_status`,`due_date`);--> statement-breakpoint
CREATE INDEX `invoices_number_idx` ON `invoices` (`division_id`,`number`);--> statement-breakpoint
CREATE INDEX `invoices_rev_group_idx` ON `invoices` (`revision_group_id`);--> statement-breakpoint
CREATE INDEX `invoices_date_idx` ON `invoices` (`doc_date`);--> statement-breakpoint
CREATE TABLE `letter_templates` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer,
	`name` text NOT NULL,
	`subject` text,
	`body` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `letter_templates_division_idx` ON `letter_templates` (`division_id`);--> statement-breakpoint
CREATE TABLE `letters` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`client_id` integer,
	`contact_id` integer,
	`supplier_id` integer,
	`template_id` integer,
	`body` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `letters_division_idx` ON `letters` (`division_id`);--> statement-breakpoint
CREATE INDEX `letters_project_idx` ON `letters` (`project_id`);--> statement-breakpoint
CREATE INDEX `letters_client_idx` ON `letters` (`client_id`);--> statement-breakpoint
CREATE INDEX `letters_contact_idx` ON `letters` (`contact_id`);--> statement-breakpoint
CREATE INDEX `letters_supplier_idx` ON `letters` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `letters_status_idx` ON `letters` (`status`);--> statement-breakpoint
CREATE INDEX `letters_number_idx` ON `letters` (`division_id`,`number`);--> statement-breakpoint
CREATE TABLE `notifications` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`division_id` integer,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text,
	`doc_type` text,
	`doc_id` integer,
	`link` text,
	`read_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `notifications_user_read_idx` ON `notifications` (`user_id`,`read_at`);--> statement-breakpoint
CREATE INDEX `notifications_doc_idx` ON `notifications` (`doc_type`,`doc_id`);--> statement-breakpoint
CREATE TABLE `number_sequences` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`doc_type` text NOT NULL,
	`year` integer NOT NULL,
	`next_number` integer DEFAULT 1 NOT NULL,
	`padding` integer DEFAULT 3 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `num_seq_uq` ON `number_sequences` (`division_id`,`doc_type`,`year`);--> statement-breakpoint
CREATE TABLE `payment_allocations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`payment_id` integer NOT NULL,
	`invoice_id` integer NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`payment_id`) REFERENCES `payments_received`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`invoice_id`) REFERENCES `invoices`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `pay_alloc_payment_idx` ON `payment_allocations` (`payment_id`);--> statement-breakpoint
CREATE INDEX `pay_alloc_invoice_idx` ON `payment_allocations` (`invoice_id`);--> statement-breakpoint
CREATE TABLE `payments_received` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`client_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`payment_date` text NOT NULL,
	`method` text NOT NULL,
	`cheque_number` text,
	`cheque_date` text,
	`cheque_bank` text,
	`cheque_status` text,
	`amount` integer NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`bank_account_id` integer NOT NULL,
	`reference` text,
	`notes` text,
	`attachment_key` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `payments_division_idx` ON `payments_received` (`division_id`);--> statement-breakpoint
CREATE INDEX `payments_client_idx` ON `payments_received` (`client_id`);--> statement-breakpoint
CREATE INDEX `payments_project_idx` ON `payments_received` (`project_id`);--> statement-breakpoint
CREATE INDEX `payments_bank_idx` ON `payments_received` (`bank_account_id`);--> statement-breakpoint
CREATE INDEX `payments_date_idx` ON `payments_received` (`payment_date`);--> statement-breakpoint
CREATE INDEX `payments_status_idx` ON `payments_received` (`status`);--> statement-breakpoint
CREATE INDEX `payments_cheque_idx` ON `payments_received` (`cheque_status`,`cheque_date`);--> statement-breakpoint
CREATE TABLE `products` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`description` text NOT NULL,
	`category` text,
	`brand` text,
	`unit` text DEFAULT 'PCS' NOT NULL,
	`cost_price` integer DEFAULT 0 NOT NULL,
	`cost_currency` text DEFAULT 'QAR' NOT NULL,
	`selling_price` integer DEFAULT 0 NOT NULL,
	`stock_qty_milli` integer DEFAULT 0 NOT NULL,
	`reorder_level_milli` integer DEFAULT 0 NOT NULL,
	`default_supplier_id` integer,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`default_supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `products_code_uq` ON `products` (`code`);--> statement-breakpoint
CREATE INDEX `products_description_idx` ON `products` (`description`);--> statement-breakpoint
CREATE INDEX `products_category_idx` ON `products` (`category`);--> statement-breakpoint
CREATE INDEX `products_brand_idx` ON `products` (`brand`);--> statement-breakpoint
CREATE INDEX `products_supplier_idx` ON `products` (`default_supplier_id`);--> statement-breakpoint
CREATE TABLE `projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`client_id` integer NOT NULL,
	`seq` integer NOT NULL,
	`code` text NOT NULL,
	`description` text NOT NULL,
	`type` text DEFAULT 'supply' NOT NULL,
	`status` text DEFAULT 'open' NOT NULL,
	`site_location` text,
	`start_date` text,
	`end_date` text,
	`contact_id` integer,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`client_id`) REFERENCES `clients`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_code_uq` ON `projects` (`code`);--> statement-breakpoint
CREATE UNIQUE INDEX `projects_client_seq_uq` ON `projects` (`client_id`,`seq`);--> statement-breakpoint
CREATE INDEX `projects_division_idx` ON `projects` (`division_id`);--> statement-breakpoint
CREATE INDEX `projects_status_idx` ON `projects` (`status`);--> statement-breakpoint
CREATE INDEX `projects_contact_idx` ON `projects` (`contact_id`);--> statement-breakpoint
CREATE TABLE `rfq_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`rfq_id` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`product_id` integer,
	`code` text,
	`description` text NOT NULL,
	`unit` text DEFAULT 'PCS' NOT NULL,
	`qty_milli` integer DEFAULT 1000 NOT NULL,
	`unit_price` integer DEFAULT 0 NOT NULL,
	`discount_bp` integer DEFAULT 0 NOT NULL,
	`line_total` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`quoted_unit_price` integer,
	`quoted_lead_time` text,
	FOREIGN KEY (`rfq_id`) REFERENCES `rfqs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `rfq_lines_rfq_idx` ON `rfq_lines` (`rfq_id`);--> statement-breakpoint
CREATE INDEX `rfq_lines_product_idx` ON `rfq_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `rfqs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`supplier_id` integer NOT NULL,
	`supplier_contact_id` integer,
	`reply_due_date` text,
	`reply_received_date` text,
	`reply_reference` text,
	`reply_file_key` text,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_contact_id`) REFERENCES `supplier_contacts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `rfqs_division_idx` ON `rfqs` (`division_id`);--> statement-breakpoint
CREATE INDEX `rfqs_project_idx` ON `rfqs` (`project_id`);--> statement-breakpoint
CREATE INDEX `rfqs_supplier_idx` ON `rfqs` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `rfqs_supplier_contact_idx` ON `rfqs` (`supplier_contact_id`);--> statement-breakpoint
CREATE INDEX `rfqs_status_idx` ON `rfqs` (`status`);--> statement-breakpoint
CREATE INDEX `rfqs_number_idx` ON `rfqs` (`division_id`,`number`);--> statement-breakpoint
CREATE INDEX `rfqs_rev_group_idx` ON `rfqs` (`revision_group_id`);--> statement-breakpoint
CREATE TABLE `salary_run_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`salary_run_id` integer NOT NULL,
	`employee_id` integer NOT NULL,
	`basic` integer DEFAULT 0 NOT NULL,
	`allowances` integer DEFAULT 0 NOT NULL,
	`overtime` integer DEFAULT 0 NOT NULL,
	`deductions` integer DEFAULT 0 NOT NULL,
	`net` integer DEFAULT 0 NOT NULL,
	`days_worked` integer DEFAULT 0 NOT NULL,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`salary_run_id`) REFERENCES `salary_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`employee_id`) REFERENCES `employees`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `salary_lines_run_idx` ON `salary_run_lines` (`salary_run_id`);--> statement-breakpoint
CREATE INDEX `salary_lines_employee_idx` ON `salary_run_lines` (`employee_id`);--> statement-breakpoint
CREATE TABLE `salary_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`month` text NOT NULL,
	`bank_account_id` integer,
	`payment_date` text,
	`total_gross` integer DEFAULT 0 NOT NULL,
	`total_deductions` integer DEFAULT 0 NOT NULL,
	`total_net` integer DEFAULT 0 NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`bank_account_id`) REFERENCES `bank_accounts`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `salary_runs_division_month_idx` ON `salary_runs` (`division_id`,`month`);--> statement-breakpoint
CREATE INDEX `salary_runs_bank_idx` ON `salary_runs` (`bank_account_id`);--> statement-breakpoint
CREATE INDEX `salary_runs_status_idx` ON `salary_runs` (`status`);--> statement-breakpoint
CREATE TABLE `saved_views` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer,
	`module` text NOT NULL,
	`name` text NOT NULL,
	`definition` text NOT NULL,
	`is_default` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `saved_views_user_module_idx` ON `saved_views` (`user_id`,`module`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`value` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `settings_key_uq` ON `settings` (`key`);--> statement-breakpoint
CREATE TABLE `stock_movements` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_id` integer NOT NULL,
	`division_id` integer,
	`qty_milli` integer NOT NULL,
	`reason` text NOT NULL,
	`doc_type` text,
	`doc_id` integer,
	`movement_date` text NOT NULL,
	`notes` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `stock_mov_product_idx` ON `stock_movements` (`product_id`);--> statement-breakpoint
CREATE INDEX `stock_mov_division_idx` ON `stock_movements` (`division_id`);--> statement-breakpoint
CREATE INDEX `stock_mov_doc_idx` ON `stock_movements` (`doc_type`,`doc_id`);--> statement-breakpoint
CREATE TABLE `supplier_contacts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`supplier_id` integer NOT NULL,
	`title` text,
	`name` text NOT NULL,
	`role` text,
	`phone` text,
	`email` text,
	`is_primary` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `supplier_contacts_supplier_idx` ON `supplier_contacts` (`supplier_id`);--> statement-breakpoint
CREATE TABLE `supplier_po_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`supplier_po_id` integer NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`product_id` integer,
	`code` text,
	`description` text NOT NULL,
	`unit` text DEFAULT 'PCS' NOT NULL,
	`qty_milli` integer DEFAULT 1000 NOT NULL,
	`unit_price` integer DEFAULT 0 NOT NULL,
	`discount_bp` integer DEFAULT 0 NOT NULL,
	`line_total` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`received_qty_milli` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`supplier_po_id`) REFERENCES `supplier_purchase_orders`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_id`) REFERENCES `products`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `spo_lines_spo_idx` ON `supplier_po_lines` (`supplier_po_id`);--> statement-breakpoint
CREATE INDEX `spo_lines_product_idx` ON `supplier_po_lines` (`product_id`);--> statement-breakpoint
CREATE TABLE `supplier_purchase_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`division_id` integer NOT NULL,
	`project_id` integer,
	`number` text,
	`number_year` integer,
	`number_seq` integer,
	`revision` integer DEFAULT 0 NOT NULL,
	`revision_group_id` integer,
	`is_latest_revision` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`doc_date` text NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`exchange_rate_micros` integer DEFAULT 1000000 NOT NULL,
	`payment_terms` text,
	`subject` text,
	`notes` text,
	`internal_notes` text,
	`subtotal` integer DEFAULT 0 NOT NULL,
	`discount_amount` integer DEFAULT 0 NOT NULL,
	`vat_bp` integer DEFAULT 0 NOT NULL,
	`vat_amount` integer DEFAULT 0 NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`pdf_key` text,
	`submitted_at` integer,
	`submitted_by` integer,
	`approved_at` integer,
	`approved_by` integer,
	`rejected_at` integer,
	`rejected_by` integer,
	`rejection_comment` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	`supplier_id` integer NOT NULL,
	`supplier_contact_id` integer,
	`rfq_id` integer,
	`object_text` text,
	`delivery_text` text,
	`goods_text` text,
	`payment_text` text,
	`receipt_status` text DEFAULT 'not_received' NOT NULL,
	`amount_paid` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_id`) REFERENCES `suppliers`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`supplier_contact_id`) REFERENCES `supplier_contacts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`rfq_id`) REFERENCES `rfqs`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `spo_division_idx` ON `supplier_purchase_orders` (`division_id`);--> statement-breakpoint
CREATE INDEX `spo_project_idx` ON `supplier_purchase_orders` (`project_id`);--> statement-breakpoint
CREATE INDEX `spo_supplier_idx` ON `supplier_purchase_orders` (`supplier_id`);--> statement-breakpoint
CREATE INDEX `spo_supplier_contact_idx` ON `supplier_purchase_orders` (`supplier_contact_id`);--> statement-breakpoint
CREATE INDEX `spo_rfq_idx` ON `supplier_purchase_orders` (`rfq_id`);--> statement-breakpoint
CREATE INDEX `spo_status_idx` ON `supplier_purchase_orders` (`status`);--> statement-breakpoint
CREATE INDEX `spo_number_idx` ON `supplier_purchase_orders` (`division_id`,`number`);--> statement-breakpoint
CREATE INDEX `spo_rev_group_idx` ON `supplier_purchase_orders` (`revision_group_id`);--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`code` text NOT NULL,
	`name` text NOT NULL,
	`country` text DEFAULT 'Qatar' NOT NULL,
	`currency` text DEFAULT 'QAR' NOT NULL,
	`address` text,
	`po_box` text,
	`city` text,
	`phone` text,
	`email` text,
	`website` text,
	`payment_terms` text,
	`notes` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `suppliers_code_uq` ON `suppliers` (`code`);--> statement-breakpoint
CREATE INDEX `suppliers_name_idx` ON `suppliers` (`name`);--> statement-breakpoint
CREATE TABLE `user_permissions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`division_id` integer NOT NULL,
	`module` text NOT NULL,
	`level` text DEFAULT 'edit' NOT NULL,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_perm_uq` ON `user_permissions` (`user_id`,`division_id`,`module`);--> statement-breakpoint
CREATE INDEX `user_perm_division_idx` ON `user_permissions` (`division_id`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`name` text,
	`job_title` text,
	`phone` text,
	`is_super_admin` integer DEFAULT false NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`default_division_id` integer,
	`last_login_at` integer,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`created_by` integer,
	`updated_by` integer,
	FOREIGN KEY (`default_division_id`) REFERENCES `divisions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_uq` ON `users` (`email`);