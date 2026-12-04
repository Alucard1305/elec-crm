-- For now only Alberto (the first user, Group Super Admin) and Claudio Natali may use the CRM.
-- Claudio is added without a password: Alberto sets one in Admin › User access.
INSERT INTO `users` (`email`, `name`, `job_title`, `is_super_admin`, `status`)
  SELECT 'info@elec-qatar.com', 'Claudio Natali', NULL, 1, 'active'
  WHERE EXISTS (SELECT 1 FROM `users`) -- only on the live database, where Alberto already exists
    AND NOT EXISTS (SELECT 1 FROM `users` WHERE `email` = 'info@elec-qatar.com');
--> statement-breakpoint
UPDATE `users` SET `status` = 'disabled'
  WHERE `id` <> (SELECT MIN(`id`) FROM `users`) AND `email` <> 'info@elec-qatar.com';
--> statement-breakpoint
DELETE FROM `sessions` WHERE `user_id` IN (SELECT `id` FROM `users` WHERE `status` = 'disabled');
