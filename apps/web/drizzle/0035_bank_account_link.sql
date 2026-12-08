CREATE TABLE `bank_account_link` (
	`id` text PRIMARY KEY NOT NULL,
	`bank_connection_id` text NOT NULL,
	`account_id` text NOT NULL,
	`external_account_id` text NOT NULL,
	`sync_mode` text DEFAULT 'transactions_and_balance' NOT NULL,
	`sync_start_date` text NOT NULL,
	`last_synced_balance` integer,
	`last_synced_balance_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`bank_connection_id`) REFERENCES `bank_connection`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bank_account_link_account_id_unique` ON `bank_account_link` (`account_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `bank_account_link_external_account_unique` ON `bank_account_link` (`bank_connection_id`,`external_account_id`);--> statement-breakpoint
ALTER TABLE `transaction` ADD `bank_connection_id` text REFERENCES `bank_connection`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `transaction` ADD `external_transaction_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `transaction_account_external_id_unique` ON `transaction` (`account_id`,`external_transaction_id`);--> statement-breakpoint
CREATE INDEX `transaction_bank_connection_id_idx` ON `transaction` (`bank_connection_id`);