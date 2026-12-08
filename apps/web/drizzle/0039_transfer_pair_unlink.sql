ALTER TABLE `transaction` ADD `transfer_pair_snapshot` text;--> statement-breakpoint
ALTER TABLE `transaction` ADD `transfer_pair_unlinked` integer DEFAULT false NOT NULL;