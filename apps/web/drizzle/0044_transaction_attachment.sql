CREATE TABLE `transaction_attachment` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`transaction_id` text NOT NULL,
	`filename` text NOT NULL,
	`mime_type` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`storage_key` text NOT NULL,
	`sha256` text NOT NULL,
	`uploaded_by_user_id` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`transaction_id`) REFERENCES `transaction`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`uploaded_by_user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `transaction_attachment_budget_id_idx` ON `transaction_attachment` (`budget_id`);--> statement-breakpoint
CREATE INDEX `transaction_attachment_transaction_id_idx` ON `transaction_attachment` (`transaction_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `transaction_attachment_storage_key_unique` ON `transaction_attachment` (`storage_key`);