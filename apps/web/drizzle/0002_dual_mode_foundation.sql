ALTER TABLE `budget` ADD `mode` text DEFAULT 'zero_based' NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `timezone` text DEFAULT 'UTC' NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `kind` text DEFAULT 'expense' NOT NULL;--> statement-breakpoint
UPDATE `category_group` SET `kind` = 'cc_payment' WHERE lower(`name`) = 'credit card payments' OR EXISTS (SELECT 1 FROM `category` WHERE `category`.`group_id` = `category_group`.`id` AND `category`.`linked_account_id` IS NOT NULL);