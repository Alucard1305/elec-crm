-- Dad #879: products that only a Super Admin can see (like clients and suppliers in 0017).
ALTER TABLE `products` ADD `super_admin_only` integer DEFAULT false NOT NULL;
