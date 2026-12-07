ALTER TABLE `budget` ADD `forecast_layout` text DEFAULT 'flex' NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `flex_layout_initialized` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `category` ADD `flex_bucket` text DEFAULT 'flex' NOT NULL;