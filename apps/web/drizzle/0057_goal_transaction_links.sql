ALTER TABLE `transaction` ADD `goal_id` text REFERENCES `goal`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `transaction` ADD `goal_link_kind` text;--> statement-breakpoint
CREATE INDEX `transaction_goal_id_idx` ON `transaction` (`goal_id`);--> statement-breakpoint
ALTER TABLE `transaction_split` ADD `goal_id` text REFERENCES `goal`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `transaction_split` ADD `goal_link_kind` text;--> statement-breakpoint
CREATE INDEX `transaction_split_goal_id_idx` ON `transaction_split` (`goal_id`);