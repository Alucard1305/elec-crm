-- Phase 4: overtime on Fridays / holidays, and the attendance figures each salary line was calculated from.
ALTER TABLE `attendance` ADD `overtime_holiday_hours_centi` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `salary_run_lines` ADD `absence_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `salary_run_lines` ADD `overtime_hours_centi` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `salary_run_lines` ADD `overtime_holiday_hours_centi` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `salary_run_lines` ADD `has_attendance` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `salary_lines_run_employee_uq` ON `salary_run_lines` (`salary_run_id`,`employee_id`);--> statement-breakpoint
CREATE INDEX `audit_action_idx` ON `audit_log` (`action`);
