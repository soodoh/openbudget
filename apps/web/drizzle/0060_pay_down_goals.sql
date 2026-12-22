CREATE TABLE `goal_liability_link` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`account_id` text NOT NULL,
	`tracking_path` text NOT NULL,
	`expense_category_id` text,
	`apr_basis_points` integer,
	`minimum_payment` integer,
	`monthly_escrow_fees` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goal`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`expense_category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `goal_liability_link_goal_account_unique` ON `goal_liability_link` (`goal_id`,`account_id`);--> statement-breakpoint
CREATE INDEX `goal_liability_link_account_id_idx` ON `goal_liability_link` (`account_id`);--> statement-breakpoint
CREATE INDEX `goal_liability_link_expense_category_id_idx` ON `goal_liability_link` (`expense_category_id`);