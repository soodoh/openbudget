CREATE TABLE `budget_market_data_setting` (
	`budget_id` text PRIMARY KEY NOT NULL,
	`frankfurter_base_url` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `fx_rate_cache` (
	`id` text PRIMARY KEY NOT NULL,
	`custom_frankfurter_base_url` text DEFAULT '' NOT NULL,
	`base_currency` text NOT NULL,
	`quote_currency` text NOT NULL,
	`rate_date` text NOT NULL,
	`rate` text NOT NULL,
	`provider_date` text,
	`source` text NOT NULL,
	`fetched_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `fx_rate_cache_server_pair_date_idx` ON `fx_rate_cache` (`custom_frankfurter_base_url`,`base_currency`,`quote_currency`,`rate_date`);