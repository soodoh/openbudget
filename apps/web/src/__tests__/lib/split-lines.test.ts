import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { SplitDraft, TransactionDto } from "@/lib/contracts/ledger";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { ExportService } from "@/lib/services/export-service";
import {
	captureRuleApplyRows,
	fingerprint,
} from "@/lib/services/rule-apply-snapshot";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { replaceSplitLines } from "@/lib/services/split-lines";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** Enough lines that a random order can't pass by luck. */
const MEMOS = ["1", "2", "3", "4", "5", "6", "7", "8"];
const LINE = -100;

const lines = (
	memos: readonly string[],
	fields: Partial<SplitDraft> = { categoryId: "food" },
): SplitDraft[] => memos.map((memo) => ({ ...fields, amount: LINE, memo }));
const memosOf = ({ splits }: Pick<TransactionDto, "splits">) =>
	splits.map(({ memo }) => memo);

describe("split lines", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;

	beforeEach(() => {
		db = createTestDb();
		ledger = new TransactionService(db);
		db.insert(schema.user)
			.values(
				["ana", "bo"].map((id) => ({
					id,
					name: id,
					email: `${id}@example.com`,
				})),
			)
			.run();
		db.insert(schema.budget)
			.values({ id: "b", name: "Household", createdBy: "ana" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "b", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "b", userId: "bo", role: "editor" },
			])
			.run();
		db.insert(schema.financialAccount)
			.values([
				{ id: "checking", budgetId: "b", name: "Checking", type: "checking" },
				{ id: "savings", budgetId: "b", name: "Savings", type: "savings" },
			])
			.run();
		db.insert(schema.categoryGroup)
			.values({ id: "g", budgetId: "b", name: "Everyday" })
			.run();
		db.insert(schema.category)
			.values({ id: "food", groupId: "g", name: "Food" })
			.run();
	});

	function createSplit(splits = lines(MEMOS)) {
		return ledger.create("b", {
			accountId: "checking",
			date: "2026-01-01",
			amount: splits.reduce((sum, line) => sum + line.amount, 0),
			splits,
		});
	}

	/**
	 * A split whose lines are in neither ID nor creation order: the lines of an
	 * eight-line split reversed, with a new line in the middle.
	 */
	const EDITED_MEMOS = ["8", "7", "6", "5", "new", "4", "3", "2", "1"];
	function createEditedSplit(fields?: Partial<SplitDraft>) {
		const { id, splits } = createSplit(lines(MEMOS, fields));
		const idByMemo = new Map(splits.map((line) => [line.memo, line.id]));
		return ledger.update("b", id, {
			amount: LINE * EDITED_MEMOS.length,
			splits: lines(EDITED_MEMOS, fields).map((line) => ({
				...line,
				id: idByMemo.get(line.memo ?? ""),
			})),
		});
	}

	describe("keep the order they were entered or posted in", () => {
		it("when a split is created", () => {
			expect(memosOf(createSplit())).toEqual(MEMOS);
		});

		it("when an edit adds a line between retained ones, which keep their IDs", () => {
			const { id, splits } = createSplit();
			const drafts = splits.map(({ id, amount, categoryId, memo }) => ({
				id,
				amount,
				categoryId,
				memo,
			}));
			const edited = ledger.update("b", id, {
				amount: LINE * 9,
				splits: [...drafts.slice(0, 4), ...lines(["new"]), ...drafts.slice(4)],
			});

			expect(memosOf(edited)).toEqual([
				"1",
				"2",
				"3",
				"4",
				"new",
				"5",
				"6",
				"7",
				"8",
			]);
			expect(
				edited.splits.filter(({ memo }) => memo !== "new").map(({ id }) => id),
			).toEqual(splits.map(({ id }) => id));
		});

		it("when a Scheduled Transaction occurrence is posted", () => {
			const schedules = new ScheduledTransactionService(db);
			const { id } = schedules.create("b", {
				accountId: "checking",
				frequency: "monthly",
				nextDate: "2026-01-31",
				amount: LINE * MEMOS.length,
				splits: MEMOS.map((memo) => ({
					amount: LINE,
					categoryId: "food",
					memo,
				})),
			});

			const { transactionId } = schedules.postOccurrence("b", id, "2026-01-31");

			expect(memosOf(ledger.getById("b", transactionId))).toEqual(MEMOS);
		});

		it("when an edited split is duplicated", () => {
			const original = createEditedSplit();
			ledger.bulkAction("b", {
				action: "duplicate",
				transactionIds: [original.id],
			});

			const copy = ledger
				.list("b", { accountId: "checking" })
				.transactions.find(({ id }) => id !== original.id);

			expect(copy && memosOf(copy)).toEqual(EDITED_MEMOS);
		});

		it("when a Budget Backup is restored", async () => {
			createEditedSplit();
			const restored = await new MigrationImportService(db).commit("ana", {
				source: "openbudget_json",
				contents: JSON.stringify(
					new ExportService(db).exportBackup("b", "ana"),
				),
				name: "Restored",
			});

			const [copy] = ledger.list(restored.id).transactions;

			expect(memosOf(copy)).toEqual(EDITED_MEMOS);
		});

		it("as the position a split transfer's other side shows", () => {
			const parent = createEditedSplit({ transferAccountId: "savings" });

			const positions = new Map(
				ledger
					.list("b", { accountId: "savings" })
					.transactions.map(({ id, splitTransferParent }) => [
						id,
						splitTransferParent?.splitPosition,
					]),
			);

			expect(
				parent.splits.map((line) =>
					positions.get(line.transferTransactionId ?? ""),
				),
			).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
		});
	});

	describe("replaceSplitLines", () => {
		const line = { categoryId: "food", amount: LINE, goalLink: null };

		it("inherits omitted Member Attribution, and keeps Shared and overrides", () => {
			const { id } = ledger.create("b", {
				accountId: "checking",
				date: "2026-01-01",
				amount: LINE * 3,
				attributedUserId: "bo",
			});

			replaceSplitLines(db, id, [
				{ ...line, tagIds: [] },
				{ ...line, attributedUserId: null, tagIds: [] },
				{ ...line, attributedUserId: "ana", tagIds: [] },
			]);

			expect(
				ledger.getById("b", id).splits.map((split) => split.attributedUserId),
			).toEqual(["bo", null, "ana"]);
		});

		it("places a repeated Tag once", () => {
			const { id } = createSplit();
			const tag = new TagService(db).create("b", { name: "Trip" });

			replaceSplitLines(db, id, [{ ...line, tagIds: [tag.id, tag.id] }]);

			expect(ledger.getById("b", id).splits[0].tags).toMatchObject([
				{ id: tag.id },
			]);
		});

		it("removes the lines left out, with their Tags", () => {
			const { id } = createSplit();
			const tag = new TagService(db).create("b", { name: "Trip" });
			const tagged = { ...line, tagIds: [tag.id] };
			replaceSplitLines(db, id, [
				{ ...tagged, id: "kept", memo: "kept" },
				{ ...tagged, id: "dropped", memo: "dropped" },
			]);

			replaceSplitLines(db, id, [{ ...tagged, id: "kept", memo: "kept" }]);

			expect(ledger.getById("b", id).splits).toMatchObject([
				{ id: "kept", memo: "kept", tags: [{ id: tag.id }] },
			]);
			expect(db.select().from(schema.transactionSplitTag).all()).toEqual([
				{ splitId: "kept", tagId: tag.id },
			]);

			replaceSplitLines(db, id, []);

			expect(ledger.getById("b", id).splits).toEqual([]);
		});

		it("answers 404 for a missing parent", () => {
			expect(() =>
				replaceSplitLines(db, "missing", [{ ...line, tagIds: [] }]),
			).toThrow(expect.objectContaining({ status: 404 }));
		});
	});

	describe("on a rule apply and Undo", () => {
		/** Tags every row, so an already split transaction changes too. */
		function applyTagRule() {
			const tag = new TagService(db).create("b", { name: "Seen" });
			const { id: ruleId } = new TransactionRuleService(db).create(
				"b",
				{
					name: "Tag everything",
					conditions: [
						{ field: "account", operator: "is", accountIds: ["checking"] },
					],
					actions: { addTagIds: [tag.id] },
				},
				"owner",
			);
			const service = new TransactionRuleApplyService(db);
			const { previewVersion } = service.preview("b", { ruleId }, "owner");
			const { batchId } = service.apply(
				"b",
				{ ruleId, previewVersion },
				"owner",
			);
			if (!batchId) throw new Error("Expected the rule to change a row");
			return { service, batchId };
		}

		it("restores an already split transaction's line order", () => {
			const { id } = createEditedSplit();
			const { service, batchId } = applyTagRule();
			expect(ledger.getById("b", id).tags).toHaveLength(1);

			service.undo("b", { batchId }, "owner");

			const restored = ledger.getById("b", id);
			expect(restored.tags).toEqual([]);
			expect(memosOf(restored)).toEqual(EDITED_MEMOS);
		});

		it("undoes a batch saved when lines were captured in ID order", () => {
			const { id } = createEditedSplit();
			const { service, batchId } = applyTagRule();
			const inIdOrder = <T extends { splits: { id: string }[] }>(row: T) => ({
				...row,
				splits: [...row.splits].sort((a, b) => (a.id < b.id ? -1 : 1)),
			});
			const batch = db.select().from(schema.transactionRuleApplyBatch).get();
			const after = captureRuleApplyRows(db, [id]).get(id);
			if (!batch || !after) throw new Error("Expected a saved batch");
			db.update(schema.transactionRuleApplyBatch)
				.set({
					snapshot: {
						...batch.snapshot,
						rows: batch.snapshot.rows.map(({ before }) => ({
							before: inIdOrder(before),
							afterVersion: fingerprint(inIdOrder(after)),
						})),
					},
				})
				.where(eq(schema.transactionRuleApplyBatch.id, batchId))
				.run();

			expect(service.undo("b", { batchId }, "owner")).toEqual({
				restoredCount: 1,
			});
			expect(ledger.getById("b", id).tags).toEqual([]);
		});
	});
});
