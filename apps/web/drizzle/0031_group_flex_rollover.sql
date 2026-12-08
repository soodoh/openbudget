ALTER TABLE `budget` ADD `flex_budget_rollover_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `flex_budget_rollover_configured` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `flex_budget_rollover_start_month` text;--> statement-breakpoint
ALTER TABLE `budget` ADD `flex_budget_rollover_start_balance` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `flex_budget_rollover_disabled_from_month` text;--> statement-breakpoint
ALTER TABLE `category_group` ADD `rollover_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `rollover_configured` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `rollover_start_month` text;--> statement-breakpoint
ALTER TABLE `category_group` ADD `rollover_start_balance` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `rollover_disabled_from_month` text;