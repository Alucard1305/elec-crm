-- Dad #1657: the user whose supplier this is. A plain user sees only their own suppliers and those suppliers' products;
-- Admins and Super Admins see every supplier and set the owner. Existing suppliers have nobody, so only Admins see them until assigned.
ALTER TABLE `suppliers` ADD `added_by` integer REFERENCES `users`(`id`);
