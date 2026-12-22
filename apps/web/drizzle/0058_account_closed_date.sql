ALTER TABLE `financial_account` ADD `closed_date` text;--> statement-breakpoint
-- Accounts closed before the date was recorded take their last ledger entry or
-- Account Balance Snapshot, whichever is later, else the day of their last
-- update (in UTC: SQLite can't convert to the Budget's timezone).
UPDATE `financial_account` SET `closed_date` = coalesce(
	nullif(max(
		coalesce((SELECT max(`date`) FROM `transaction` WHERE `account_id` = `financial_account`.`id`), ''),
		coalesce((SELECT max(`date`) FROM `account_balance_snapshot` WHERE `account_id` = `financial_account`.`id`), '')
	), ''),
	date(`updated_at` / 1000, 'unixepoch')
) WHERE `closed` = 1;
