CREATE TABLE `scheduled_transaction_occurrence` (
	`scheduled_transaction_id` text NOT NULL,
	`occurrence_date` text NOT NULL,
	PRIMARY KEY(`scheduled_transaction_id`, `occurrence_date`),
	FOREIGN KEY (`scheduled_transaction_id`) REFERENCES `scheduled_transaction`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `scheduled_transaction_occurrence` (`scheduled_transaction_id`, `occurrence_date`)
SELECT DISTINCT `scheduled_transaction_id`, `date` FROM `transaction` WHERE `scheduled_transaction_id` IS NOT NULL;
