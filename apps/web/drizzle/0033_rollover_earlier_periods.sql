ALTER TABLE `budget` ADD `flex_budget_rollover_earlier_periods` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `category` ADD `rollover_earlier_periods` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `rollover_earlier_periods` text DEFAULT '[]' NOT NULL;