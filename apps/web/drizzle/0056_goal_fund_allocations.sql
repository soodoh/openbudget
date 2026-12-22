CREATE TABLE `goal_fund_allocation` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`account_id` text NOT NULL,
	`allocation_mode` text NOT NULL,
	`allocated_amount` integer DEFAULT 0 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goal`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `goal_fund_allocation_goal_account_unique` ON `goal_fund_allocation` (`goal_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `goal_fund_allocation_account_id_idx` ON `goal_fund_allocation` (`account_id`);