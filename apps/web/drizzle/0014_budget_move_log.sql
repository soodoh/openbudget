CREATE TABLE `budget_move_log` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`month` text NOT NULL,
	`batch_id` text NOT NULL,
	`kind` text NOT NULL,
	`source_category_id` text,
	`target_category_id` text,
	`amount` integer NOT NULL,
	`actor_user_id` text NOT NULL,
	`actor_name_snapshot` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `budget_move_log_budget_created_idx` ON `budget_move_log` (`budget_id`,`created_at`);