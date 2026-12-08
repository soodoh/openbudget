CREATE TABLE `bank_connection` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`provider` text NOT NULL,
	`display_name` text NOT NULL,
	`encrypted_credentials` text NOT NULL,
	`sync_state` text,
	`status` text DEFAULT 'active' NOT NULL,
	`last_error` text,
	`external_accounts` text DEFAULT '[]' NOT NULL,
	`provider_errors` text DEFAULT '[]' NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `bank_connection_budget_id_idx` ON `bank_connection` (`budget_id`);