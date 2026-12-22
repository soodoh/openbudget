CREATE TABLE `saved_report` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`name` text NOT NULL,
	`report_type` text NOT NULL,
	`grouping_mode` text,
	`date_range_kind` text NOT NULL,
	`date_preset` text,
	`start_date` text,
	`end_date` text,
	`filters` text NOT NULL,
	`sort_order` integer NOT NULL,
	`created_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `saved_report_budget_order_idx` ON `saved_report` (`budget_id`,`sort_order`);