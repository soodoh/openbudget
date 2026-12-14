CREATE TABLE `user_budget_dashboard_pref` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`budget_id` text NOT NULL,
	`default_landing_tab` text DEFAULT 'auto' NOT NULL,
	`widget_order` text DEFAULT '[]' NOT NULL,
	`hidden_widget_ids` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `user_budget_dashboard_pref_user_budget_idx` ON `user_budget_dashboard_pref` (`user_id`,`budget_id`);--> statement-breakpoint
CREATE INDEX `user_budget_dashboard_pref_budget_id_idx` ON `user_budget_dashboard_pref` (`budget_id`);