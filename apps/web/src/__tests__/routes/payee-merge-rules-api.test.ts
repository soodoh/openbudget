import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { CategoryService } from "@/lib/services/category-service";
import { ImportService } from "@/lib/services/import-service";
import { PayeeService } from "@/lib/services/payee-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

/** Merging Payees keeps Transaction Rules pointed at the surviving Payee. */
describe("POST /api/budgets/$budgetId/payees/merge and Transaction Rules", () => {
	const budgetId = "budget";
	let db: BunSQLiteDatabase<typeof schema>;
	let rules: TransactionRuleService;
	let amazonId: string;
	let amznId: string;
	let shoppingId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		db.insert(schema.user)
			.values({ id: "owner", name: "Owner", email: "owner@example.com" })
			.run();
		db.insert(schema.budget)
			.values({ id: budgetId, name: "Household", createdBy: "owner" })
			.run();
		db.insert(schema.financialAccount)
			.values({ id: "checking", budgetId, name: "Checking", type: "checking" })
			.run();
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: "Everyday" });
		shoppingId = categories.createCategory(budgetId, group.id, {
			name: "Shopping",
		}).id;
		const payees = new PayeeService(db);
		amazonId = payees.create(budgetId, { name: "Amazon" }, "owner").id;
		amznId = payees.create(budgetId, { name: "AMZN" }, "owner").id;
		rules = new TransactionRuleService(db);
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	async function merge(body: unknown) {
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({
			requireBudgetAccess: async () => ({
				user: { id: "owner" },
				budgetRole: "owner",
			}),
		}));
		const { Route } = await import(
			"@/routes/api/budgets/$budgetId/payees/merge"
		);
		const handlers = Route.options.server?.handlers as Record<"POST", Handler>;
		return handlers.POST({
			request: new Request(
				`http://localhost/api/budgets/${budgetId}/payees/merge`,
				{ method: "POST", body: JSON.stringify(body) },
			),
			params: { budgetId },
		});
	}

	function addRule(input: CreateTransactionRuleInput) {
		return rules.create(budgetId, input, "owner");
	}

	function importCsv(...rows: string[]) {
		return new ImportService(db).commit(budgetId, {
			accountId: "checking",
			fileType: "csv",
			contents: ["Date,Payee,Amount", ...rows].join("\n"),
		});
	}

	function payeeNames() {
		return new PayeeService(db)
			.list(budgetId)
			.map((p) => p.name)
			.sort();
	}

	it("creates a Rename Payee rule at the top when asked, so the next AMZN import lands as Amazon", async () => {
		const existing = addRule({
			name: "Shopping",
			conditions: [
				{ field: "originalStatement", operator: "contains", value: "store" },
			],
			actions: {
				classification: { type: "setCategory", categoryId: shoppingId },
			},
		});

		const response = await merge({
			survivorId: amazonId,
			sourceIds: [amznId],
			createRenameRule: true,
		});

		expect(response.status).toBe(200);
		expect(rules.list(budgetId)).toEqual([
			expect.objectContaining({
				name: "Rename AMZN to Amazon",
				priority: 0,
				enabled: true,
				stopProcessing: false,
				conditions: [
					{
						field: "originalStatement",
						enabled: true,
						operator: "contains",
						value: "AMZN",
					},
				],
				actions: expect.objectContaining({ setPayeeId: amazonId }),
			}),
			expect.objectContaining({ id: existing.id, priority: 1 }),
		]);

		importCsv("2026-03-10,AMZN MKTP US*2K4,-25.00");

		expect(new TransactionService(db).list(budgetId).transactions).toEqual([
			expect.objectContaining({
				originalStatement: "AMZN MKTP US*2K4",
				payeeId: amazonId,
				payeeName: "Amazon",
			}),
		]);
		expect(payeeNames()).toEqual(["Amazon"]);
	});

	it("still merges a Payee whose name is too long for a rule name or condition", async () => {
		const longName = `AMZN ${"X".repeat(245)}`;
		const longId = new PayeeService(db).create(
			budgetId,
			{ name: longName },
			"owner",
		).id;

		const response = await merge({
			survivorId: amazonId,
			sourceIds: [longId],
			createRenameRule: true,
		});

		expect(response.status).toBe(200);
		const [rule] = rules.list(budgetId);
		expect(rule.name).toHaveLength(100);
		expect(rule.name).toMatch(/^Rename AMZN X+… to Amazon$/);
		expect(rule.conditions).toEqual([
			{
				field: "originalStatement",
				enabled: true,
				operator: "contains",
				value: longName.slice(0, 200),
			},
		]);
	});

	it("creates no rule when the checkbox is left unticked", async () => {
		const response = await merge({ survivorId: amazonId, sourceIds: [amznId] });

		expect(response.status).toBe(200);
		expect(rules.list(budgetId)).toEqual([]);
	});

	it("repoints every rule reference to a merged-away Payee at the survivor", async () => {
		const etsyId = new PayeeService(db).create(
			budgetId,
			{ name: "Etsy" },
			"owner",
		).id;
		const matchesBoth = addRule({
			name: "Online shops",
			conditions: [
				{ field: "payee", operator: "is", payeeIds: [amznId, amazonId] },
				{ field: "payee", operator: "is_not", payeeIds: [etsyId, amznId] },
			],
			actions: { setPayeeId: amznId },
		});
		const byName = addRule({
			name: "Rename by name",
			conditions: [
				{ field: "originalStatement", operator: "contains", value: "amz" },
			],
			actions: { setPayeeName: "amzn" },
		});
		const untouched = addRule({
			name: "Etsy",
			conditions: [{ field: "payee", operator: "is", payeeIds: [etsyId] }],
			actions: { setPayeeName: "Etsy Shop" },
		});
		// Auto-Split rules can't be saved through the API yet (#131), so store one directly.
		db.insert(schema.transactionRule)
			.values({
				id: "split",
				budgetId,
				name: "Split",
				priority: 3,
				conditions: [
					{
						field: "originalStatement",
						enabled: true,
						operator: "contains",
						value: "costco",
					},
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: shoppingId,
								payeeId: amznId,
								memo: null,
								tagIds: [],
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: shoppingId,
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

		const response = await merge({ survivorId: amazonId, sourceIds: [amznId] });

		expect(response.status).toBe(200);
		const byId = new Map(rules.list(budgetId).map((rule) => [rule.id, rule]));
		expect(byId.get(matchesBoth.id)).toMatchObject({
			conditions: [
				{ field: "payee", operator: "is", payeeIds: [amazonId] },
				{ field: "payee", operator: "is_not", payeeIds: [etsyId, amazonId] },
			],
			actions: { setPayeeId: amazonId },
		});
		expect(byId.get(byName.id)?.actions).toMatchObject({
			setPayeeId: amazonId,
		});
		expect(byId.get(byName.id)?.actions).not.toHaveProperty("setPayeeName");
		expect(byId.get(untouched.id)).toEqual(untouched);
		expect(byId.get("split")?.actions.classification).toMatchObject({
			lines: [{ payeeId: amazonId }, { payeeId: null }],
		});
	});
});
