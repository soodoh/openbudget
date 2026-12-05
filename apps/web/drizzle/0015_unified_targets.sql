-- Rebuild to backfill required cadence and behavior together on populated budgets.
CREATE TABLE `__new_target` (
	`id` text PRIMARY KEY NOT NULL,
	`category_id` text NOT NULL,
	`cadence` text NOT NULL,
	`rollover_behavior` text NOT NULL,
	`amount` integer NOT NULL,
	`day_of_week` integer,
	`day_of_month` integer,
	`interval_count` integer,
	`interval_unit` text,
	`target_date` text,
	`next_reset_date` text,
	`legacy_type` text,
	`monthly_contribution` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_target` (
	`id`, `category_id`, `cadence`, `rollover_behavior`, `amount`, `target_date`,
	`legacy_type`, `monthly_contribution`, `created_at`, `updated_at`
)
SELECT `id`, `category_id`,
	CASE WHEN `type` IN ('balance_by_date', 'debt_payoff') THEN 'custom' ELSE 'monthly' END,
	CASE `type`
		WHEN 'monthly_funding' THEN 'set_aside'
		WHEN 'refill_up_to' THEN 'refill_up_to'
		WHEN 'balance' THEN 'have_balance'
		WHEN 'balance_by_date' THEN 'have_balance'
		WHEN 'debt_payoff' THEN 'set_aside'
	END,
	`amount`, `target_date`,
	CASE WHEN `type` IN ('balance_by_date', 'debt_payoff') THEN `type` END,
	`monthly_contribution`, `created_at`, `updated_at`
FROM `target`;
--> statement-breakpoint
DROP TABLE `target`;
--> statement-breakpoint
ALTER TABLE `__new_target` RENAME TO `target`;
--> statement-breakpoint
CREATE UNIQUE INDEX `target_categoryId_unique` ON `target` (`category_id`);
