ALTER TABLE `users` ADD `employee_code` text;--> statement-breakpoint
CREATE UNIQUE INDEX `users_employee_code_uq` ON `users` (`employee_code`);