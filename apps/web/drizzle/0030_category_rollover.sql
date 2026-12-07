ALTER TABLE `category` ADD `rollover_enabled` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `category` ADD `rollover_configured` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `category` ADD `rollover_start_month` text;--> statement-breakpoint
ALTER TABLE `category` ADD `rollover_start_balance` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `category` ADD `rollover_disabled_from_month` text;