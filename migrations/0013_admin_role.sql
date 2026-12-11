-- Dad #776: Admin role, between Super Admin and User. Edits every tab of every division;
-- user access, Admin area, imports, deletes and approvals stay with the Super Admin.
ALTER TABLE `users` ADD `is_admin` integer DEFAULT false NOT NULL;
