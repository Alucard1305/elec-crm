-- Dad #1571, #1586: the user who added a product. A plain user sees the products with nobody here
-- (all the existing ones) and their own; Admins and Super Admins see every product.
ALTER TABLE `products` ADD `added_by` integer REFERENCES `users`(`id`);
