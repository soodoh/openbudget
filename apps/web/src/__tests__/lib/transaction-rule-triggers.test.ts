import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { ImportService } from "@/lib/services/import-service";
import { PayeeService } from "@/lib/services/payee-service";
import { ScheduledTransactionService } from "@/lib/services/scheduled-transaction-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/** Transaction Rules run on newly imported rows, and only there. */
describe("Transaction Rule triggers", () => {
	let db: ReturnType<typeof createTestDb>;
	let rules: TransactionRuleService;
	let ledger: TransactionService;
	let shoppingId: string;
	let groceriesId: string;
	let onlineTagId: string;
	let householdTagId: string;
	let amazonId: string;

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
		shoppingId = categories.createCategory("budget", group.id, {
			name: "Shopping",
		}).id;
		groceriesId = categories.createCategory("budget", group.id, {
			name: "Groceries",
		}).id;
		const tags = new TagService(db);
		onlineTagId = tags.create("budget", { name: "Online" }, "owner").id;
		householdTagId = tags.create("budget", { name: "Household" }, "owner").id;
		amazonId = new PayeeService(db).create(
			"budget",
			{ name: "Amazon", autoCategoryId: shoppingId },
			"owner",
		).id;
		rules = new TransactionRuleService(db);
		ledger = new TransactionService(db);
	});

	function addRule(input: CreateTransactionRuleInput) {
		return rules.create("budget", input, "owner");
	}

	function addWorkedExampleRules() {
		addRule({
			name: "Amazon Marketplace",
			conditions: [
				{
					field: "originalStatement",
					operator: "contains",
					value: "amzn mktp",
				},
			],
			actions: { setPayeeId: amazonId, addTagIds: [onlineTagId] },
		});
		addRule({
			name: "Amazon household",
			stopProcessing: true,
			conditions: [{ field: "payee", operator: "is", payeeIds: [amazonId] }],
			actions: { addTagIds: [householdTagId] },
		});
		addRule({
			name: "Amazon groceries",
			conditions: [{ field: "payee", operator: "is", payeeIds: [amazonId] }],
			actions: {
				classification: { type: "setCategory", categoryId: groceriesId },
			},
		});
	}

	function importCsv(...rows: string[]) {
		return new ImportService(db).commit("budget", {
			accountId: "checking",
			fileType: "csv",
			contents: ["Date,Payee,Amount", ...rows].join("\n"),
		});
	}

	function registerRows() {
		return ledger.list("budget").transactions;
	}

	function payeeNames() {
		return new PayeeService(db)
			.list("budget")
			.map((p) => p.name)
			.sort();
	}

	describe("on CSV/OFX import", () => {
		it("runs the worked example: Amazon, Online + Household, and Shopping from the Payee fallback", () => {
			addWorkedExampleRules();

			const result = importCsv("2026-03-10,AMZN MKTP US*123,-25.00");

			expect(result.importedCount).toBe(1);
			expect(registerRows()).toEqual([
				expect.objectContaining({
					originalStatement: "AMZN MKTP US*123",
					payeeId: amazonId,
					payeeName: "Amazon",
					categoryId: shoppingId,
					reviewStatus: "needs_review",
				}),
			]);
			expect(
				registerRows()[0]
					.tags.map((t) => t.name)
					.sort(),
			).toEqual(["Household", "Online"]);
			// The rule renamed the row, so the raw statement never became a Payee.
			expect(payeeNames()).toEqual(["Amazon"]);
		});

		it("keeps the Payee fallback off a row whose Category a rule set", () => {
			addRule({
				name: "Amazon groceries",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "amzn" },
				],
				actions: {
					setPayeeId: amazonId,
					classification: { type: "setCategory", categoryId: groceriesId },
				},
			});

			importCsv("2026-03-10,AMZN MKTP US*123,-25.00");

			expect(registerRows()).toEqual([
				expect.objectContaining({ payeeId: amazonId, categoryId: groceriesId }),
			]);
		});

		it("saves the Memo, Hide, Review, and a Payee set by a new name", () => {
			addRule({
				name: "Corner shop",
				conditions: [
					{
						field: "originalStatement",
						operator: "starts_with",
						value: "sq *",
					},
				],
				actions: {
					setPayeeName: "Corner Shop",
					setMemo: { mode: "set_if_empty", text: "Snacks" },
					setHidden: true,
					setReviewStatus: { status: "needs_review", reviewerId: "owner" },
				},
			});

			importCsv(
				"2026-03-10,SQ *CORNER SHOP 0423,-4.00",
				"2026-03-11,SQ *CORNER SHOP 0424,-5.00",
			);

			const rows = registerRows();
			expect(rows).toHaveLength(2);
			expect(new Set(rows.map((row) => row.payeeId)).size).toBe(1);
			for (const row of rows) {
				expect(row).toMatchObject({
					payeeName: "Corner Shop",
					memo: "Snacks",
					isHidden: true,
					reviewStatus: "needs_review",
					reviewerId: "owner",
				});
			}
			expect(payeeNames()).toEqual(["Amazon", "Corner Shop"]);
		});

		it("still creates the statement Payee and applies its fallback when no rule renames the row", () => {
			addWorkedExampleRules();

			importCsv("2026-03-10,amazon,-25.00", "2026-03-11,Bakery,-3.00");

			expect(registerRows()).toEqual(
				expect.arrayContaining([
					expect.objectContaining({
						payeeId: amazonId,
						categoryId: shoppingId,
					}),
					expect.objectContaining({ payeeName: "Bakery", categoryId: null }),
				]),
			);
			expect(payeeNames()).toEqual(["Amazon", "Bakery"]);
		});

		it("creates no duplicates and does not run rules again when the same file is re-imported", () => {
			const file = [
				"2026-03-10,AMZN MKTP US*123,-25.00",
				"2026-03-11,AMZN MKTP US*456,-30.00",
			];
			importCsv(...file);
			addWorkedExampleRules();

			const again = importCsv(...file);

			expect(again).toEqual({
				importedCount: 0,
				duplicateCount: 2,
				invalidCount: 0,
			});
			const rows = registerRows();
			expect(rows).toHaveLength(2);
			for (const row of rows) {
				expect(row).toMatchObject({
					payeeName: row.originalStatement,
					categoryId: null,
					tags: [],
				});
			}
		});
	});

	describe("after Settings > Rules changes", () => {
		function addCategoryRules() {
			const shopping = addRule({
				name: "Amazon is shopping",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "amzn" },
				],
				actions: {
					classification: { type: "setCategory", categoryId: shoppingId },
				},
			});
			const online = addRule({
				name: "Amazon is online",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "amzn" },
				],
				actions: { addTagIds: [onlineTagId] },
			});
			const groceries = addRule({
				name: "Amazon is groceries",
				conditions: [
					{ field: "originalStatement", operator: "contains", value: "amzn" },
				],
				actions: {
					classification: { type: "setCategory", categoryId: groceriesId },
				},
			});
			return { shopping, online, groceries };
		}

		it("cascades in the saved order after rule #3 is dragged above rule #1", () => {
			const { shopping, online, groceries } = addCategoryRules();
			rules.reorder(
				"budget",
				{ orderedIds: [groceries.id, shopping.id, online.id] },
				"owner",
			);

			importCsv("2026-03-10,AMZN MKTP US*123,-25.00");

			// The later rule wins on Category, so Shopping now beats Groceries.
			expect(registerRows()[0].categoryId).toBe(shoppingId);
		});

		it("respects a stop gate and a disabled rule saved from the table", () => {
			const { shopping, groceries } = addCategoryRules();
			rules.update("budget", shopping.id, { stopProcessing: true }, "owner");
			importCsv("2026-03-10,AMZN MKTP US*123,-25.00");
			expect(registerRows()[0]).toMatchObject({
				categoryId: shoppingId,
				tags: [],
			});

			rules.update("budget", shopping.id, { enabled: false }, "owner");
			rules.update("budget", groceries.id, { enabled: false }, "owner");
			importCsv("2026-03-11,AMZN MKTP US*456,-30.00");
			const second = registerRows().find((row) => row.date === "2026-03-11");
			expect(second?.categoryId).toBeNull();
			expect(second?.tags.map((t) => t.id)).toEqual([onlineTagId]);
		});
	});

	describe("never on other saves", () => {
		beforeEach(() => {
			addRule({
				name: "Everything from Amazon",
				conditions: [
					{ field: "amount", direction: "any", operator: ">", amount: 0 },
				],
				actions: {
					setPayeeName: "Renamed by a rule",
					classification: { type: "setCategory", categoryId: groceriesId },
					addTagIds: [onlineTagId],
					setMemo: { mode: "replace", text: "rule memo" },
					setHidden: true,
				},
			});
		});

		it("leaves manual register saves alone", () => {
			const created = ledger.create(
				"budget",
				{
					accountId: "checking",
					date: "2026-03-10",
					amount: -2500,
					payeeId: amazonId,
					originalStatement: "AMZN MKTP US*123",
					memo: "typed",
				},
				"owner",
			);
			ledger.update("budget", created.id, { memo: "edited" }, "owner");

			expect(registerRows()).toEqual([
				expect.objectContaining({
					payeeId: amazonId,
					categoryId: null,
					memo: "edited",
					isHidden: false,
					tags: [],
				}),
			]);
		});

		it("leaves auto-posted and Enter Now scheduled transactions alone", () => {
			const schedules = new ScheduledTransactionService(db);
			schedules.create(
				"budget",
				{
					accountId: "checking",
					payeeId: amazonId,
					frequency: "monthly",
					nextDate: "2026-01-31",
					amount: -1500,
					memo: "subscription",
				},
				"owner",
			);
			schedules.catchUp("budget", new Date("2026-02-01T12:00:00Z"));
			const enterNow = schedules.create(
				"budget",
				{
					accountId: "checking",
					payeeId: amazonId,
					frequency: "monthly",
					nextDate: "2026-06-01",
					autoPost: false,
					amount: -900,
					memo: "manual",
				},
				"owner",
			);
			schedules.postOccurrence("budget", enterNow.id, "2026-06-01", "owner");

			const rows = registerRows();
			expect(rows).toHaveLength(2);
			for (const row of rows) {
				expect(row).toMatchObject({
					payeeId: amazonId,
					isHidden: false,
					tags: [],
				});
				expect(row.memo).not.toBe("rule memo");
				expect(row.categoryId).not.toBe(groceriesId);
			}
		});
	});
});
