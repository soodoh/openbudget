import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetRole } from "@/lib/contracts/common";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { generateId } from "@/lib/id";
import { BudgetService } from "@/lib/services/budget-service";
import { CategoryService } from "@/lib/services/category-service";
import { TagService } from "@/lib/services/tag-service";
import { createTestDb } from "../test-utils";

type Handler = (context: {
	request: Request;
	params: Record<string, string>;
}) => Promise<Response> | Response;

describe("/api/budgets/$budgetId/rules routes", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let userId: string;
	let budgetId: string;
	let groceriesId: string;
	let onlineTagId: string;

	beforeEach(() => {
		vi.resetModules();
		db = createTestDb();
		userId = generateId();
		db.insert(schema.user)
			.values({
				id: userId,
				name: "API User",
				email: "api@example.com",
				emailVerified: false,
				createdAt: new Date(),
				updatedAt: new Date(),
			})
			.run();
		budgetId = new BudgetService(db).create(userId, { name: "Household" }).id;
		const categories = new CategoryService(db);
		const group = categories.createGroup(budgetId, { name: "Everyday" });
		groceriesId = categories.createCategory(budgetId, group.id, {
			name: "Groceries",
		}).id;
		onlineTagId = new TagService(db).create(
			budgetId,
			{ name: "Online" },
			"owner",
		).id;
	});

	afterEach(() => {
		vi.doUnmock("@/db");
		vi.doUnmock("@/lib/auth-middleware");
	});

	/**
	 * `enforceMinRole: false` lets a request through the route-level check so the
	 * service's own role guard is exercised.
	 */
	async function loadHandlers(
		role: BudgetRole,
		{ enforceMinRole = true }: { enforceMinRole?: boolean } = {},
	) {
		const requireBudgetAccess = vi.fn(
			async (_request: Request, _budgetId: string, minRole = "viewer") => {
				const rank = { viewer: 0, editor: 1, owner: 2 };
				if (enforceMinRole && rank[role] < rank[minRole as BudgetRole]) {
					throw Response.json({ error: "Forbidden" }, { status: 403 });
				}
				return { user: { id: userId }, budgetRole: role };
			},
		);
		vi.doMock("@/db", () => ({ db }));
		vi.doMock("@/lib/auth-middleware", () => ({ requireBudgetAccess }));

		const [indexRoute, detailRoute, reorderRoute, matchesRoute, previewRoute] =
			await Promise.all([
				import("@/routes/api/budgets/$budgetId/rules/index"),
				import("@/routes/api/budgets/$budgetId/rules/$ruleId"),
				import("@/routes/api/budgets/$budgetId/rules/reorder"),
				import("@/routes/api/budgets/$budgetId/rules/matches"),
				import("@/routes/api/budgets/$budgetId/rules/preview"),
			]);
		const previewHandlers = previewRoute.Route.options.server
			?.handlers as Record<"POST", Handler>;
		const index = indexRoute.Route.options.server?.handlers as Record<
			"GET" | "POST",
			Handler
		>;
		const detail = detailRoute.Route.options.server?.handlers as Record<
			"PATCH" | "DELETE",
			Handler
		>;
		const reorderHandlers = reorderRoute.Route.options.server
			?.handlers as Record<"PUT", Handler>;
		const matchesHandlers = matchesRoute.Route.options.server
			?.handlers as Record<"GET", Handler>;
		const url = (path = "") =>
			`http://localhost/api/budgets/${budgetId}/rules${path}`;
		const send = (method: string, path: string, body?: unknown) =>
			new Request(url(path), {
				method,
				body: body === undefined ? undefined : JSON.stringify(body),
			});
		return {
			list: () => index.GET({ request: send("GET", ""), params: { budgetId } }),
			create: (body: unknown) =>
				index.POST({ request: send("POST", "", body), params: { budgetId } }),
			update: (ruleId: string, body: unknown) =>
				detail.PATCH({
					request: send("PATCH", `/${ruleId}`, body),
					params: { budgetId, ruleId },
				}),
			remove: (ruleId: string) =>
				detail.DELETE({
					request: send("DELETE", `/${ruleId}`),
					params: { budgetId, ruleId },
				}),
			matches: () =>
				matchesHandlers.GET({
					request: send("GET", "/matches"),
					params: { budgetId },
				}),
			preview: (body: unknown) =>
				previewHandlers.POST({
					request: send("POST", "/preview", body),
					params: { budgetId },
				}),
			reorder: (orderedIds: unknown) =>
				reorderHandlers.PUT({
					request: send("PUT", "/reorder", { orderedIds }),
					params: { budgetId },
				}),
		};
	}

	function ruleInput(
		overrides: Partial<CreateTransactionRuleInput> = {},
	): CreateTransactionRuleInput {
		return {
			name: "Groceries at Costco",
			conditions: [
				{ field: "originalStatement", operator: "contains", value: "costco" },
			],
			actions: {
				classification: { type: "setCategory", categoryId: groceriesId },
				addTagIds: [onlineTagId],
			},
			...overrides,
		};
	}

	it("lets an Editor create, update, reorder, and delete rules in cascade order", async () => {
		const api = await loadHandlers("editor");

		const first = await api.create(ruleInput({ name: "First" }));
		expect(first.status).toBe(201);
		const firstRule = await first.json();
		expect(firstRule).toMatchObject({
			name: "First",
			enabled: true,
			stopProcessing: false,
			hasWarning: false,
			warningMessage: null,
			conditions: [{ field: "originalStatement", enabled: true }],
			actions: {
				classification: { type: "setCategory", categoryId: groceriesId },
				addTagIds: [onlineTagId],
				removeTagIds: [],
			},
		});
		const second = await (
			await api.create(ruleInput({ name: "Second", stopProcessing: true }))
		).json();

		expect(
			(await (await api.list()).json()).map((r: { name: string }) => r.name),
		).toEqual(["First", "Second"]);

		const updated = await api.update(firstRule.id, {
			name: "Renamed",
			enabled: false,
		});
		expect(updated.status).toBe(200);
		expect(await updated.json()).toMatchObject({
			name: "Renamed",
			enabled: false,
		});

		const reordered = await api.reorder([second.id, firstRule.id]);
		expect(reordered.status).toBe(200);
		expect(
			(await reordered.json()).map((r: { name: string }) => r.name),
		).toEqual(["Second", "Renamed"]);

		expect((await api.remove(second.id)).status).toBe(200);
		expect(
			(await (await api.list()).json()).map((r: { name: string }) => r.name),
		).toEqual(["Renamed"]);
	});

	it("lets a Viewer read rules but rejects every write", async () => {
		const editor = await loadHandlers("editor");
		const existing = await (await editor.create(ruleInput())).json();

		for (const enforceMinRole of [true, false]) {
			vi.resetModules();
			const viewer = await loadHandlers("viewer", { enforceMinRole });
			expect((await viewer.list()).status).toBe(200);
			expect(await (await viewer.matches()).json()).toEqual({
				[existing.id]: 0,
			});
			for (const response of [
				await viewer.create(ruleInput()),
				await viewer.update(existing.id, { name: "Nope" }),
				await viewer.remove(existing.id),
				await viewer.reorder([existing.id]),
			]) {
				expect(response.status).toBe(403);
			}
		}
		const editorAgain = await loadHandlers("editor");
		expect(await (await editorAgain.list()).json()).toEqual([
			expect.objectContaining({ id: existing.id, name: "Groceries at Costco" }),
		]);
	});

	it("saves a valid Auto-Split and blocks one whose lines don't add up", async () => {
		const api = await loadHandlers("owner");
		const statement = {
			field: "originalStatement",
			operator: "contains",
			value: "costco",
		} as const;
		const percentSplit = (first: number, second: number) => ({
			classification: {
				type: "autoSplit",
				mode: "percent",
				lines: [
					{
						categoryId: groceriesId,
						tagIds: [onlineTagId],
						share: { type: "percent", basisPoints: first },
					},
					{
						categoryId: groceriesId,
						share: { type: "percent", basisPoints: second },
					},
				],
			},
		});
		const fixedSplit = {
			classification: {
				type: "autoSplit",
				mode: "fixed",
				lines: [
					{ categoryId: groceriesId, share: { type: "fixed", amount: 600 } },
					{ categoryId: groceriesId, share: { type: "fixed", amount: 400 } },
				],
			},
		};
		const remainderSplit = {
			classification: {
				type: "autoSplit",
				mode: "fixed_plus_percent_remainder",
				lines: [
					{ categoryId: groceriesId, share: { type: "fixed", amount: 600 } },
					{
						categoryId: groceriesId,
						share: { type: "percent", basisPoints: 10000 },
					},
				],
			},
		};

		const saved = await api.create(
			ruleInput({ actions: percentSplit(5000, 5000) } as never),
		);
		expect(saved.status).toBe(201);
		const rule = await saved.json();

		const notHundred = await api.create(
			ruleInput({ actions: percentSplit(5000, 4000) } as never),
		);
		expect(notHundred.status).toBe(422);
		expect((await notHundred.json()).error).toBe(
			"Auto-Split percentages must total 100% (now 90%).",
		);
		expect(
			(await api.update(rule.id, { actions: percentSplit(6000, 6000) })).status,
		).toBe(422);

		const noAmount = await api.create(
			ruleInput({ actions: fixedSplit } as never),
		);
		expect(noAmount.status).toBe(422);
		expect((await noAmount.json()).error).toMatch(/Amount = condition/);
		const withAmount = await api.create(
			ruleInput({
				conditions: [
					statement,
					{
						field: "amount",
						direction: "outflow",
						operator: "=",
						amount: 1000,
					},
				],
				actions: fixedSplit,
			} as never),
		);
		expect(withAmount.status).toBe(201);
		const fixedRule = await withAmount.json();
		expect(
			(await api.update(fixedRule.id, { conditions: [statement] })).status,
		).toBe(422);

		// The remainder-guard warning does not block saving.
		expect(
			(await api.create(ruleInput({ actions: remainderSplit } as never)))
				.status,
		).toBe(201);

		const foreignCategory = await api.create(
			ruleInput({
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: "nope",
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: groceriesId,
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			} as never),
		);
		expect(foreignCategory.status).toBe(404);
		const foreignLineRefs = await api.create(
			ruleInput({
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: groceriesId,
								payeeId: "nope",
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: groceriesId,
								tagIds: ["nope"],
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			} as never),
		);
		expect(foreignLineRefs.status).toBe(404);
	});

	it("answers 422 to a Link to Goal action in a Zero-Based Mode Budget", async () => {
		const actions = { linkGoalId: "goal", goalLinkKind: "contribution" };
		const api = await loadHandlers("owner");
		const created = await api.create(ruleInput({ actions } as never));
		expect(created.status).toBe(422);
		expect((await created.json()).error).toMatch(
			/only available in Forecast Mode/,
		);

		const existing = await (await api.create(ruleInput())).json();
		const updated = await api.update(existing.id, { actions });
		expect(updated.status).toBe(422);
	});

	describe("Convert to Transfer", () => {
		beforeEach(() => {
			for (const [id, closed] of [
				["savings", false],
				["old-savings", true],
			] as const) {
				db.insert(schema.financialAccount)
					.values({ id, budgetId, name: id, type: "savings", closed })
					.run();
			}
		});

		const convertTo = (targetAccountId: string, extra = {}) =>
			ruleInput({
				actions: {
					classification: {
						type: "convertToTransfer",
						targetAccountId,
						...extra,
					} as never,
				},
			});

		it("saves a rule that converts to an open Account in the Budget", async () => {
			const api = await loadHandlers("editor");
			const created = await api.create(convertTo("savings"));
			expect(created.status).toBe(201);
			expect((await created.json()).actions.classification).toEqual({
				type: "convertToTransfer",
				targetAccountId: "savings",
			});
		});

		it("rejects a rule that combines Convert to Transfer with Set Category", async () => {
			const api = await loadHandlers("owner");
			const created = await api.create(
				convertTo("savings", { categoryId: groceriesId }),
			);
			expect(created.status).toBe(400);

			const existing = await (await api.create(ruleInput())).json();
			const updated = await api.update(existing.id, {
				actions: {
					classification: {
						type: "setCategory",
						categoryId: groceriesId,
						targetAccountId: "savings",
					},
				},
			});
			expect(updated.status).toBe(400);
		});

		it.each([
			["an Account outside the Budget", "elsewhere", 404],
			["a closed Account", "old-savings", 409],
		])("rejects a target that is %s", async (_name, targetId, status) => {
			const api = await loadHandlers("owner");
			expect((await api.create(convertTo(targetId))).status).toBe(status);
		});
	});

	it.each([
		["no conditions", { conditions: [] }, 400],
		[
			"an empty statement",
			{
				conditions: [
					{ field: "originalStatement", operator: "contains", value: " " },
				],
			},
			400,
		],
		[
			"an unknown operator",
			{ conditions: [{ field: "memo", operator: "starts_with", value: "x" }] },
			400,
		],
		[
			"a Payee set by ID and by name",
			{ actions: { setPayeeId: "p", setPayeeName: "P" } },
			400,
		],
		[
			"a Category outside the Budget",
			{
				actions: {
					classification: { type: "setCategory", categoryId: "nope" },
				},
			},
			404,
		],
		["a Tag outside the Budget", { actions: { addTagIds: ["nope"] } }, 404],
		["a Payee outside the Budget", { actions: { setPayeeId: "nope" } }, 404],
		[
			"an Account outside the Budget",
			{
				conditions: [
					{ field: "account", operator: "is", accountIds: ["nope"] },
				],
			},
			404,
		],
		[
			"a Reviewer who is not a member",
			{
				actions: {
					setReviewStatus: { status: "needs_review", reviewerId: "nope" },
				},
			},
			404,
		],
	])("rejects a rule with %s", async (_name, overrides, status) => {
		const api = await loadHandlers("owner");
		const response = await api.create(ruleInput(overrides as never));
		expect(response.status).toBe(status);
		expect(await (await api.list()).json()).toEqual([]);
	});

	it("lets a Viewer preview a draft rule without saving it", async () => {
		const accountId = generateId();
		db.insert(schema.financialAccount)
			.values({ id: accountId, budgetId, name: "Checking", type: "checking" })
			.run();
		db.insert(schema.transaction)
			.values({
				id: "costco-row",
				accountId,
				date: "2026-03-10",
				amount: -4200,
				originalStatement: "COSTCO WHSE #42",
			})
			.run();
		const viewer = await loadHandlers("viewer");

		const response = await viewer.preview({ rule: ruleInput(), position: 0 });

		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			total: 1,
			rows: [
				{
					transactionId: "costco-row",
					after: { categoryId: groceriesId, tagIds: [onlineTagId] },
					firedRules: [{ order: 1, isDraft: true }],
				},
			],
		});
		expect(await (await viewer.list()).json()).toEqual([]);
		expect(
			(await viewer.preview({ rule: ruleInput({ conditions: [] }) })).status,
		).toBe(400);
	});

	it("rejects a reorder with an unknown rule", async () => {
		const api = await loadHandlers("owner");
		const existing = await (await api.create(ruleInput())).json();
		expect((await api.reorder([existing.id, "nope"])).status).toBe(400);
	});

	it("returns 404 for a rule in another Budget", async () => {
		const api = await loadHandlers("owner");
		const otherBudgetId = new BudgetService(db).create(userId, {
			name: "Other",
		}).id;
		const other = await api.create(ruleInput());
		const otherRule = await other.json();
		db.update(schema.transactionRule).set({ budgetId: otherBudgetId }).run();
		expect((await api.update(otherRule.id, { name: "X" })).status).toBe(404);
		expect((await api.remove(otherRule.id)).status).toBe(404);
	});

	describe("unresolved disabled+warned rules", () => {
		function seedUnresolvedRule() {
			const id = generateId();
			db.insert(schema.transactionRule)
				.values({
					id,
					budgetId,
					name: "Broken rule",
					priority: 0,
					enabled: false,
					stopProcessing: false,
					hasWarning: true,
					warningMessage: 'Category "Dining" was deleted.',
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
			return id;
		}

		it("rejects empty criterion lists and blank Auto-Split categoryId on create and preview", async () => {
			const api = await loadHandlers("owner");
			const emptyCriterion = {
				conditions: [
					{ field: "category", operator: "is_not", categoryIds: [] },
				],
			};
			const blankSplit = {
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{ categoryId: "", share: { type: "percent", basisPoints: 5000 } },
							{
								categoryId: groceriesId,
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			};

			expect(
				(await api.create(ruleInput(emptyCriterion as never))).status,
			).toBe(400);
			expect((await api.create(ruleInput(blankSplit as never))).status).toBe(
				400,
			);
			expect(
				(
					await api.preview({
						rule: ruleInput(emptyCriterion as never),
						position: 0,
					})
				).status,
			).toBe(400);
			expect(
				(
					await api.preview({
						rule: ruleInput(blankSplit as never),
						position: 0,
					})
				).status,
			).toBe(400);
		});

		it("allows metadata-only updates without clearing hasWarning, rejects enabling with 422, and rejects partial fixes leaving unresolved slots", async () => {
			const api = await loadHandlers("editor");
			const ruleId = seedUnresolvedRule();

			// Metadata-only updates succeed and preserve enabled: false, hasWarning: true.
			const renamed = await api.update(ruleId, {
				name: "Renamed",
				stopProcessing: true,
			});
			expect(renamed.status).toBe(200);
			expect(await renamed.json()).toMatchObject({
				name: "Renamed",
				stopProcessing: true,
				enabled: false,
				hasWarning: true,
				warningMessage: 'Category "Dining" was deleted.',
			});

			const keepDisabled = await api.update(ruleId, { enabled: false });
			expect(keepDisabled.status).toBe(200);
			expect(await keepDisabled.json()).toMatchObject({
				enabled: false,
				hasWarning: true,
			});

			// Direct enable fails with 422.
			const enableRes = await api.update(ruleId, { enabled: true });
			expect(enableRes.status).toBe(422);

			// Partial update fixing only conditions fails because actions still holds categoryId: "".
			const partialConditions = await api.update(ruleId, {
				conditions: [
					{ field: "category", operator: "is_not", categoryIds: [groceriesId] },
				],
			});
			expect(partialConditions.status).toBe(400);

			// Partial update fixing only actions fails because conditions still holds categoryIds: [].
			const partialActions = await api.update(ruleId, {
				actions: {
					classification: { type: "setCategory", categoryId: groceriesId },
				},
			});
			expect(partialActions.status).toBe(400);

			// Rule still has its warning intact.
			const [stillBroken] = await (await api.list()).json();
			expect(stillBroken).toMatchObject({
				name: "Renamed",
				enabled: false,
				hasWarning: true,
			});

			// Fixing both halves succeeds and clears hasWarning.
			const fixed = await api.update(ruleId, {
				enabled: true,
				conditions: [
					{ field: "category", operator: "is_not", categoryIds: [groceriesId] },
				],
				actions: {
					classification: {
						type: "autoSplit",
						mode: "percent",
						lines: [
							{
								categoryId: groceriesId,
								share: { type: "percent", basisPoints: 5000 },
							},
							{
								categoryId: groceriesId,
								share: { type: "percent", basisPoints: 5000 },
							},
						],
					},
				},
			});
			expect(fixed.status).toBe(200);
			expect(await fixed.json()).toMatchObject({
				enabled: true,
				hasWarning: false,
				warningMessage: null,
			});
		});
	});
});
