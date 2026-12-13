CREATE TABLE `attachment_storage_deletion` (
	`storage_key` text PRIMARY KEY NOT NULL,
	`queued_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
-- Queues the storage key of every deleted Attachment row, including rows an FK
-- cascade removes (transaction, account or Budget delete), so the file is
-- deleted after the delete commits (`drainAttachmentDeletionQueue`). A table
-- rebuild drops this trigger: recreate it from here.
CREATE TRIGGER `transaction_attachment_queue_storage_deletion` AFTER DELETE ON `transaction_attachment`
BEGIN
	INSERT OR IGNORE INTO attachment_storage_deletion (storage_key) VALUES (OLD.storage_key);
END;
