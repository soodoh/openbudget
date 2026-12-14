CREATE TABLE `recurring_detection_dismissal` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`payee_id` text,
	`pattern_key` text NOT NULL,
	`dismissed_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`payee_id`) REFERENCES `payee`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`dismissed_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `recurring_detection_dismissal_budget_pattern_idx` ON `recurring_detection_dismissal` (`budget_id`,`pattern_key`);--> statement-breakpoint
CREATE INDEX `recurring_detection_dismissal_payee_id_idx` ON `recurring_detection_dismissal` (`payee_id`);