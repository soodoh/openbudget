import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { AccountService } from "@/lib/services/account-service";
import { CategoryService } from "@/lib/services/category-service";
import { PayeeMergeService } from "@/lib/services/payee-merge";
import { PayeeService, ServiceError } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/**
 * Retroactive apply of Transaction Rules to existing rows, built around the
 * worked example "IF Payee is Chipotle THEN set Category Dining" over
 * (a) an open row, (b) a reconciled row, (c) an already-split row, and
 * (d) an opening row whose Payee is Chipotle.
 */
describe("Transaction Rule retroactive apply", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;
	let rules: TransactionRuleService;
	let apply: TransactionRuleApplyService;
	let diningId: string;
	let groceriesId: string;
	let chipotleId: string;
	let ruleId: string;
	const rows = { a: "", b: "", c: "", d: "" };

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: "member",
				budgetId: "budget",
				userId: "owner",
				role: "owner",
			})
			.run();
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Everyday" });
		diningId = categories.createCategory("budget", group.id, {
			name: "Dining",
		}).id;
		groceriesId = categories.createCategory("budget", group.id, {
			name: "Groceries",
		}).id;
		chipotleId = new PayeeService(db).create(
			"budget",
			{ name: "Chipotle" },
			"owner",
		).id;
		ledger = new TransactionService(db);
		rules = new TransactionRuleService(db);
		apply = new TransactionRuleApplyService(db);

		const accounts = new AccountService(db);
		const checking = accounts.create("budget", {
			name: "Checking",
			type: "checking",
			openingBalance: 100_000,
			openingDate: "2026-03-01",
		});
		const savings = accounts.create("budget", {
			name: "Savings",
			type: "savings",
		});

		const opening = ledger
			.list("budget", { accountId: checking.id })
			.transactions.find((row) => row.entryKind === "opening");
		if (!opening) throw new Error("Expected an opening row");
		rows.d = ledger.update("budget", opening.id, { payeeId: chipotleId }).id;

		rows.a = ledger.create("budget", {
			accountId: checking.id,
			date: "2026-03-10",
			amount: -1_250,
			payeeId: chipotleId,
		}).id;
		rows.b = ledger.create("budget", {
			accountId: savings.id,
			date: "2026-03-05",
			amount: -900,
			payeeId: chipotleId,
			cleared: true,
		}).id;
		accounts.reconcile("budget", {
			accountId: savings.id,
			date: "2026-03-31",
			statementBalance: -900,
		});
		rows.c = ledger.create("budget", {
			accountId: checking.id,
			date: "2026-03-12",
			amount: -3_000,
			payeeId: chipotleId,
			splits: [
				{ categoryId: groceriesId, amount: -2_000 },
				{ categoryId: null, amount: -1_000 },
			],
		}).id;

		ruleId = rules.create(
			"budget",
			{
				name: "Chipotle is Dining",
				conditions: [
					{ field: "payee", operator: "is", payeeIds: [chipotleId] },
				],
				actions: {
					classification: { type: "setCategory", categoryId: diningId },
					addTagIds: [],
					removeTagIds: [],
				},
			},
			"owner",
		).id;
	});

	const category = (id: string) => ledger.getById("budget", id).categoryId;

	it("counts rows it will update, reconciled matches, and split guards", () => {
		expect(apply.preview("budget", { ruleId }, "editor")).toMatchObject({
			willUpdate: 1,
			reconciledMatched: 1,
			alreadySplitGuarded: 1,
		});
	});

	it("leaves reconciled rows alone unless the member opts in", () => {
		const { previewVersion } = apply.preview("budget", { ruleId }, "editor");

		expect(
			apply.apply("budget", { ruleId, previewVersion }, "editor"),
		).toMatchObject({ updatedCount: 1 });

		expect(category(rows.a)).toBe(diningId);
		expect(category(rows.b)).toBeNull();
		expect(category(rows.c)).toBeNull();
		expect(ledger.getById("budget", rows.c).splits).toHaveLength(2);
		expect(category(rows.d)).toBeNull();
	});

	it("updates opted-in reconciled rows and Undo restores the whole batch", () => {
		const { previewVersion } = apply.preview("budget", { ruleId }, "editor");
		const result = apply.apply(
			"budget",
			{ ruleId, includeReconciled: true, previewVersion },
			"editor",
		);
		expect(result.updatedCount).toBe(2);
		expect(category(rows.a)).toBe(diningId);
		expect(category(rows.b)).toBe(diningId);
		expect(ledger.getById("budget", rows.b).reconciled).toBe(true);

		expect(
			apply.undo("budget", { batchId: result.batchId ?? "" }, "editor"),
		).toEqual({ restoredCount: 2 });

		expect(category(rows.a)).toBeNull();
		expect(category(rows.b)).toBeNull();
		expect(
			ledger.getById("budget", rows.c).splits.map((s) => s.categoryId),
		).toEqual(expect.arrayContaining([groceriesId, null]));
		expect(category(rows.d)).toBeNull();
		expect(apply.preview("budget", { ruleId }, "editor")).toMatchObject({
			willUpdate: 1,
			reconciledMatched: 1,
		});
	});

	it("rejects the whole batch when a previewed row changed before apply", () => {
		const { previewVersion } = apply.preview("budget", { ruleId }, "editor");
		ledger.update("budget", rows.a, { memo: "Lunch with Sam" });

		expect(() =>
			apply.apply(
				"budget",
				{ ruleId, includeReconciled: true, previewVersion },
				"editor",
			),
		).toThrow(/changed since the preview/);

		expect(category(rows.a)).toBeNull();
		expect(category(rows.b)).toBeNull();
		expect(ledger.getById("budget", rows.a).memo).toBe("Lunch with Sam");
	});

	it("refuses Undo as a whole when a batch row changed after apply", () => {
		const { previewVersion } = apply.preview("budget", { ruleId }, "editor");
		const { batchId } = apply.apply(
			"budget",
			{ ruleId, includeReconciled: true, previewVersion },
			"editor",
		);
		ledger.update("budget", rows.a, { memo: "Lunch with Sam" });

		expect(() =>
			apply.undo("budget", { batchId: batchId ?? "" }, "editor"),
		).toThrow(/changed after the apply/);

		expect(category(rows.a)).toBe(diningId);
		expect(ledger.getById("budget", rows.a).memo).toBe("Lunch with Sam");
		expect(category(rows.b)).toBe(diningId);
	});
	it("Run All applies the whole cascade and the Payee fallback; applying one rule skips the fallback", () => {
		const lunchTagId = new TagService(db).create(
			"budget",
			{ name: "Lunch" },
			"owner",
		).id;
		rules.create(
			"budget",
			{
				name: "Dining is Lunch",
				conditions: [
					{ field: "category", operator: "is", categoryIds: [diningId] },
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [lunchTagId],
					removeTagIds: [],
				},
			},
			"owner",
		);
		const payees = new PayeeService(db);
		const blueBottleId = payees.create(
			"budget",
			{ name: "Blue Bottle" },
			"owner",
		).id;
		payees.update(
			"budget",
			blueBottleId,
			{ autoCategoryId: groceriesId, autoCategoryMode: "always" },
			"owner",
		);
		const coffee = ledger.create("budget", {
			accountId: ledger.getById("budget", rows.a).accountId,
			date: "2026-03-14",
			amount: -600,
			payeeId: blueBottleId,
		}).id;

		expect(apply.preview("budget", { ruleId }, "editor")).toMatchObject({
			willUpdate: 1,
			reconciledMatched: 1,
		});
		const preview = apply.preview("budget", { ruleId: null }, "editor");
		expect(preview).toMatchObject({ willUpdate: 2, reconciledMatched: 1 });
		const result = apply.apply(
			"budget",
			{ ruleId: null, previewVersion: preview.previewVersion },
			"editor",
		);

		expect(result.updatedCount).toBe(preview.willUpdate);
		const tagNames = (id: string) =>
			ledger.getById("budget", id).tags.map((tag) => tag.name);
		expect(category(rows.a)).toBe(diningId);
		expect(tagNames(rows.a)).toEqual(["Lunch"]);
		expect(category(coffee)).toBe(groceriesId);

		apply.undo("budget", { batchId: result.batchId ?? "" }, "editor");
		expect(category(rows.a)).toBeNull();
		expect(tagNames(rows.a)).toEqual([]);
		expect(category(coffee)).toBeNull();
	});

	describe("Undo after something the apply replaced was deleted", () => {
		/** Applies "memo contains x" to one new row holding `original`. */
		function applyToRow(
			original: { categoryId?: string; payeeId?: string; tagIds?: string[] },
			actions: Partial<
				Parameters<TransactionRuleService["create"]>[1]["actions"]
			>,
		) {
			const id = ledger.create("budget", {
				accountId: ledger.getById("budget", rows.a).accountId,
				date: "2026-03-20",
				amount: -500,
				memo: "x",
				...original,
			}).id;
			const memoRuleId = rules.create(
				"budget",
				{
					name: "Memo x",
					conditions: [{ field: "memo", operator: "contains", value: "x" }],
					actions: {
						classification: { type: "unchanged" },
						addTagIds: [],
						removeTagIds: [],
						...actions,
					},
				},
				"owner",
			).id;
			const { previewVersion } = apply.preview(
				"budget",
				{ ruleId: memoRuleId },
				"editor",
			);
			const { batchId } = apply.apply(
				"budget",
				{ ruleId: memoRuleId, previewVersion },
				"editor",
			);
			return {
				id,
				undo: () => apply.undo("budget", { batchId: batchId ?? "" }, "editor"),
			};
		}

		const newPayee = (name: string) =>
			new PayeeService(db).create("budget", { name }, "owner").id;
		const newTag = (name: string) =>
			new TagService(db).create("budget", { name }, "owner").id;

		it.each([
			["without a replacement", false],
			["with reassignment", true],
		])(
			"restores the row uncategorized when its Category was deleted %s",
			(_, reassign) => {
				const payeeId = newPayee("Corner Shop");
				const { id, undo } = applyToRow(
					{ categoryId: groceriesId, payeeId },
					{ classification: { type: "setCategory", categoryId: diningId } },
				);
				new CategoryService(db).deleteCategory(
					"budget",
					groceriesId,
					reassign ? diningId : undefined,
				);

				expect(undo()).toEqual({ restoredCount: 1 });
				expect(ledger.getById("budget", id)).toMatchObject({
					categoryId: null,
					payeeId,
					memo: "x",
				});
			},
		);

		it.each([
			[
				"deleted",
				(oldId: string) =>
					new PayeeService(db).delete("budget", oldId, "editor"),
			],
			[
				"merged away",
				(oldId: string, survivorId: string) =>
					new PayeeMergeService(db).merge(
						"budget",
						{ survivorId, sourceIds: [oldId] },
						"editor",
					),
			],
		])(
			"restores the row without a Payee when its Payee was %s",
			(_, remove) => {
				const oldId = newPayee("Old Shop");
				const replacementId = newPayee("New Shop");
				const { id, undo } = applyToRow(
					{ categoryId: groceriesId, payeeId: oldId },
					{ setPayeeId: replacementId },
				);
				remove(oldId, replacementId);

				expect(undo()).toEqual({ restoredCount: 1 });
				expect(ledger.getById("budget", id)).toMatchObject({
					categoryId: groceriesId,
					payeeId: null,
				});
			},
		);

		it("restores the row's other Tags when a Tag the rule removed was deleted", () => {
			const keptId = newTag("Kept");
			const removedId = newTag("Removed");
			const { id, undo } = applyToRow(
				{ tagIds: [keptId, removedId] },
				{ removeTagIds: [keptId, removedId] },
			);
			new TagService(db).delete("budget", removedId);

			expect(undo()).toEqual({ restoredCount: 1 });
			expect(ledger.getById("budget", id).tags.map((tag) => tag.name)).toEqual([
				"Kept",
			]);
		});
	});

	it("keeps Undo only for the latest batch", () => {
		const first = apply.apply(
			"budget",
			{
				ruleId,
				previewVersion: apply.preview("budget", { ruleId }, "editor")
					.previewVersion,
			},
			"editor",
		);
		apply.apply(
			"budget",
			{
				ruleId,
				includeReconciled: true,
				previewVersion: apply.preview("budget", { ruleId }, "editor")
					.previewVersion,
			},
			"editor",
		);

		expect(() =>
			apply.undo("budget", { batchId: first.batchId ?? "" }, "editor"),
		).toThrow(/can no longer be undone/);
		expect(category(rows.a)).toBe(diningId);
		expect(category(rows.b)).toBe(diningId);
	});

	it("lets only Owners and Editors apply and undo", () => {
		expect(() => apply.preview("budget", { ruleId }, "viewer")).toThrow(
			ServiceError,
		);
		const { previewVersion } = apply.preview("budget", { ruleId }, "owner");
		expect(() =>
			apply.apply("budget", { ruleId, previewVersion }, "viewer"),
		).toThrow(ServiceError);
		expect(category(rows.a)).toBeNull();
	});

	it("rejects single-rule preview and apply with 422 on disabled+warned or unresolved rules", () => {
		const brokenWarnedId = "broken-warned";
		db.insert(schema.transactionRule)
			.values({
				id: brokenWarnedId,
				budgetId: "budget",
				name: "Disabled warned rule",
				priority: 1,
				enabled: false,
				stopProcessing: false,
				hasWarning: true,
				warningMessage: 'Category "Old" was deleted.',
				conditions: [
					{
						field: "category",
						enabled: true,
						operator: "is_not",
						categoryIds: [],
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "",
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: groceriesId,
								payeeId: null,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		const disabledWarnedNoBlankId = "disabled-warned-no-blank";
		db.insert(schema.transactionRule)
			.values({
				id: disabledWarnedNoBlankId,
				budgetId: "budget",
				name: "Disabled warned without blanks",
				priority: 2,
				enabled: false,
				stopProcessing: false,
				hasWarning: true,
				warningMessage: 'Category "Old" was deleted.',
				conditions: [
					{
						field: "payee",
						enabled: true,
						operator: "is",
						payeeIds: [chipotleId],
					},
				],
				actions: {
					classification: { type: "unchanged" },
					addTagIds: [],
					removeTagIds: [],
				},
			})
			.run();

		for (const targetRuleId of [brokenWarnedId, disabledWarnedNoBlankId]) {
			expect(() =>
				apply.preview("budget", { ruleId: targetRuleId }, "editor"),
			).toThrow(expect.objectContaining({ status: 422 }));
			expect(() =>
				apply.apply(
					"budget",
					{ ruleId: targetRuleId, previewVersion: "any" },
					"editor",
				),
			).toThrow(expect.objectContaining({ status: 422 }));
		}

		// Run All still works and skips the disabled+warned rules.
		expect(apply.preview("budget", { ruleId: null }, "editor")).toMatchObject({
			willUpdate: 1,
		});
		expect(category(rows.a)).toBeNull();
	});
});
