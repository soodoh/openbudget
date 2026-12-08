ALTER TABLE `transaction` ADD `match_state` text DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE `transaction` ADD `matched_previous_snapshot` text;