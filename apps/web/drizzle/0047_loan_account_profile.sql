CREATE TABLE `loan_account_profile` (
	`account_id` text PRIMARY KEY NOT NULL,
	`apr_basis_points` integer NOT NULL,
	`minimum_payment` integer NOT NULL,
	`monthly_escrow_fees` integer DEFAULT 0 NOT NULL,
	`payment_due_day` integer DEFAULT 1 NOT NULL,
	`auto_interest_enabled` integer DEFAULT true NOT NULL,
	`last_interest_posted_month` text,
	`paired_category_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`paired_category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `loan_account_profile_paired_category_id_unique` ON `loan_account_profile` (`paired_category_id`);--> statement-breakpoint
ALTER TABLE `financial_account` ADD `apr_basis_points` integer;--> statement-breakpoint
ALTER TABLE `financial_account` ADD `minimum_payment` integer;--> statement-breakpoint
ALTER TABLE `financial_account` ADD `payment_due_day` integer;