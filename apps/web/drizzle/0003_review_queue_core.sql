ALTER TABLE `transaction` ADD `review_status` text DEFAULT 'reviewed' NOT NULL;--> statement-breakpoint
ALTER TABLE `transaction` ADD `reviewer_id` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `transaction` ADD `review_note` text;--> statement-breakpoint
UPDATE `transaction` SET `review_status` = CASE WHEN `approved` = 0 AND `entry_kind` = 'normal' THEN 'needs_review' ELSE 'reviewed' END;--> statement-breakpoint
CREATE INDEX `transaction_reviewStatus_idx` ON `transaction` (`review_status`);--> statement-breakpoint
CREATE INDEX `transaction_reviewerId_idx` ON `transaction` (`reviewer_id`);--> statement-breakpoint
ALTER TABLE `transaction` DROP COLUMN `approved`;