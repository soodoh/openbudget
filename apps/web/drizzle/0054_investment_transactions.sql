CREATE TABLE `investment_transaction` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`holding_id` text,
	`date` text NOT NULL,
	`kind` text NOT NULL,
	`quantity` text DEFAULT '0' NOT NULL,
	`unit_price` integer DEFAULT 0 NOT NULL,
	`total_amount` integer DEFAULT 0 NOT NULL,
	`fees` integer DEFAULT 0 NOT NULL,
	`currency` text NOT NULL,
	`memo` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`holding_id`) REFERENCES `investment_holding`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `investment_transaction_account_date_idx` ON `investment_transaction` (`account_id`,`date`);--> statement-breakpoint
CREATE INDEX `investment_transaction_holding_id_idx` ON `investment_transaction` (`holding_id`);