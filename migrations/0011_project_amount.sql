-- Dad #696: projects carry an amount (minor units) in QAR by default, any currency selectable.
ALTER TABLE `projects` ADD `amount` integer;
ALTER TABLE `projects` ADD `currency` text NOT NULL DEFAULT 'QAR';
