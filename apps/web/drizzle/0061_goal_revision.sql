ALTER TABLE `goal` ADD `updated_revision` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Budget Revision for Goals (ADR-0008), as in 0043. Fund Allocations and
-- liability links are part of the Goal the API returns, so writing one, a
-- cascade's delete or SET NULL included, counts as a change to its Goal. A
-- table rebuild drops these triggers: recreate them from here.
CREATE TRIGGER `goal_revision_insert` AFTER INSERT ON "goal"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `goal_revision_update` AFTER UPDATE ON "goal"
	WHEN NEW.updated_revision = OLD.updated_revision
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = NEW.budget_id;
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = NEW.id AND b.id = NEW.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `goal_revision_delete` BEFORE DELETE ON "goal"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = OLD.budget_id;
	INSERT INTO sync_tombstone (id, budget_id, entity_type, entity_id, deleted_revision)
		SELECT lower(hex(randomblob(16))), b.id, 'goal', OLD.id, b.revision FROM budget b WHERE b.id = OLD.budget_id;
END;
--> statement-breakpoint
CREATE TRIGGER `goal_fund_allocation_revision_insert` AFTER INSERT ON "goal_fund_allocation"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = NEW.goal_id AND b.id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
END;
--> statement-breakpoint
CREATE TRIGGER `goal_fund_allocation_revision_update` AFTER UPDATE ON "goal_fund_allocation"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = NEW.goal_id AND b.id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
END;
--> statement-breakpoint
CREATE TRIGGER `goal_fund_allocation_revision_delete` AFTER DELETE ON "goal_fund_allocation"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM goal WHERE id = OLD.goal_id);
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = OLD.goal_id AND b.id = (SELECT budget_id FROM goal WHERE id = OLD.goal_id);
END;
--> statement-breakpoint
CREATE TRIGGER `goal_liability_link_revision_insert` AFTER INSERT ON "goal_liability_link"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = NEW.goal_id AND b.id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
END;
--> statement-breakpoint
CREATE TRIGGER `goal_liability_link_revision_update` AFTER UPDATE ON "goal_liability_link"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = NEW.goal_id AND b.id = (SELECT budget_id FROM goal WHERE id = NEW.goal_id);
END;
--> statement-breakpoint
CREATE TRIGGER `goal_liability_link_revision_delete` AFTER DELETE ON "goal_liability_link"
BEGIN
	UPDATE budget SET revision = revision + 1 WHERE id = (SELECT budget_id FROM goal WHERE id = OLD.goal_id);
	UPDATE "goal" SET updated_revision = b.revision FROM budget b
		WHERE "goal".id = OLD.goal_id AND b.id = (SELECT budget_id FROM goal WHERE id = OLD.goal_id);
END;
