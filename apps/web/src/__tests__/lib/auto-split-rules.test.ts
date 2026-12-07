import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type {
	CreateTransactionRuleInput,
	RuleActionsInput,
} from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { ImportService } from "@/lib/services/import-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/**
 * The Auto-Split worked example: rule #1 splits COSTCO rows 33.33% Groceries /
 * 33.33% Household / 33.34% Gas; rule #2 would set Category Shopping; the
 * Payee Costco's Auto-Category is Groceries.
 */
describe("Auto-Split Transaction Rules", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;
	let rules: TransactionRuleService;
	let apply: TransactionRuleApplyService;
	const ids = {
		groceries: "",
		household: "",
		gas: "",
		shopping: "",
		costco: "",
		kirkland: "",
		bulk: "",
	};
	let splitRuleId: string;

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
		db.insert(schema.financialAccount)
			.values({
				id: "checking",
				budgetId: "budget",
				name: "Checking",
				type: "checking",
			})
			.run();
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Everyday" });
		for (const name of ["Groceries", "Household", "Gas", "Shopping"] as const) {
			ids[name.toLowerCase() as "groceries"] = categories.createCategory(
				"budget",
				group.id,
				{ name },
			).id;
		}
		ids.bulk = new TagService(db).create(
			"budget",
			{ name: "Bulk" },
			"owner",
		).id;
		const payees = new PayeeService(db);
		ids.costco = payees.create(
			"budget",
			{ name: "Costco", autoCategoryId: ids.groceries },
			"owner",
		).id;
		ids.kirkland = payees.create("budget", { name: "Kirkland" }, "owner").id;
		ledger = new TransactionService(db);
		rules = new TransactionRuleService(db);
		apply = new TransactionRuleApplyService(db);

		splitRuleId = addRule({
			name: "Costco thirds",
			conditions: [costcoCondition],
			actions: thirds(),
		}).id;
		addRule({
			name: "Costco is Shopping",
			conditions: [costcoCondition],
			actions: {
				classification: { type: "setCategory", categoryId: ids.shopping },
			},
		});
	});

	const costcoCondition = {
		field: "originalStatement",
		operator: "contains",
		value: "COSTCO",
	} as const;

	function thirds(): RuleActionsInput {
		return {
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: ids.groceries,
						share: { type: "percent", basisPoints: 3333 },
					},
					{
						categoryId: ids.household,
						payeeId: ids.kirkland,
						memo: "Paper towels",
						tagIds: [ids.bulk],
						share: { type: "percent", basisPoints: 3333 },
					},
					{
						categoryId: ids.gas,
						share: { type: "percent", basisPoints: 3334 },
					},
				],
			},
		};
	}

	function addRule(input: CreateTransactionRuleInput) {
		return rules.create("budget", input, "owner");
	}

	function importCsv(...rows: string[]) {
		return new ImportService(db).commit("budget", {
			accountId: "checking",
			fileType: "csv",
			contents: ["Date,Payee,Amount", ...rows].join("\n"),
		});
	}

	function splitLines(transactionId: string) {
		return ledger
			.getById("budget", transactionId)
			.splits.map(({ categoryId, payeeId, amount, memo, tags }) => ({
				categoryId,
				payeeId,
				amount,
				memo,
				tagIds: tags.map((tag) => tag.id),
			}));
	}

	const workedExampleLines = () => [
		{
			categoryId: ids.groceries,
			payeeId: null,
			amount: -333,
			memo: null,
			tagIds: [],
		},
		{
			categoryId: ids.household,
			payeeId: ids.kirkland,
			amount: -333,
			memo: "Paper towels",
			tagIds: [ids.bulk],
		},
		{
			categoryId: ids.gas,
			payeeId: null,
			amount: -334,
			memo: null,
			tagIds: [],
		},
	];

	it("splits an imported row, guards rule #2, and skips the Payee fallback", () => {
		expect(importCsv("2026-03-10,COSTCO WHSE #123,-10.00").importedCount).toBe(
			1,
		);

		const [row] = ledger.list("budget").transactions;
		expect(row).toMatchObject({
			originalStatement: "COSTCO WHSE #123",
			amount: -1000,
			categoryId: null,
		});
		expect(splitLines(row.id)).toEqual(workedExampleLines());
	});

	describe("on existing rows", () => {
		let unsplitId: string;
		let manualSplitId: string;

		beforeEach(() => {
			unsplitId = ledger.create("budget", {
				accountId: "checking",
				date: "2026-03-10",
				amount: -1000,
				payeeId: ids.costco,
				originalStatement: "COSTCO WHSE #123",
			}).id;
			manualSplitId = ledger.create("budget", {
				accountId: "checking",
				date: "2026-03-11",
				amount: -2000,
				payeeId: ids.costco,
				originalStatement: "COSTCO WHSE #456",
				splits: [
					{ categoryId: ids.shopping, amount: -1500 },
					{ categoryId: ids.gas, amount: -500 },
				],
			}).id;
		});

		it("previews each line's amount and marks the +1¢ on the 33.34% line", () => {
			const preview = rules.preview("budget", {
				ruleId: splitRuleId,
				rule: {
					name: "Costco thirds",
					conditions: [costcoCondition],
					actions: thirds(),
				},
				position: 0,
			});

			const card = preview.rows.find((row) => row.transactionId === unsplitId);
			expect(card?.after).toMatchObject({ isSplit: true, categoryId: null });
			expect(card?.after.splitLines).toEqual([
				{
					categoryId: ids.groceries,
					payeeName: null,
					memo: null,
					tagIds: [],
					amount: -333,
					residual: 0,
				},
				{
					categoryId: ids.household,
					payeeName: "Kirkland",
					memo: "Paper towels",
					tagIds: [ids.bulk],
					amount: -333,
					residual: 0,
				},
				{
					categoryId: ids.gas,
					payeeName: null,
					memo: null,
					tagIds: [],
					amount: -334,
					residual: 1,
				},
			]);
			const guarded = preview.rows.find(
				(row) => row.transactionId === manualSplitId,
			);
			expect(guarded).toMatchObject({ alreadySplit: true });
			expect(guarded?.after.splitLines).toBeUndefined();
		});

		it("applies the split, leaves an already-split row's lines alone, and Undo restores the unsplit row", () => {
			const before = ledger.getById("budget", unsplitId);
			const manualLinesBefore = splitLines(manualSplitId);

			const preview = apply.preview(
				"budget",
				{ ruleId: splitRuleId },
				"editor",
			);
			expect(preview).toMatchObject({ willUpdate: 1, alreadySplitGuarded: 1 });

			const result = apply.apply(
				"budget",
				{ ruleId: splitRuleId, previewVersion: preview.previewVersion },
				"editor",
			);
			expect(result.updatedCount).toBe(1);
			expect(ledger.getById("budget", unsplitId).categoryId).toBeNull();
			expect(splitLines(unsplitId)).toEqual(workedExampleLines());
			expect(splitLines(manualSplitId)).toEqual(manualLinesBefore);

			const runAll = apply.preview("budget", { ruleId: null }, "editor");
			expect(runAll).toMatchObject({ willUpdate: 0, alreadySplitGuarded: 2 });

			if (!result.batchId) throw new Error("Expected an Undo batch");
			apply.undo("budget", { batchId: result.batchId }, "editor");
			const restored = ledger.getById("budget", unsplitId);
			expect(restored.splits).toEqual([]);
			expect(restored).toMatchObject({
				categoryId: before.categoryId,
				payeeId: ids.costco,
				amount: -1000,
			});
			expect(splitLines(manualSplitId)).toEqual(manualLinesBefore);
		});
	});
});
