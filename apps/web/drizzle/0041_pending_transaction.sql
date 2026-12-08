CREATE TABLE `pending_transaction` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`bank_connection_id` text NOT NULL,
	`external_transaction_id` text NOT NULL,
	`date` text NOT NULL,
	`amount` integer NOT NULL,
	`original_statement` text,
	`payee_name` text,
	`first_seen_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`bank_connection_id`) REFERENCES `bank_connection`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `pending_transaction_account_external_id_unique` ON `pending_transaction` (`account_id`,`external_transaction_id`);--> statement-breakpoint
CREATE INDEX `pending_transaction_bank_connection_id_idx` ON `pending_transaction` (`bank_connection_id`);--> statement-breakpoint
ALTER TABLE `transaction` ADD `matched_from_pending_id` text;