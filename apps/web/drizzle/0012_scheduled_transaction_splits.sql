CREATE TABLE `scheduled_transaction_split` (
	`id` text PRIMARY KEY NOT NULL,
	`scheduled_transaction_id` text NOT NULL,
	`category_id` text,
	`payee_id` text,
	`transfer_account_id` text,
	`amount` integer NOT NULL,
	`memo` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`scheduled_transaction_id`) REFERENCES `scheduled_transaction`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`payee_id`) REFERENCES `payee`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`transfer_account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `scheduled_transaction_split_scheduledTransactionId_idx` ON `scheduled_transaction_split` (`scheduled_transaction_id`);--> statement-breakpoint
CREATE TABLE `scheduled_transaction_split_tag` (
	`split_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`split_id`, `tag_id`),
	FOREIGN KEY (`split_id`) REFERENCES `scheduled_transaction_split`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tag`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scheduled_transaction_split_tag_tagId_idx` ON `scheduled_transaction_split_tag` (`tag_id`);--> statement-breakpoint
ALTER TABLE `transaction_split` ADD `payee_id` text REFERENCES `payee`(`id`) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `transaction_split` ADD `transfer_transaction_id` text REFERENCES `transaction`(`id`) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX `transaction_split_transferTransactionId_idx` ON `transaction_split` (`transfer_transaction_id`);
