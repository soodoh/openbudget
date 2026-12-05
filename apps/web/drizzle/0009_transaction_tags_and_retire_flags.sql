CREATE TABLE `scheduled_transaction_tag` (
	`scheduled_transaction_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`scheduled_transaction_id`, `tag_id`),
	FOREIGN KEY (`scheduled_transaction_id`) REFERENCES `scheduled_transaction`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tag`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `scheduled_transaction_tag_tagId_idx` ON `scheduled_transaction_tag` (`tag_id`);--> statement-breakpoint
CREATE TABLE `transaction_split_tag` (
	`split_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`split_id`, `tag_id`),
	FOREIGN KEY (`split_id`) REFERENCES `transaction_split`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tag`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `transaction_split_tag_tagId_idx` ON `transaction_split_tag` (`tag_id`);--> statement-breakpoint
CREATE TABLE `transaction_tag` (
	`transaction_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`transaction_id`, `tag_id`),
	FOREIGN KEY (`transaction_id`) REFERENCES `transaction`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tag`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `transaction_tag_tagId_idx` ON `transaction_tag` (`tag_id`);--> statement-breakpoint
INSERT INTO `tag` (`id`, `budget_id`, `name`, `color`, `is_archived`, `sort_order`)
SELECT
	lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', abs(random()) % 4 + 1, 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6))) AS `id`,
	flagged.`budget_id`,
	flagged.`tag_name`,
	flagged.`flag_color`,
	0,
	COALESCE((SELECT MAX(`sort_order`) FROM `tag` existing WHERE existing.`budget_id` = flagged.`budget_id`), -1) +
		ROW_NUMBER() OVER (PARTITION BY flagged.`budget_id` ORDER BY flagged.`color_rank`)
FROM (
	SELECT DISTINCT
		a.`budget_id`,
		lower(trim(t.`flag_color`)) AS `flag_color`,
		CASE lower(trim(t.`flag_color`))
			WHEN 'red' THEN 'Red'
			WHEN 'orange' THEN 'Orange'
			WHEN 'yellow' THEN 'Yellow'
			WHEN 'green' THEN 'Green'
			WHEN 'blue' THEN 'Blue'
			WHEN 'purple' THEN 'Purple'
		END AS `tag_name`,
		CASE lower(trim(t.`flag_color`))
			WHEN 'red' THEN 1
			WHEN 'orange' THEN 2
			WHEN 'yellow' THEN 3
			WHEN 'green' THEN 4
			WHEN 'blue' THEN 5
			WHEN 'purple' THEN 6
		END AS `color_rank`
	FROM `transaction` t
	INNER JOIN `financial_account` a ON a.`id` = t.`account_id`
	WHERE t.`flag_color` IS NOT NULL
		AND lower(trim(t.`flag_color`)) IN ('red', 'orange', 'yellow', 'green', 'blue', 'purple')
) AS flagged
WHERE NOT EXISTS (
	SELECT 1 FROM `tag` existing
	WHERE existing.`budget_id` = flagged.`budget_id`
		AND lower(trim(existing.`name`)) = flagged.`flag_color`
);--> statement-breakpoint
INSERT OR IGNORE INTO `transaction_tag` (`transaction_id`, `tag_id`)
SELECT
	t.`id`,
	(
		SELECT tg.`id`
		FROM `tag` tg
		WHERE tg.`budget_id` = a.`budget_id`
			AND lower(trim(tg.`name`)) = lower(trim(t.`flag_color`))
		ORDER BY CASE WHEN tg.`name` = CASE lower(trim(t.`flag_color`))
			WHEN 'red' THEN 'Red'
			WHEN 'orange' THEN 'Orange'
			WHEN 'yellow' THEN 'Yellow'
			WHEN 'green' THEN 'Green'
			WHEN 'blue' THEN 'Blue'
			WHEN 'purple' THEN 'Purple'
		END THEN 0 ELSE 1 END, tg.`sort_order`, tg.`id`
		LIMIT 1
	) AS `tag_id`
FROM `transaction` t
INNER JOIN `financial_account` a ON a.`id` = t.`account_id`
WHERE t.`flag_color` IS NOT NULL
	AND lower(trim(t.`flag_color`)) IN ('red', 'orange', 'yellow', 'green', 'blue', 'purple');--> statement-breakpoint
ALTER TABLE `transaction` DROP COLUMN `flag_color`;