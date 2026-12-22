CREATE TABLE `market_data_provider_config` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`provider` text NOT NULL,
	`encrypted_api_key` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`last_refresh_at` integer,
	`last_error` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `market_data_provider_config_budget_provider_idx` ON `market_data_provider_config` (`budget_id`,`provider`);--> statement-breakpoint
CREATE TABLE `market_price_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`symbol` text NOT NULL,
	`asset_kind` text NOT NULL,
	`provider` text NOT NULL,
	`price_date` text NOT NULL,
	`provider_date` text,
	`close_price` text NOT NULL,
	`currency` text NOT NULL,
	`fetched_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `market_price_cache_symbol_provider_date_idx` ON `market_price_cache` (`symbol`,`asset_kind`,`provider`,`price_date`);--> statement-breakpoint
ALTER TABLE `budget_market_data_setting` ADD `prices_refreshed_at` integer;--> statement-breakpoint
ALTER TABLE `budget_market_data_setting` ADD `prices_refreshed_for` text;--> statement-breakpoint
ALTER TABLE `budget_market_data_setting` ADD `last_manual_refresh_at` integer;--> statement-breakpoint
ALTER TABLE `budget_market_data_setting` ADD `next_refresh_at` integer;--> statement-breakpoint
ALTER TABLE `budget_market_data_setting` ADD `refresh_failures` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `budget_market_data_setting` ADD `refresh_locked_until` integer;