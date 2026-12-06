CREATE TABLE `focused_view` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`name` text NOT NULL,
	`sort_order` integer NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `focused_view_budget_order_idx` ON `focused_view` (`budget_id`,`sort_order`);--> statement-breakpoint
CREATE TABLE `focused_view_category` (
	`focused_view_id` text NOT NULL,
	`category_id` text NOT NULL,
	PRIMARY KEY(`focused_view_id`, `category_id`),
	FOREIGN KEY (`focused_view_id`) REFERENCES `focused_view`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `category`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `focused_view_category_category_idx` ON `focused_view_category` (`category_id`);