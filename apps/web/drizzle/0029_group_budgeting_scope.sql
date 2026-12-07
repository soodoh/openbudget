ALTER TABLE `category_group` ADD `budgeting_scope` text DEFAULT 'by_category' NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `flex_bucket` text DEFAULT 'flex' NOT NULL;