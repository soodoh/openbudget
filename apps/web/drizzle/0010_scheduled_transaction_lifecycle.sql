ALTER TABLE `scheduled_transaction` ADD `anchor_day` integer;--> statement-breakpoint
UPDATE `scheduled_transaction` SET `anchor_day` = CAST(substr(`next_date`, 9, 2) AS integer) WHERE `anchor_day` IS NULL;--> statement-breakpoint
ALTER TABLE `scheduled_transaction` ADD `auto_post` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `scheduled_transaction` ADD `status` text DEFAULT 'active' NOT NULL;--> statement-breakpoint
CREATE INDEX `scheduled_transaction_status_idx` ON `scheduled_transaction` (`status`);--> statement-breakpoint
ALTER TABLE `transaction` ADD `scheduled_transaction_id` text REFERENCES `scheduled_transaction`(`id`) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `transaction_scheduledTransactionId_idx` ON `transaction` (`scheduled_transaction_id`);