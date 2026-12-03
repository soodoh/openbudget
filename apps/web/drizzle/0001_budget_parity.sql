DROP INDEX `target_categoryId_idx`;--> statement-breakpoint
CREATE UNIQUE INDEX `target_categoryId_unique` ON `target` (`category_id`);--> statement-breakpoint
ALTER TABLE `category` ADD `notes` text;--> statement-breakpoint
ALTER TABLE `category` ADD `linked_account_id` text REFERENCES financial_account(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `category_linked_account_id_unique` ON `category` (`linked_account_id`);--> statement-breakpoint
ALTER TABLE `transaction` ADD `import_id` text;--> statement-breakpoint
ALTER TABLE `transaction` ADD `entry_kind` text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `transaction_account_import_id_unique` ON `transaction` (`account_id`,`import_id`);