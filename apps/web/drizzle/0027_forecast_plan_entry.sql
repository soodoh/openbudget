CREATE TABLE `forecast_plan_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`target_kind` text NOT NULL,
	`target_key` text NOT NULL,
	`category_id` text,
	`category_group_id` text,
	`entry_kind` text NOT NULL,
	`month` text NOT NULL,
	`amount` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_group_id`) REFERENCES `category_group`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forecast_plan_entry_target_month_unique` ON `forecast_plan_entry` (`budget_id`,`target_key`,`entry_kind`,`month`);--> statement-breakpoint
CREATE INDEX `forecast_plan_entry_category_idx` ON `forecast_plan_entry` (`category_id`);--> statement-breakpoint
CREATE INDEX `forecast_plan_entry_category_group_idx` ON `forecast_plan_entry` (`category_group_id`);