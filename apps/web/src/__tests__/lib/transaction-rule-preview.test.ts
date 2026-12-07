import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { ImportService } from "@/lib/services/import-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** The rule editor's live Before → After preview and where saved rules land. */
describe("Transaction Rule editor preview", () => {
	let db: ReturnType<typeof createTestDb>;
	let rules: TransactionRuleService;
	let ledger: TransactionService;
	let coffeeId: string;
	let blueBottleId: string;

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
		coffeeId = categories.createCategory("budget", group.id, {
			name: "Coffee",
		}).id;
		blueBottleId = new PayeeService(db).create(
			"budget",
			{ name: "Blue Bottle" },
			"owner",
		).id;
		rules = new TransactionRuleService(db);
		ledger = new TransactionService(db);
	});

	function addRow(originalStatement: string, amount = -550) {
		return ledger.create(
			"budget",
			{
				accountId: "checking",
				date: "2026-03-10",
				amount,
				payeeName: originalStatement,
				originalStatement,
			},
			"owner",
		);
	}

	const renameRule = (): CreateTransactionRuleInput => ({
		name: "Rename Blue Bottle",
		conditions: [
			{
				field: "originalStatement",
				operator: "contains",
				value: "SQ *BLUE BOTTLE",
			},
		],
		actions: { setPayeeId: blueBottleId },
	});
	const coffeeRule = (): CreateTransactionRuleInput => ({
		name: "Blue Bottle is coffee",
		conditions: [{ field: "payee", operator: "is", payeeIds: [blueBottleId] }],
		actions: {
			classification: { type: "setCategory", categoryId: coffeeId },
		},
	});

	it("runs the worked example: a draft at #2 sees rule #1's rename", () => {
		const first = addRow("SQ *BLUE BOTTLE 0423");
		addRow("STARBUCKS #1234");
		const rename = rules.create("budget", renameRule(), "owner");

		const preview = rules.preview("budget", {
			rule: coffeeRule(),
			position: 1,
		});

		expect(preview.total).toBe(1);
		expect(preview.rows).toEqual([
			expect.objectContaining({
				transactionId: first.id,
				originalStatement: "SQ *BLUE BOTTLE 0423",
				reconciled: false,
				before: expect.objectContaining({
					payeeName: "SQ *BLUE BOTTLE 0423",
					categoryId: null,
				}),
				after: expect.objectContaining({
					payeeName: "Blue Bottle",
					categoryId: coffeeId,
				}),
				firedRules: [
					{
						ruleId: rename.id,
						ruleName: "Rename Blue Bottle",
						order: 1,
						isDraft: false,
						stopped: false,
					},
					{
						ruleId: null,
						ruleName: "Blue Bottle is coffee",
						order: 2,
						isDraft: true,
						stopped: false,
					},
				],
			}),
		]);
	});

	it("matches nothing once the draft moves above the rename rule", () => {
		addRow("SQ *BLUE BOTTLE 0423");
		rules.create("budget", renameRule(), "owner");

		expect(
			rules.preview("budget", { rule: coffeeRule(), position: 0 }),
		).toEqual({ total: 0, rows: [] });
	});

	it("previews an edited rule in place of its saved version", () => {
		addRow("SQ *BLUE BOTTLE 0423");
		const rename = rules.create("budget", renameRule(), "owner");
		const coffee = rules.create("budget", coffeeRule(), "owner");

		const preview = rules.preview("budget", {
			ruleId: coffee.id,
			rule: { ...coffeeRule(), name: "Coffee (edited)", stopProcessing: true },
			position: 1,
		});

		expect(preview.rows[0].firedRules).toEqual([
			expect.objectContaining({ ruleId: rename.id, order: 1 }),
			{
				ruleId: coffee.id,
				ruleName: "Coffee (edited)",
				order: 2,
				isDraft: true,
				stopped: true,
			},
		]);
	});

	it("saves a new rule at #1 when asked, and the next import applies it", () => {
		const older = rules.create(
			"budget",
			{
				name: "Name every SQ row",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "SQ *" },
				],
				actions: { setPayeeName: "Square" },
			},
			"owner",
		);
		const created = rules.create(
			"budget",
			{ ...renameRule(), stopProcessing: true, position: 0 },
			"owner",
		);

		expect(rules.list("budget").map(({ id }) => id)).toEqual([
			created.id,
			older.id,
		]);
		new ImportService(db).commit("budget", {
			accountId: "checking",
			fileType: "csv",
			contents: "Date,Payee,Amount\n2026-03-12,SQ *BLUE BOTTLE 0611,-6.25",
		});
		expect(ledger.list("budget").transactions).toEqual([
			expect.objectContaining({ payeeName: "Blue Bottle" }),
		]);
	});

	it("inserts a rule at a given position, such as a duplicate below its source", () => {
		const a = rules.create("budget", renameRule(), "owner");
		const b = rules.create("budget", coffeeRule(), "owner");

		const copy = rules.create(
			"budget",
			{ ...renameRule(), name: "Rename Blue Bottle (Copy)", position: 1 },
			"owner",
		);

		expect(rules.list("budget").map(({ id }) => id)).toEqual([
			a.id,
			copy.id,
			b.id,
		]);
	});
});
