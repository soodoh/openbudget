CREATE TABLE `sync_tombstone` (
	`id` text PRIMARY KEY NOT NULL,
	`budget_id` text NOT NULL,
	`entity_type` text NOT NULL,
	`entity_id` text NOT NULL,
	`deleted_revision` integer NOT NULL,
	`deleted_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`budget_id`) REFERENCES `budget`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sync_tombstone_budget_revision_idx` ON `sync_tombstone` (`budget_id`,`deleted_revision`);--> statement-breakpoint
CREATE INDEX `sync_tombstone_deleted_at_idx` ON `sync_tombstone` (`deleted_at`);--> statement-breakpoint
ALTER TABLE `budget` ADD `revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `budget` ADD `min_retained_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `category` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `category_group` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `financial_account` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `forecast_plan_entry` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `monthly_budget` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `payee` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `scheduled_transaction` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `tag` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `target` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `transaction` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Budget Revision (ADR-0008). Every write to a syncable table bumps its
-- Budget's `revision` and stamps the row's `updated_revision`; a delete writes
-- a `sync_tombstone` instead. Writes to splits, tags and Target snoozes count
-- as a change to their transaction, Scheduled Transaction or Target.
-- A row deleted by an FK cascade can no longer reach its Budget (the parent
-- row is already gone when its trigger runs), so a parent's delete trigger
-- also tombstones the descendants the cascade will delete. Update triggers skip
-- their own stamp (`updated_revision` changed). A table rebuild drops these
-- triggers: recreate them from here.
CREATE TRIGGER `financial_account_revision_insert` AFTER INSERT ON "financial_account"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "financial_account" SET updated_revision = b.revision FROM budget b
		WHERE "financial_account".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `financial_account_revision_update` AFTER UPDATE ON "financial_account"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "financial_account" SET updated_revision = b.revision FROM budget b
		WHERE "financial_account".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `financial_account_revision_delete` BEFORE DELETE ON "financial_account"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'financial_account', OLD.id, b.revision FROM budget b WHERE b.id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'transaction', x.id, b.revision FROM budget b, "transaction" x WHERE x.account_id = OLD.id AND b.id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'scheduled_transaction', x.id, b.revision FROM budget b, scheduled_transaction x WHERE x.account_id = OLD.id AND b.id = OLD.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `category_group_revision_insert` AFTER INSERT ON "category_group"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "category_group" SET updated_revision = b.revision FROM budget b
		WHERE "category_group".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `category_group_revision_update` AFTER UPDATE ON "category_group"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "category_group" SET updated_revision = b.revision FROM budget b
		WHERE "category_group".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `category_group_revision_delete` BEFORE DELETE ON "category_group"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'category_group', OLD.id, b.revision FROM budget b WHERE b.id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'category', x.id, b.revision FROM budget b, category x WHERE x.group_id = OLD.id AND b.id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'monthly_budget', x.id, b.revision FROM budget b, monthly_budget x JOIN category c ON c.id = x.category_id WHERE c.group_id = OLD.id AND b.id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'target', x.id, b.revision FROM budget b, target x JOIN category c ON c.id = x.category_id WHERE c.group_id = OLD.id AND b.id = OLD.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `category_revision_insert` AFTER INSERT ON "category"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM category_group WHERE id = NEW.group_id);
	UPDATE "category" SET updated_revision = b.revision FROM budget b
		WHERE "category".id = NEW.id AND b.id = (SELECT budget_id FROM category_group WHERE id = NEW.group_id);
END;
--> statement-breakpoint
CREATE TRIGGER `category_revision_update` AFTER UPDATE ON "category"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM category_group WHERE id = NEW.group_id);
	UPDATE "category" SET updated_revision = b.revision FROM budget b
		WHERE "category".id = NEW.id AND b.id = (SELECT budget_id FROM category_group WHERE id = NEW.group_id);
END;
--> statement-breakpoint
CREATE TRIGGER `category_revision_delete` BEFORE DELETE ON "category"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM category_group WHERE id = OLD.group_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'category', OLD.id, b.revision FROM budget b WHERE b.id = (SELECT budget_id FROM category_group WHERE id = OLD.group_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'monthly_budget', x.id, b.revision FROM budget b, monthly_budget x WHERE x.category_id = OLD.id AND b.id = (SELECT budget_id FROM category_group WHERE id = OLD.group_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'target', x.id, b.revision FROM budget b, target x WHERE x.category_id = OLD.id AND b.id = (SELECT budget_id FROM category_group WHERE id = OLD.group_id);
END;
--> statement-breakpoint
CREATE TRIGGER `monthly_budget_revision_insert` AFTER INSERT ON "monthly_budget"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
	UPDATE "monthly_budget" SET updated_revision = b.revision FROM budget b
		WHERE "monthly_budget".id = NEW.id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `monthly_budget_revision_update` AFTER UPDATE ON "monthly_budget"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
	UPDATE "monthly_budget" SET updated_revision = b.revision FROM budget b
		WHERE "monthly_budget".id = NEW.id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `monthly_budget_revision_delete` BEFORE DELETE ON "monthly_budget"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = OLD.category_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'monthly_budget', OLD.id, b.revision FROM budget b WHERE b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = OLD.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `forecast_plan_entry_revision_insert` AFTER INSERT ON "forecast_plan_entry"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "forecast_plan_entry" SET updated_revision = b.revision FROM budget b
		WHERE "forecast_plan_entry".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `forecast_plan_entry_revision_update` AFTER UPDATE ON "forecast_plan_entry"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "forecast_plan_entry" SET updated_revision = b.revision FROM budget b
		WHERE "forecast_plan_entry".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `forecast_plan_entry_revision_delete` BEFORE DELETE ON "forecast_plan_entry"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'forecast_plan_entry', OLD.id, b.revision FROM budget b WHERE b.id = OLD.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `target_revision_insert` AFTER INSERT ON "target"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
	UPDATE "target" SET updated_revision = b.revision FROM budget b
		WHERE "target".id = NEW.id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `target_revision_update` AFTER UPDATE ON "target"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
	UPDATE "target" SET updated_revision = b.revision FROM budget b
		WHERE "target".id = NEW.id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `target_revision_delete` BEFORE DELETE ON "target"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = OLD.category_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'target', OLD.id, b.revision FROM budget b WHERE b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = OLD.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `payee_revision_insert` AFTER INSERT ON "payee"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "payee" SET updated_revision = b.revision FROM budget b
		WHERE "payee".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `payee_revision_update` AFTER UPDATE ON "payee"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "payee" SET updated_revision = b.revision FROM budget b
		WHERE "payee".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `payee_revision_delete` BEFORE DELETE ON "payee"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'payee', OLD.id, b.revision FROM budget b WHERE b.id = OLD.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `tag_revision_insert` AFTER INSERT ON "tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "tag" SET updated_revision = b.revision FROM budget b
		WHERE "tag".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `tag_revision_update` AFTER UPDATE ON "tag"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "tag" SET updated_revision = b.revision FROM budget b
		WHERE "tag".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `tag_revision_delete` BEFORE DELETE ON "tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'tag', OLD.id, b.revision FROM budget b WHERE b.id = OLD.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_revision_insert` AFTER INSERT ON "transaction"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = NEW.id AND b.id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_revision_update` AFTER UPDATE ON "transaction"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = NEW.id AND b.id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_revision_delete` BEFORE DELETE ON "transaction"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM financial_account WHERE id = OLD.account_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'transaction', OLD.id, b.revision FROM budget b WHERE b.id = (SELECT budget_id FROM financial_account WHERE id = OLD.account_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_revision_insert` AFTER INSERT ON "scheduled_transaction"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = NEW.id AND b.id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_revision_update` AFTER UPDATE ON "scheduled_transaction"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = NEW.id AND b.id = (SELECT budget_id FROM financial_account WHERE id = NEW.account_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_revision_delete` BEFORE DELETE ON "scheduled_transaction"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM financial_account WHERE id = OLD.account_id);
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'scheduled_transaction', OLD.id, b.revision FROM budget b WHERE b.id = (SELECT budget_id FROM financial_account WHERE id = OLD.account_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_split_revision_insert` AFTER INSERT ON "transaction_split"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = NEW.transaction_id AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_split_revision_update` AFTER UPDATE ON "transaction_split"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = NEW.transaction_id AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_split_revision_delete` AFTER DELETE ON "transaction_split"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.transaction_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = OLD.transaction_id AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_tag_revision_insert` AFTER INSERT ON "transaction_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = NEW.transaction_id AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_tag_revision_update` AFTER UPDATE ON "transaction_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = NEW.transaction_id AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_tag_revision_delete` AFTER DELETE ON "transaction_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.transaction_id);
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = OLD.transaction_id AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_split_tag_revision_insert` AFTER INSERT ON "transaction_split_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT transaction_id FROM transaction_split WHERE id = NEW.split_id));
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = (SELECT transaction_id FROM transaction_split WHERE id = NEW.split_id) AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT transaction_id FROM transaction_split WHERE id = NEW.split_id));
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_split_tag_revision_update` AFTER UPDATE ON "transaction_split_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT transaction_id FROM transaction_split WHERE id = NEW.split_id));
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = (SELECT transaction_id FROM transaction_split WHERE id = NEW.split_id) AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT transaction_id FROM transaction_split WHERE id = NEW.split_id));
END;
--> statement-breakpoint
CREATE TRIGGER `transaction_split_tag_revision_delete` AFTER DELETE ON "transaction_split_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT transaction_id FROM transaction_split WHERE id = OLD.split_id));
	UPDATE "transaction" SET updated_revision = b.revision FROM budget b
		WHERE "transaction".id = (SELECT transaction_id FROM transaction_split WHERE id = OLD.split_id) AND b.id = (SELECT a.budget_id FROM "transaction" p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT transaction_id FROM transaction_split WHERE id = OLD.split_id));
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_split_revision_insert` AFTER INSERT ON "scheduled_transaction_split"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = NEW.scheduled_transaction_id AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_split_revision_update` AFTER UPDATE ON "scheduled_transaction_split"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = NEW.scheduled_transaction_id AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_split_revision_delete` AFTER DELETE ON "scheduled_transaction_split"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.scheduled_transaction_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = OLD.scheduled_transaction_id AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.scheduled_transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_tag_revision_insert` AFTER INSERT ON "scheduled_transaction_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = NEW.scheduled_transaction_id AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_tag_revision_update` AFTER UPDATE ON "scheduled_transaction_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = NEW.scheduled_transaction_id AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = NEW.scheduled_transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_tag_revision_delete` AFTER DELETE ON "scheduled_transaction_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.scheduled_transaction_id);
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = OLD.scheduled_transaction_id AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = OLD.scheduled_transaction_id);
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_split_tag_revision_insert` AFTER INSERT ON "scheduled_transaction_split_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = NEW.split_id));
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = NEW.split_id) AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = NEW.split_id));
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_split_tag_revision_update` AFTER UPDATE ON "scheduled_transaction_split_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = NEW.split_id));
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = NEW.split_id) AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = NEW.split_id));
END;
--> statement-breakpoint
CREATE TRIGGER `scheduled_transaction_split_tag_revision_delete` AFTER DELETE ON "scheduled_transaction_split_tag"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = OLD.split_id));
	UPDATE "scheduled_transaction" SET updated_revision = b.revision FROM budget b
		WHERE "scheduled_transaction".id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = OLD.split_id) AND b.id = (SELECT a.budget_id FROM scheduled_transaction p JOIN financial_account a ON a.id = p.account_id WHERE p.id = (SELECT scheduled_transaction_id FROM scheduled_transaction_split WHERE id = OLD.split_id));
END;
--> statement-breakpoint
CREATE TRIGGER `target_snooze_revision_insert` AFTER INSERT ON "target_snooze"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
	UPDATE "target" SET updated_revision = b.revision FROM budget b
		WHERE "target".category_id = NEW.category_id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `target_snooze_revision_update` AFTER UPDATE ON "target_snooze"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
	UPDATE "target" SET updated_revision = b.revision FROM budget b
		WHERE "target".category_id = NEW.category_id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = NEW.category_id);
END;
--> statement-breakpoint
CREATE TRIGGER `target_snooze_revision_delete` AFTER DELETE ON "target_snooze"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = OLD.category_id);
	UPDATE "target" SET updated_revision = b.revision FROM budget b
		WHERE "target".category_id = OLD.category_id AND b.id = (SELECT g.budget_id FROM category c JOIN category_group g ON g.id = c.group_id WHERE c.id = OLD.category_id);
END;
