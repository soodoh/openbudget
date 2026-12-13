CREATE TABLE `budget_invite` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`role` text NOT NULL,
	`created_by_user_id` text,
	`expires_at` integer NOT NULL,
	`redeemed_by_user_id` text,
	`redeemed_at` integer,
	`revoked_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`redeemed_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `budget_invite_token_hash_idx` ON `budget_invite` (`token_hash`);--> statement-breakpoint
CREATE INDEX `budget_invite_budgetId_idx` ON `budget_invite` (`budget_id`);--> statement-breakpoint
ALTER TABLE `budget` ADD `show_attribution_on_solo` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `auto_flag_imported` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `auto_flag_scheduled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `auto_flag_uncategorized` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `auto_assign_reviewer_from_attribution` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `financial_account` ADD `attributed_user_id` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `financial_account_attributedUserId_idx` ON `financial_account` (`attributed_user_id`);--> statement-breakpoint
ALTER TABLE `transaction` ADD `attributed_user_id` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `transaction_split` ADD `attributed_user_id` text REFERENCES `user`(`id`) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `user` ADD `avatar_mode` text DEFAULT 'initials_color' NOT NULL;--> statement-breakpoint
ALTER TABLE `user` ADD `avatar_emoji` text;--> statement-breakpoint
ALTER TABLE `user` ADD `avatar_image_key` text;--> statement-breakpoint
ALTER TABLE `user` ADD `avatar_image_mime_type` text;