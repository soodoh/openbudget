-- Only the primary row of a Scheduled Transaction's posting names it from now
-- on. Postings used to name it on their transfer counterparts too: clear those.
-- `dropCounterpartScheduleLinks` (openbudget-json.ts) does the same for backups.
UPDATE `transaction` SET `scheduled_transaction_id` = NULL
WHERE `scheduled_transaction_id` IS NOT NULL
	AND `id` IN (SELECT `transfer_transaction_id` FROM `transaction_split` WHERE `transfer_transaction_id` IS NOT NULL);--> statement-breakpoint
-- A plain transfer whose two sides name the same schedule: a posting inserted
-- its primary row first, so the later row is the counterpart. Rows older than
-- their Budget were restored from a backup, in no useful order: there the
-- primary has the sign of the schedule's amount (swapping the schedule's
-- accounts keeps it), or for a zero amount is in the schedule's account.
UPDATE `transaction` SET `scheduled_transaction_id` = NULL
WHERE `id` IN (
	SELECT leg.`id`
	FROM `transaction` leg
	INNER JOIN `transaction` other ON other.`id` = leg.`transfer_transaction_id`
		AND other.`transfer_transaction_id` = leg.`id`
		AND other.`scheduled_transaction_id` = leg.`scheduled_transaction_id`
	INNER JOIN `scheduled_transaction` s ON s.`id` = leg.`scheduled_transaction_id`
	INNER JOIN `financial_account` a ON a.`id` = leg.`account_id`
	INNER JOIN `budget` b ON b.`id` = a.`budget_id`
	WHERE CASE
		WHEN min(leg.`created_at`, other.`created_at`) >= b.`created_at` THEN leg.rowid > other.rowid
		WHEN leg.`amount` <> 0 AND s.`amount` <> 0 THEN (leg.`amount` > 0) <> (s.`amount` > 0)
		WHEN leg.`account_id` = s.`account_id` THEN 0
		WHEN other.`account_id` = s.`account_id` THEN 1
		ELSE leg.`id` > other.`id`
	END
);--> statement-breakpoint
-- A counterpart left alone when its transfer was removed from its side, which
-- deleted the primary row. It never resolved the occurrence, so it still won't.
UPDATE `transaction` SET `scheduled_transaction_id` = NULL
WHERE `id` IN (
	SELECT t.`id`
	FROM `transaction` t
	INNER JOIN `scheduled_transaction` s ON s.`id` = t.`scheduled_transaction_id`
	WHERE t.`transfer_transaction_id` IS NULL
		AND s.`transfer_account_id` IS NOT NULL
		AND t.`account_id` <> s.`account_id`
		AND ((t.`amount` > 0 AND s.`amount` < 0) OR (t.`amount` < 0 AND s.`amount` > 0))
);
