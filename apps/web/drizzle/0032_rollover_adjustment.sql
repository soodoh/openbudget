CREATE TABLE `forecast_rollover_adjustment` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_key` text NOT NULL,
	`category_id` text,
	`category_group_id` text,
	`kind` text NOT NULL,
	`month` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_group_id`) REFERENCES `category_group`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `forecast_rollover_adjustment_budget_idx` ON `forecast_rollover_adjustment` (`budget_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `forecast_rollover_adjustment_reset_unique` ON `forecast_rollover_adjustment` (`budget_id`,`target_key`,`month`) WHERE "forecast_rollover_adjustment"."kind" = 'reset';--> statement-breakpoint
CREATE INDEX `forecast_rollover_adjustment_category_idx` ON `forecast_rollover_adjustment` (`category_id`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_adjustment_category_group_idx` ON `forecast_rollover_adjustment` (`category_group_id`);