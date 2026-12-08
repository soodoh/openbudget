ALTER TABLE `bank_connection` ADD `sync_interval_minutes` integer DEFAULT 360 NOT NULL;--> statement-breakpoint
ALTER TABLE `bank_connection` ADD `jitter_offset_minutes` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `bank_connection` ADD `next_sync_at` integer;--> statement-breakpoint
ALTER TABLE `bank_connection` ADD `locked_until` integer;--> statement-breakpoint
ALTER TABLE `bank_connection` ADD `last_synced_at` integer;--> statement-breakpoint
ALTER TABLE `bank_connection` ADD `last_manual_sync_at` integer;--> statement-breakpoint
ALTER TABLE `bank_connection` ADD `consecutive_failures` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `bank_connection` SET `jitter_offset_minutes` = abs(random()) % 30;