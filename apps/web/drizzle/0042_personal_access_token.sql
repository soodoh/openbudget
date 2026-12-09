CREATE TABLE `personal_access_token` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`token_prefix` text NOT NULL,
	`token_hash` text NOT NULL,
	`capability` text NOT NULL,
	`scope_mode` text NOT NULL,
	`expires_at` integer,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `personal_access_token_token_hash_unique` ON `personal_access_token` (`token_hash`);--> statement-breakpoint
CREATE INDEX `personal_access_token_user_id_idx` ON `personal_access_token` (`user_id`);--> statement-breakpoint
CREATE TABLE `personal_access_token_budget` (
	`token_id` text NOT NULL,
	`budget_id` text NOT NULL,
	PRIMARY KEY(`token_id`, `budget_id`),
	FOREIGN KEY (`token_id`) REFERENCES `personal_access_token`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `personal_access_token_budget_budget_id_idx` ON `personal_access_token_budget` (`budget_id`);