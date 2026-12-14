CREATE TABLE `investment_holding` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`symbol` text,
	`name` text NOT NULL,
	`asset_class` text DEFAULT 'other' NOT NULL,
	`quantity` text NOT NULL,
	`average_cost_basis` integer DEFAULT 0 NOT NULL,
	`quote_currency` text DEFAULT 'USD' NOT NULL,
	`pricing_source` text DEFAULT 'manual' NOT NULL,
	`manual_price` integer,
	`external_holding_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `investment_holding_account_id_idx` ON `investment_holding` (`account_id`);--> statement-breakpoint
CREATE INDEX `investment_holding_symbol_idx` ON `investment_holding` (`symbol`);--> statement-breakpoint
ALTER TABLE `financial_account` ADD `valuation_mode` text DEFAULT 'holdings' NOT NULL;--> statement-breakpoint
ALTER TABLE `financial_account` ADD `cash_settlement_balance` integer DEFAULT 0 NOT NULL;