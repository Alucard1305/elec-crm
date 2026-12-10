-- Dad #706: divisions set by hand on a client, on top of the divisions of its projects.
CREATE TABLE `client_divisions` (
	`client_id` integer NOT NULL REFERENCES `clients`(`id`),
	`division_id` integer NOT NULL REFERENCES `divisions`(`id`),
	PRIMARY KEY (`client_id`, `division_id`)
);
CREATE INDEX `client_divisions_division_idx` ON `client_divisions` (`division_id`);
