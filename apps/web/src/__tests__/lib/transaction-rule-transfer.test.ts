import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import {
	type CreateTransactionRuleInput,
	ruleActionsSchema,
	ruleConditionSchema,
	type TransactionRuleDefinition,
} from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { ImportService } from "@/lib/services/import-service";
import {
	createRuleEngineCatalog,
	evaluateTransactionRules,
	type RuleSubject,
} from "@/lib/services/rule-engine-service";
import { TagService } from "@/lib/services/tag-service";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

/**
 * Convert to Transfer, built around the worked example: Checking and Savings
 * are Budget Accounts, and three rules run on a "ONLINE TRANSFER TO SAV" row:
 *   1. IF Original Statement contains "ONLINE TRANSFER TO SAV" THEN Convert to Transfer → Savings
 *   2. IF Account is Checking THEN set Category Bills
 *   3. IF Account is Checking THEN add Tag Moves
 */
describe("Convert to Transfer", () => {
	let db: ReturnType<typeof createTestDb>;
	let ledger: TransactionService;
	let rules: TransactionRuleService;
	let billsId: string;
	let movesId: string;

	beforeEach(() => {
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: "budget", name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.budgetMember)
			.values({ id: "m", budgetId: "budget", userId: "owner", role: "owner" })
			.run();
		for (const [id, name, onBudget] of [
			["checking", "Checking", true],
			["savings", "Savings", true],
			["brokerage", "Brokerage", false],
		] as const) {
			db.insert(schema.financialAccount)
				.values({ id, budgetId: "budget", name, type: "checking", onBudget })
				.run();
		}
		const categories = new CategoryService(db);
		const group = categories.createGroup("budget", { name: "Monthly" });
		billsId = categories.createCategory("budget", group.id, {
			name: "Bills",
		}).id;
		movesId = new TagService(db).create(
			"budget",
			{ name: "Moves" },
			"owner",
		).id;
		ledger = new TransactionService(db);
		rules = new TransactionRuleService(db);
	});

	function addRule(input: Omit<CreateTransactionRuleInput, "name">) {
		return rules.create(
			"budget",
			{ name: `Rule ${rules.list("budget").length + 1}`, ...input },
			"owner",
		);
	}

	function addWorkedExampleRules(targetAccountId = "savings") {
		addRule({
			conditions: [
				{
					field: "originalStatement",
					operator: "contains",
					value: "ONLINE TRANSFER TO SAV",
				},
			],
			actions: {
				classification: { type: "convertToTransfer", targetAccountId },
			},
		});
		addRule({
			conditions: [
				{ field: "account", operator: "is", accountIds: ["checking"] },
			],
			actions: { classification: { type: "setCategory", categoryId: billsId } },
		});
		addRule({
			conditions: [
				{ field: "account", operator: "is", accountIds: ["checking"] },
			],
			actions: { addTagIds: [movesId] },
		});
	}

	function importCsv(accountId: string, ...rows: string[]) {
		new ImportService(db).commit("budget", {
			accountId,
			fileType: "csv",
			contents: ["Date,Payee,Amount", ...rows].join("\n"),
		});
	}

	const rowsIn = (accountId: string) =>
		ledger.list("budget", { accountId }).transactions;

	it("links an imported row to an existing counterpart and skips Set Category on a Budget↔Budget transfer", () => {
		const existing = ledger.create("budget", {
			accountId: "savings",
			date: "2026-11-04",
			amount: 50_000,
			memo: "From checking",
		});
		// The Payee fallback would categorize this Payee as Bills.
		db.insert(schema.payee)
			.values({
				id: "statement-payee",
				budgetId: "budget",
				name: "ONLINE TRANSFER TO SAV 1234",
				autoCategoryId: billsId,
				autoCategoryMode: "always",
			})
			.run();
		addWorkedExampleRules();

		importCsv("checking", "2026-11-03,ONLINE TRANSFER TO SAV 1234,-500.00");

		const [imported] = rowsIn("checking");
		expect(imported).toMatchObject({
			transferTransactionId: existing.id,
			payeeId: "statement-payee",
			categoryId: null,
			tags: [expect.objectContaining({ id: movesId })],
		});
		expect(rowsIn("savings")).toEqual([
			expect.objectContaining({
				id: existing.id,
				transferTransactionId: imported.id,
				categoryId: null,
			}),
		]);
	});

	it("creates exactly one paired Savings row when no counterpart is within ±3 days", () => {
		const tooEarly = ledger.create("budget", {
			accountId: "savings",
			date: "2026-10-30",
			amount: 50_000,
		});
		const otherAmount = ledger.create("budget", {
			accountId: "savings",
			date: "2026-11-03",
			amount: 49_999,
		});
		addWorkedExampleRules();

		importCsv("checking", "2026-11-03,ONLINE TRANSFER TO SAV 1234,-500.00");

		const [imported] = rowsIn("checking");
		const created = rowsIn("savings").filter(
			(row) => row.id !== tooEarly.id && row.id !== otherAmount.id,
		);
		expect(created).toEqual([
			expect.objectContaining({
				date: "2026-11-03",
				amount: 50_000,
				transferTransactionId: imported.id,
				categoryId: null,
				reviewStatus: "needs_review",
			}),
		]);
		expect(imported.transferTransactionId).toBe(created[0].id);
		expect(ledger.getById("budget", tooEarly.id).transferTransactionId).toBe(
			null,
		);
	});

	it("links the closest counterpart and never one that is already a transfer", () => {
		const transfer = ledger.create("budget", {
			accountId: "savings",
			date: "2026-11-03",
			amount: 50_000,
			transferAccountId: "brokerage",
			categoryId: billsId,
		});
		const farther = ledger.create("budget", {
			accountId: "savings",
			date: "2026-11-06",
			amount: 50_000,
		});
		const closer = ledger.create("budget", {
			accountId: "savings",
			date: "2026-11-01",
			amount: 50_000,
		});
		addWorkedExampleRules();

		importCsv(
			"checking",
			"2026-11-03,ONLINE TRANSFER TO SAV 1234,-500.00",
			"2026-11-04,ONLINE TRANSFER TO SAV 5678,-500.00",
		);

		const byStatement = new Map(
			rowsIn("checking").map((row) => [row.originalStatement, row]),
		);
		expect(
			byStatement.get("ONLINE TRANSFER TO SAV 1234")?.transferTransactionId,
		).toBe(closer.id);
		expect(
			byStatement.get("ONLINE TRANSFER TO SAV 5678")?.transferTransactionId,
		).toBe(farther.id);
		expect(
			ledger.getById("budget", transfer.id).transferTransactionId,
		).not.toBe(byStatement.get("ONLINE TRANSFER TO SAV 1234")?.id);
	});

	it("previews whether the transfer links an existing row or creates a counterpart", () => {
		importCsv(
			"checking",
			"2026-11-03,ONLINE TRANSFER TO SAV 1234,-500.00",
			"2026-12-03,ONLINE TRANSFER TO SAV 5678,-500.00",
		);
		const existing = ledger.create("budget", {
			accountId: "savings",
			date: "2026-11-04",
			amount: 50_000,
		});

		const preview = rules.preview("budget", {
			position: 0,
			rule: {
				name: "Savings transfers",
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "ONLINE TRANSFER TO SAV",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: "savings",
					},
				},
			},
		});

		const byDate = new Map(preview.rows.map((row) => [row.date, row]));
		expect(byDate.get("2026-11-03")).toMatchObject({
			after: { transferAccountId: "savings" },
			transferCounterpart: {
				action: "link",
				transactionId: existing.id,
				date: "2026-11-04",
			},
		});
		expect(byDate.get("2026-12-03")?.transferCounterpart).toEqual({
			action: "create",
		});
	});

	describe("between a Budget Account and a Tracking Account in Zero-Based Mode", () => {
		function addBrokerageRule(
			...earlier: Omit<CreateTransactionRuleInput, "name">[]
		) {
			for (const rule of earlier) addRule(rule);
			addRule({
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "VANGUARD",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: "brokerage",
					},
				},
			});
		}

		it("leaves an imported row unconverted when its Budget Account side would have no Category", () => {
			addBrokerageRule();

			importCsv("checking", "2026-11-03,VANGUARD BUY,-500.00");

			const [imported] = rowsIn("checking");
			expect(imported).toMatchObject({
				transferTransactionId: null,
				categoryId: null,
			});
			expect(rowsIn("brokerage")).toEqual([]);
		});

		it("converts an imported row whose Budget Account side has a Category", () => {
			addBrokerageRule({
				conditions: [
					{ field: "account", operator: "is", accountIds: ["checking"] },
				],
				actions: {
					classification: { type: "setCategory", categoryId: billsId },
				},
			});

			importCsv("checking", "2026-11-03,VANGUARD BUY,-500.00");

			const [imported] = rowsIn("checking");
			expect(imported.categoryId).toBe(billsId);
			expect(imported.transferTransactionId).not.toBeNull();
			expect(rowsIn("brokerage")).toHaveLength(1);
		});

		it("leaves a Tracking Account row unconverted, since the rule cannot give the Budget Account side a Category", () => {
			addBrokerageRule();
			addRule({
				conditions: [
					{
						field: "originalStatement",
						operator: "contains",
						value: "FROM CHECKING",
					},
				],
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId: "checking",
					},
				},
			});

			importCsv("brokerage", "2026-11-03,FROM CHECKING,500.00");

			expect(rowsIn("brokerage")).toEqual([
				expect.objectContaining({ transferTransactionId: null }),
			]);
			expect(rowsIn("checking")).toEqual([]);
		});

		it("Run All skips the conversion for an uncategorized Budget Account row and previews the same count", () => {
			const row = ledger.create("budget", {
				accountId: "checking",
				date: "2026-11-03",
				amount: -50_000,
				memo: "VANGUARD",
			});
			db.update(schema.transaction)
				.set({ originalStatement: "VANGUARD BUY" })
				.run();
			addBrokerageRule();
			const apply = new TransactionRuleApplyService(db);

			const preview = apply.preview("budget", { ruleId: null }, "owner");
			expect(preview.willUpdate).toBe(0);
			expect(ledger.getById("budget", row.id).transferTransactionId).toBeNull();
			expect(rowsIn("brokerage")).toEqual([]);
		});

		it("converts without a Category in Forecast Mode", () => {
			db.update(schema.budget).set({ mode: "forecast" }).run();
			addBrokerageRule();

			importCsv("checking", "2026-11-03,VANGUARD BUY,-500.00");

			const [imported] = rowsIn("checking");
			expect(imported.transferTransactionId).not.toBeNull();
			expect(rowsIn("brokerage")).toHaveLength(1);
		});
	});

	describe("retroactive apply and Undo", () => {
		const apply = () => new TransactionRuleApplyService(db);

		function runAll() {
			const { previewVersion } = apply().preview(
				"budget",
				{ ruleId: null },
				"owner",
			);
			return apply().apply("budget", { ruleId: null, previewVersion }, "owner");
		}

		function importedWithoutRules() {
			importCsv("checking", "2026-11-03,ONLINE TRANSFER TO SAV 1234,-500.00");
			const [row] = rowsIn("checking");
			return ledger.update(
				"budget",
				row.id,
				{ categoryId: billsId, reviewStatus: "reviewed" },
				"owner",
			);
		}

		it("creates the counterpart, and Undo restores the row and removes it", () => {
			const original = importedWithoutRules();
			addWorkedExampleRules();

			const result = runAll();
			const converted = ledger.getById("budget", original.id);
			expect(converted).toMatchObject({ categoryId: null });
			const [created] = rowsIn("savings");
			expect(created).toMatchObject({
				amount: 50_000,
				transferTransactionId: original.id,
			});
			expect(converted.transferTransactionId).toBe(created.id);

			apply().undo("budget", { batchId: result.batchId ?? "" }, "owner");

			expect(ledger.getById("budget", original.id)).toMatchObject({
				transferTransactionId: null,
				categoryId: billsId,
				tags: [],
			});
			expect(rowsIn("savings")).toEqual([]);
		});

		it("links an existing counterpart, and Undo unlinks it", () => {
			const original = importedWithoutRules();
			const existing = ledger.create("budget", {
				accountId: "savings",
				date: "2026-11-04",
				amount: 50_000,
			});
			addWorkedExampleRules();

			const result = runAll();
			expect(ledger.getById("budget", existing.id).transferTransactionId).toBe(
				original.id,
			);
			expect(rowsIn("savings")).toHaveLength(1);

			apply().undo("budget", { batchId: result.batchId ?? "" }, "owner");

			expect(ledger.getById("budget", original.id)).toMatchObject({
				transferTransactionId: null,
				categoryId: billsId,
			});
			expect(ledger.getById("budget", existing.id)).toMatchObject({
				transferTransactionId: null,
			});
			expect(rowsIn("savings")).toHaveLength(1);
		});

		it("rejects the whole batch when the counterpart it would link changed after the preview", () => {
			const original = importedWithoutRules();
			const existing = ledger.create("budget", {
				accountId: "savings",
				date: "2026-11-04",
				amount: 50_000,
			});
			addWorkedExampleRules();
			const { previewVersion } = apply().preview(
				"budget",
				{ ruleId: null },
				"owner",
			);
			ledger.update("budget", existing.id, { memo: "Moved by hand" }, "owner");

			expect(() =>
				apply().apply("budget", { ruleId: null, previewVersion }, "owner"),
			).toThrow(/changed since the preview/);

			expect(ledger.getById("budget", original.id)).toMatchObject({
				transferTransactionId: null,
				categoryId: billsId,
			});
			expect(ledger.getById("budget", existing.id)).toMatchObject({
				transferTransactionId: null,
				memo: "Moved by hand",
			});
			expect(rowsIn("savings")).toHaveLength(1);
		});

		it("never writes a Category onto either leg of a Budget↔Budget transfer", () => {
			const transfer = ledger.create("budget", {
				accountId: "checking",
				date: "2026-11-03",
				amount: -20_000,
				transferAccountId: "savings",
			});
			addRule({
				conditions: [
					{ field: "amount", direction: "any", operator: "=", amount: 20_000 },
				],
				actions: {
					classification: { type: "setCategory", categoryId: billsId },
				},
			});

			expect(
				apply().preview("budget", { ruleId: null }, "owner").willUpdate,
			).toBe(0);
			expect(ledger.getById("budget", transfer.id).categoryId).toBeNull();
		});
	});
});

describe("evaluateTransactionRules with Convert to Transfer", () => {
	const catalog = createRuleEngineCatalog({
		payees: [{ id: "sav-payee", name: "SAV", autoCategoryId: "bills" }],
		categoryIds: ["bills", "investing"],
		tagIds: ["moves"],
		reviewerIds: [],
		accounts: [
			{ id: "checking", onBudget: true },
			{ id: "savings", onBudget: true },
			{ id: "brokerage", onBudget: false },
		],
	});

	function subject(overrides: Partial<RuleSubject> = {}): RuleSubject {
		return {
			accountId: "checking",
			amount: -50_000,
			originalStatement: "ONLINE TRANSFER TO SAV 1234",
			payee: { id: "sav-payee", name: "SAV" },
			categoryId: null,
			isSplit: false,
			transferAccountId: null,
			memo: null,
			tagIds: [],
			isHidden: false,
			reviewStatus: "needs_review",
			reviewerId: null,
			attributedUserId: null,
			goalId: null,
			goalLinkKind: null,
			entryKind: "normal",
			...overrides,
		};
	}

	function rules(targetAccountId: string): TransactionRuleDefinition[] {
		const checking = ruleConditionSchema.parse({
			field: "account",
			operator: "is",
			accountIds: ["checking"],
		});
		return [
			{
				id: "convert",
				name: "Convert",
				conditions: [
					ruleConditionSchema.parse({
						field: "originalStatement",
						operator: "contains",
						value: "ONLINE TRANSFER TO SAV",
					}),
				],
				actions: ruleActionsSchema.parse({
					classification: { type: "convertToTransfer", targetAccountId },
				}),
			},
			{
				id: "bills",
				name: "Bills",
				conditions: [checking],
				actions: ruleActionsSchema.parse({
					classification: { type: "setCategory", categoryId: "bills" },
				}),
			},
			{
				id: "moves",
				name: "Moves",
				conditions: [checking],
				actions: ruleActionsSchema.parse({ addTagIds: ["moves"] }),
			},
		].map((rule, priority) => ({
			...rule,
			priority,
			enabled: true,
			stopProcessing: false,
		}));
	}

	it("traces Set Category as skipped on a Budget↔Budget transfer and skips the Payee fallback", () => {
		const result = evaluateTransactionRules(
			subject(),
			rules("savings"),
			catalog,
		);

		expect(result.after).toMatchObject({
			transferAccountId: "savings",
			categoryId: null,
			tagIds: ["moves"],
		});
		expect(result.steps.map((step) => step.status)).toEqual([
			"matched",
			"transfer_category_skipped",
			"matched",
		]);
		expect(result.fallback).toEqual({
			status: "skipped",
			reason: "rule_classified",
		});
	});

	it("keeps the usual cross-boundary Category on the Budget Account side", () => {
		const result = evaluateTransactionRules(
			subject(),
			rules("brokerage"),
			catalog,
		);

		expect(result.after).toMatchObject({
			transferAccountId: "brokerage",
			categoryId: "bills",
		});
		expect(result.steps[1].status).toBe("matched");
	});

	it("skips Set Category on the Tracking Account side of a cross-boundary transfer", () => {
		const result = evaluateTransactionRules(
			subject({ accountId: "brokerage", transferAccountId: "checking" }),
			[
				{
					...rules("savings")[1],
					conditions: [
						ruleConditionSchema.parse({
							field: "account",
							operator: "is",
							accountIds: ["brokerage"],
						}),
					],
				},
			],
			catalog,
		);

		expect(result.after.categoryId).toBeNull();
		expect(result.steps[0].status).toBe("transfer_category_skipped");
	});

	describe("when cross-boundary transfers require a Category", () => {
		const strict = createRuleEngineCatalog({
			payees: [{ id: "sav-payee", name: "SAV", autoCategoryId: "bills" }],
			categoryIds: ["bills", "investing"],
			tagIds: ["moves"],
			reviewerIds: [],
			accounts: [
				{ id: "checking", onBudget: true },
				{ id: "brokerage", onBudget: false },
			],
			transferCategoryRequired: true,
		});

		it("converts when a later rule gives the Budget Account side its Category", () => {
			const result = evaluateTransactionRules(
				subject(),
				rules("brokerage"),
				strict,
			);

			expect(result.after).toMatchObject({
				transferAccountId: "brokerage",
				categoryId: "bills",
			});
		});

		it("skips the conversion when no rule gives the Budget Account side a Category, and lets the Payee fallback categorize the row", () => {
			const [convert, , moves] = rules("brokerage");
			const result = evaluateTransactionRules(
				subject(),
				[convert, moves],
				strict,
			);

			expect(result.after).toMatchObject({
				transferAccountId: null,
				categoryId: "bills",
				tagIds: ["moves"],
			});
			expect(result.steps.map((step) => step.status)).toEqual([
				"transfer_category_skipped",
				"matched",
			]);
			expect(result.steps[0].changes).toEqual([]);
			expect(result.fallback).toMatchObject({ status: "applied" });
		});
	});

	it("clears a Category set earlier in the cascade when the row becomes a Budget↔Budget transfer", () => {
		const [convert, bills] = rules("savings");
		const result = evaluateTransactionRules(
			subject(),
			[
				{ ...bills, priority: 0 },
				{ ...convert, priority: 1 },
			],
			catalog,
		);

		expect(result.after).toMatchObject({
			transferAccountId: "savings",
			categoryId: null,
		});
	});

	it("leaves split rows, existing transfers, closed targets, and the row's own account alone", () => {
		const [convert] = rules("savings");
		const run = (overrides: Partial<RuleSubject>, target = "savings") =>
			evaluateTransactionRules(
				subject(overrides),
				[
					{
						...convert,
						actions: ruleActionsSchema.parse({
							classification: {
								type: "convertToTransfer",
								targetAccountId: target,
							},
						}),
					},
				],
				catalog,
			);

		const split = run({ isSplit: true });
		expect(split.after.transferAccountId).toBeNull();
		expect(split.steps[0].status).toBe("already_split_guarded");
		expect(
			run({ transferAccountId: "brokerage" }).after.transferAccountId,
		).toBe("brokerage");
		expect(run({}, "closed-account").after.transferAccountId).toBeNull();
		expect(run({}, "checking").after.transferAccountId).toBeNull();
	});
});
