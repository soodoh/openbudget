import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { TransactionDto } from "@/lib/contracts/ledger";
import { MigrationImportService } from "@/lib/migration/migration-import-service";
import { ExportService } from "@/lib/services/export-service";
import {
	captureRuleApplyRows,
	fingerprint,
} from "@/lib/services/rule-apply-snapshot";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { replaceSplitLines } from "@/lib/services/split-lines";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** Enough lines that a random order can't pass by luck. */
const MEMOS = ["one", "two", "three", "four", "five", "six", "seven", "eight"];

const memosOf = ({ splits }: Pick<TransactionDto, "splits">) =>
	splits.map((line) => line.memo);

describe("split lines", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;

	beforeEach(() => {
		db = createTestDb();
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
			.values({ id: "budget", name: "Household", createdBy: "ana" })
			.run();
		db.insert(schema.budgetMember)
			.values([
				{ id: "m1", budgetId: "budget", userId: "ana", role: "owner" },
				{ id: "m2", budgetId: "budget", userId: "bo", role: "editor" },
			])
			.run();
		db.insert(schema.financialAccount)
			.values(
				["checking", "savings"].map((id) => ({
					id,
					budgetId: "budget",
					name: id,
					type: "checking" as const,
				})),
			)
			.run();
		db.insert(schema.tag)
			.values(
				["trip", "work"].map((id) => ({ id, budgetId: "budget", name: id })),
			)
			.run();
		ledger = new TransactionService(db);
	});

	function createSplit() {
		return ledger.create("budget", {
			accountId: "checking",
			date: "2026-03-10",
			amount: -100 * MEMOS.length,
			splits: MEMOS.map((memo) => ({ amount: -100, memo })),
		});
	}

	/**
	 * A split whose display order differs from its lines' ID order: the lines
	 * are saved again reversed, with a new line in the middle.
	 */
	function createEditedSplit() {
		const kept = createSplit().splits.reverse();
		const drafts = [
			...kept.slice(0, 4),
			{ amount: -100, memo: "added" },
			...kept.slice(4),
		].map((line) => ({
			id: "id" in line ? line.id : undefined,
			amount: line.amount,
			memo: line.memo,
		}));
		const parentId = kept[0].transactionId;
		const saved = ledger.update("budget", parentId, {
			amount: -100 * drafts.length,
			splits: drafts,
		});
		return { saved, drafts };
	}

	const EDITED_MEMOS = [
		...["eight", "seven", "six", "five"],
		"added",
		...["four", "three", "two", "one"],
	];

	describe("order", () => {
		it("keeps the lines of a new split in the order given", () => {
			expect(memosOf(createSplit())).toEqual(MEMOS);
		});

		it("keeps an edit's order and its retained lines' IDs", () => {
			const { saved, drafts } = createEditedSplit();
			expect(memosOf(saved)).toEqual(EDITED_MEMOS);
			for (const [index, { id }] of drafts.entries()) {
				if (id) expect(saved.splits[index].id).toBe(id);
			}
		});

		it("posts a Scheduled Transaction in its template's order", () => {
			const schedules = new ScheduledTransactionService(db);
			const schedule = schedules.create("budget", {
				accountId: "checking",
				amount: -100 * MEMOS.length,
				frequency: "monthly",
				nextDate: "2026-03-10",
				splits: MEMOS.map((memo) => ({ amount: -100, memo })),
			});
			const { transactionId } = schedules.postOccurrence(
				"budget",
				schedule.id,
				"2026-03-10",
			);
			expect(memosOf(ledger.getById("budget", transactionId))).toEqual(MEMOS);
		});

		it("duplicates an edited split in its order", () => {
			const { saved } = createEditedSplit();
			ledger.bulkAction("budget", {
				action: "duplicate",
				transactionIds: [saved.id],
			});
			const copy = ledger
				.list("budget", { accountId: "checking" })
				.transactions.find((row) => row.id !== saved.id);
			expect(copy && memosOf(copy)).toEqual(EDITED_MEMOS);
		});

		it("restores a Budget Backup's split lines in their order", async () => {
			createEditedSplit();
			const { id } = await new MigrationImportService(db).commit("ana", {
				source: "openbudget_json",
				contents: JSON.stringify(
					new ExportService(db).exportBackup("budget", "ana"),
				),
				name: "Restored",
			});
			const [restored] = ledger.list(id, {}).transactions;
			expect(memosOf(restored)).toEqual(EDITED_MEMOS);
		});

		it("numbers each split transfer by its line's place in the split", () => {
			const parent = ledger.create("budget", {
				accountId: "checking",
				date: "2026-03-10",
				amount: -100 * MEMOS.length,
				splits: MEMOS.map((memo) => ({
					amount: -100,
					memo,
					transferAccountId: "savings",
				})),
			});
			const positions = parent.splits.map(({ transferTransactionId }) => {
				const leg = ledger.getById("budget", transferTransactionId ?? "");
				return [
					leg.splitTransferParent?.splitMemo,
					leg.splitTransferParent?.splitPosition,
				];
			});
			expect(positions).toEqual(MEMOS.map((memo, index) => [memo, index + 1]));
		});
	});

	describe("Undo of a rule apply", () => {
		/** Applies a rule that Tags the split, and returns the batch to undo. */
		function applyTagRule() {
			const { saved } = createEditedSplit();
			const rule = new TransactionRuleService(db).create(
				"budget",
				{
					name: "Tag trips",
					conditions: [
						{
							field: "amount",
							direction: "outflow",
							operator: ">",
							amount: 100,
						},
					],
					actions: {
						classification: { type: "unchanged" },
						addTagIds: ["trip"],
						removeTagIds: [],
					},
				},
				"owner",
			);
			const apply = new TransactionRuleApplyService(db);
			const { previewVersion } = apply.preview(
				"budget",
				{ ruleId: rule.id },
				"owner",
			);
			const { batchId } = apply.apply(
				"budget",
				{ ruleId: rule.id, previewVersion },
				"owner",
			);
			expect(
				ledger.getById("budget", saved.id).tags.map(({ id }) => id),
			).toEqual(["trip"]);
			return {
				id: saved.id,
				undo: () => apply.undo("budget", { batchId: batchId ?? "" }, "owner"),
			};
		}

		it("restores the lines in their order", () => {
			const { id, undo } = applyTagRule();
			undo();
			const restored = ledger.getById("budget", id);
			expect(restored.tags).toEqual([]);
			expect(memosOf(restored)).toEqual(EDITED_MEMOS);
		});

		it("accepts a batch fingerprinted while lines were read in ID order", () => {
			const { id, undo } = applyTagRule();
			const batch = db.select().from(schema.transactionRuleApplyBatch).get();
			const state = captureRuleApplyRows(db, [id]).get(id);
			if (!batch || !state) throw new Error("Expected a batch and its row");
			const idOrdered = [...state.splits].sort((a, b) =>
				a.id < b.id ? -1 : 1,
			);
			expect(idOrdered).not.toEqual(state.splits);
			const [row] = batch.snapshot.rows;
			db.update(schema.transactionRuleApplyBatch)
				.set({
					snapshot: {
						...batch.snapshot,
						rows: [
							{
								...row,
								afterVersion: fingerprint({ ...state, splits: idOrdered }),
							},
						],
					},
				})
				.where(eq(schema.transactionRuleApplyBatch.id, batch.id))
				.run();

			expect(undo()).toEqual({ restoredCount: 1 });
		});
	});

	describe("replaceSplitLines", () => {
		const line = { categoryId: null, amount: -100, goalLink: null, tagIds: [] };

		it("inherits omitted Member Attribution and keeps Shared and member overrides", () => {
			const { id } = ledger.create("budget", {
				accountId: "checking",
				date: "2026-03-10",
				amount: -300,
				attributedUserId: "bo",
			});
			replaceSplitLines(db, id, [
				line,
				{ ...line, attributedUserId: null },
				{ ...line, attributedUserId: "ana" },
			]);
			expect(
				ledger
					.getById("budget", id)
					.splits.map(({ attributedUserId }) => attributedUserId),
			).toEqual(["bo", null, "ana"]);
		});

		it("places a repeated Tag once", () => {
			const { id } = createSplit();
			replaceSplitLines(db, id, [
				{ ...line, tagIds: ["trip", "work", "trip"] },
			]);
			const [{ tags }] = ledger.getById("budget", id).splits;
			expect(tags.map((tag) => tag.id).sort()).toEqual(["trip", "work"]);
		});

		it("removes dropped lines and their Tags", () => {
			const { id } = createSplit();
			replaceSplitLines(db, id, [
				{ ...line, id: "kept", tagIds: ["trip"] },
				{ ...line, id: "dropped", tagIds: ["work"] },
			]);
			replaceSplitLines(db, id, [{ ...line, id: "kept", tagIds: ["trip"] }]);
			expect(ledger.getById("budget", id).splits).toMatchObject([
				{ id: "kept", tags: [{ id: "trip" }] },
			]);
			expect(db.select().from(schema.transactionSplitTag).all()).toEqual([
				{ splitId: "kept", tagId: "trip" },
			]);

			replaceSplitLines(db, id, []);
			expect(ledger.getById("budget", id).splits).toEqual([]);
			expect(db.select().from(schema.transactionSplitTag).all()).toEqual([]);
		});

		it("answers 404 when the parent transaction is missing", () => {
			expect(() => replaceSplitLines(db, "missing", [line])).toThrow(
				expect.objectContaining({ status: 404 }),
			);
		});
	});
});
