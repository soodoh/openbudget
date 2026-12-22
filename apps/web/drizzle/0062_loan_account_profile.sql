CREATE TABLE `loan_account_profile` (
	`account_id` text PRIMARY KEY NOT NULL,
	`apr_basis_points` integer DEFAULT 0 NOT NULL,
	`minimum_payment` integer DEFAULT 0 NOT NULL,
	`monthly_escrow_fees` integer DEFAULT 0 NOT NULL,
	`payment_due_day` integer DEFAULT 1 NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `financial_account`(`id`) ON UPDATE no action ON DELETE cascade
);
