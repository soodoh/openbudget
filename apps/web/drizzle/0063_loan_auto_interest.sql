ALTER TABLE `loan_account_profile` ADD `auto_interest_enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `loan_account_profile` ADD `interest_starts_after` text;--> statement-breakpoint
ALTER TABLE `loan_account_profile` ADD `last_interest_posted_month` text;--> statement-breakpoint
-- A loan linked to a Bank Connection starts with auto-interest off: the lender
-- may report its own. `updated_at` becomes the day of the upgrade, which the
-- first catch-up starts each existing loan after (`loan-interest.ts`).
UPDATE `loan_account_profile` SET
	`auto_interest_enabled` = `account_id` NOT IN (SELECT `account_id` FROM `bank_account_link`),
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer);
