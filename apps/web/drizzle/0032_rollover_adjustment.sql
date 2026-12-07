CREATE TABLE `forecast_rollover_move` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`from_target_kind` text NOT NULL,
	`from_target_key` text NOT NULL,
	`from_category_id` text,
	`from_category_group_id` text,
	`to_target_kind` text NOT NULL,
	`to_target_key` text NOT NULL,
	`to_category_id` text,
	`to_category_group_id` text,
	`month` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_category_group_id`) REFERENCES `category_group`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_category_group_id`) REFERENCES `category_group`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `forecast_rollover_move_budget_idx` ON `forecast_rollover_move` (`budget_id`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_move_from_category_idx` ON `forecast_rollover_move` (`from_category_id`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_move_from_category_group_idx` ON `forecast_rollover_move` (`from_category_group_id`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_move_to_category_idx` ON `forecast_rollover_move` (`to_category_id`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_move_to_category_group_idx` ON `forecast_rollover_move` (`to_category_group_id`);--> statement-breakpoint
CREATE TABLE `forecast_rollover_reset` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_key` text NOT NULL,
	`category_id` text,
	`category_group_id` text,
	`month` text NOT NULL,
	`balance` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_group_id`) REFERENCES `category_group`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forecast_rollover_reset_target_month_unique` ON `forecast_rollover_reset` (`budget_id`,`target_key`,`month`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_reset_category_idx` ON `forecast_rollover_reset` (`category_id`);--> statement-breakpoint
CREATE INDEX `forecast_rollover_reset_category_group_idx` ON `forecast_rollover_reset` (`category_group_id`);