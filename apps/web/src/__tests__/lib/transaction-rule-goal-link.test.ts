import { eq } from "drizzle-orm";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { BudgetMode, GoalLinkKind } from "@/lib/contracts/common";
import type {
	CreateTransactionInput,
	TransactionDto,
} from "@/lib/contracts/ledger";
import type { CreateTransactionRuleInput } from "@/lib/contracts/transaction-rules";
import { BudgetService } from "@/lib/services/budget-service";
import { ForecastActualService } from "@/lib/services/forecast-actual-service";
import { GoalService } from "@/lib/services/goal-service";
import { ServiceError } from "@/lib/services/payee-service";
import {
	ingestPostedRows,
	type PostedRow,
} from "@/lib/services/posted-row-ingestion";
import { ingestTransactionBatch } from "@/lib/services/transaction-batch-ingestion";
import { TransactionRuleApplyService } from "@/lib/services/transaction-rule-apply-service";
import { TransactionRuleService } from "@/lib/services/transaction-rule-service";
import { TransactionService } from "@/lib/services/transaction-service";
import { createTestDb } from "../test-utils";

const NOW = new Date("2026-05-20T12:00:00Z");
const MONTH = "2026-05";

describe("Transaction Rules' Link to Goal action", () => {
	let db: BunSQLiteDatabase<typeof schema>;
	let ledger: TransactionService;
	let rules: TransactionRuleService;
	let applies: TransactionRuleApplyService;
	let goals: GoalService;
	let japanTrip: string;
	let emergencyFund: string;

	function seedBudget(budgetId: string, mode: BudgetMode) {
		db.insert(schema.budget)
			.values({
				id: budgetId,
				name: budgetId,
				currency: "USD",
				mode,
				forecastLayout: "category",
				timezone: "UTC",
				createdBy: "alex",
			})
			.run();
		db.insert(schema.budgetMember)
			.values({
				id: `${budgetId}-member`,
				budgetId,
				userId: "alex",
				role: "owner",
			})
			.run();
		db.insert(schema.financialAccount)
			.values(
				["card", "savings"].map((name) => ({
					id: `${budgetId}-${name}`,
					budgetId,
					name,
					type:
						name === "card" ? ("credit_card" as const) : ("savings" as const),
					onBudget: true,
				})),
			)
			.run();
		db.insert(schema.categoryGroup)
			.values({
				id: `${budgetId}-living`,
				budgetId,
				name: "Living",
				kind: "expense",
			})
			.run();
		db.insert(schema.category)
			.values(
				["travel", "dining"].map((name) => ({
					id: `${budgetId}-${name}`,
					groupId: `${budgetId}-living`,
					name,
				})),
			)
			.run();
	}

	const createGoal = (name: string) =>
		goals.create("fc", { name, targetAmount: 800_000 }, "owner", NOW).id;

	/** A `pay_down` Goal, which has no create API yet. */
	function insertPayDownGoal() {
		db.insert(schema.goal)
			.values({
				id: "pay-down",
				budgetId: "fc",
				kind: "pay_down",
				name: "Card Freedom",
				targetAmount: 100_000,
			})
			.run();
		return "pay-down";
	}

	beforeEach(() => {
		db = createTestDb();
		ledger = new TransactionService(db);
		rules = new TransactionRuleService(db);
		applies = new TransactionRuleApplyService(db);
		goals = new GoalService(db);
		db.insert(schema.user)
			.values({ id: "alex", name: "Alex", email: "alex@example.com" })
			.run();
		seedBudget("fc", "forecast");
		seedBudget("zb", "zero_based");
		japanTrip = createGoal("Japan Trip");
		emergencyFund = createGoal("Emergency Fund");
	});

	const addTransaction = (
		overrides: Partial<CreateTransactionInput> = {},
	): TransactionDto =>
		ledger.create("fc", {
			accountId: "fc-card",
			date: "2026-05-14",
			amount: -142_000,
			payeeName: "ANA Airlines",
			...overrides,
		});

	const linkRule = (
		goalId: string,
		goalLinkKind: GoalLinkKind,
		overrides: Partial<CreateTransactionRuleInput> = {},
	): CreateTransactionRuleInput => ({
		name: "Link",
		conditions: [
			{ field: "payee", operator: "contains", value: "ANA Airlines" },
		],
		...overrides,
		actions: { linkGoalId: goalId, goalLinkKind, ...overrides.actions },
	});

	/** The worked example's cascade: ANA stops before the catch-all rule. */
	function seedWorkedExample() {
		const ana = rules.create(
			"fc",
			linkRule(japanTrip, "spend_from_goal", {
				name: "ANA",
				stopProcessing: true,
				actions: {
					classification: { type: "setCategory", categoryId: "fc-travel" },
				},
			}),
			"owner",
		);
		const large = rules.create(
			"fc",
			linkRule(emergencyFund, "contribution", {
				name: "Large outflows",
				conditions: [
					{
						field: "amount",
						direction: "outflow",
						operator: ">",
						amount: 10_000,
					},
				],
			}),
			"owner",
		);
		return { ana, large };
	}

	/** Runs the whole cascade, or one rule alone, over existing rows. */
	function applyRules(ruleId: string | null = null) {
		const { previewVersion } = applies.preview("fc", { ruleId }, "owner");
		return applies.apply("fc", { ruleId, previewVersion }, "owner");
	}

	const undo = (batchId: string | null) =>
		applies.undo("fc", { batchId: batchId ?? "" }, "owner");

	const xrayOf = (transactionId: string) =>
		rules.xray("fc", { source: "transaction", transactionId });

	const previewOf = (rule: { id: string } & CreateTransactionRuleInput) => {
		const { id: ruleId, name, stopProcessing, conditions, actions } = rule;
		return rules.preview("fc", {
			ruleId,
			position: 0,
			rule: { name, stopProcessing, conditions, actions },
		});
	};

	function travelActual() {
		const [month] = new ForecastActualService(db).getMonthlyActuals(
			"fc",
			MONTH,
			MONTH,
		).months;
		return month.categories.find((row) => row.categoryId === "fc-travel")
			?.actual;
	}

	const spendFromGoal = (goalId = japanTrip) =>
		goals.get("fc", goalId, NOW).projection.spendFromGoal;

	function ingest(row: Partial<PostedRow> = {}) {
		const [id] = db.transaction((tx) =>
			ingestPostedRows(
				tx,
				{ id: "fc-card", budgetId: "fc" },
				[
					{
						date: "2026-05-14",
						amount: -142_000,
						originalStatement: "ANA AIRLINES 0423",
						payeeName: "ANA Airlines",
						memo: null,
						externalId: "bank:1",
						...row,
					},
				],
				{ cleared: true },
			),
		);
		return ledger.getById("fc", id);
	}

	/** A create with `apply_rules`, as `/api/v1` ingests it. */
	function createThroughApi(draft: CreateTransactionInput) {
		const [outcome] = ingestTransactionBatch(
			db,
			"fc",
			[{ draft, importId: null, applyRules: true }],
			"owner",
		);
		if (outcome.status === "failed") throw outcome.error;
		return ledger.getById("fc", outcome.transactionId);
	}

	function expectRefusal(run: () => unknown, status: number, message: RegExp) {
		let caught: unknown;
		try {
			run();
		} catch (error) {
			caught = error;
		}
		expect(caught).toBeInstanceOf(ServiceError);
		expect(caught).toMatchObject({
			status,
			message: expect.stringMatching(message),
		});
	}

	describe("worked example", () => {
		it("previews, X-Rays and applies the same link, then Undo restores Actual", () => {
			const flight = addTransaction({ categoryId: "fc-travel" });
			const { ana } = seedWorkedExample();
			const outcome = {
				categoryId: "fc-travel",
				goalId: japanTrip,
				goalLinkKind: "spend_from_goal",
			};
			expect(travelActual()).toBe(142_000);

			const [previewed] = previewOf(ana).rows;
			expect(previewed.before).toMatchObject({
				goalId: null,
				goalLinkKind: null,
			});
			expect(previewed.after).toMatchObject(outcome);
			const xray = xrayOf(flight.id);
			expect(xray.after).toMatchObject(outcome);
			expect(xray.steps.map(({ status }) => status)).toEqual([
				"stopped_chain",
				"halted",
			]);

			const { batchId, updatedCount } = applyRules();
			expect(updatedCount).toBe(1);
			expect(ledger.getById("fc", flight.id)).toMatchObject(outcome);
			expect(travelActual()).toBe(0);
			expect(spendFromGoal()).toBe(142_000);

			undo(batchId);
			expect(ledger.getById("fc", flight.id)).toMatchObject({
				categoryId: "fc-travel",
				goalId: null,
				goalLinkKind: null,
			});
			expect(travelActual()).toBe(142_000);
			expect(spendFromGoal()).toBe(0);
		});

		it("skips the link on a +$200 inflow with a trace guard, keeping the Category", () => {
			const refund = addTransaction({ amount: 20_000 });
			const { ana } = seedWorkedExample();

			const [previewed] = previewOf(ana).rows;
			expect(previewed.after).toMatchObject({
				categoryId: "fc-travel",
				goalId: null,
				goalLinkKind: null,
			});
			expect(previewed.firedRules).toMatchObject([{ guards: ["goal_link"] }]);
			expect(xrayOf(refund.id).steps[0]).toMatchObject({
				status: "stopped_chain",
				guards: ["goal_link"],
			});

			applyRules();
			expect(ledger.getById("fc", refund.id)).toMatchObject({
				categoryId: "fc-travel",
				goalId: null,
				goalLinkKind: null,
			});
		});

		it("links a row the same way on import", () => {
			seedWorkedExample();
			expect(ingest()).toMatchObject({
				categoryId: "fc-travel",
				goalId: japanTrip,
				goalLinkKind: "spend_from_goal",
			});
			expect(ingest({ amount: 20_000, externalId: "bank:2" })).toMatchObject({
				categoryId: "fc-travel",
				goalId: null,
				goalLinkKind: null,
			});
			expect(spendFromGoal()).toBe(142_000);
		});
	});

	describe("saving a rule", () => {
		it("saves both fields and switches the kind", () => {
			const rule = rules.create(
				"fc",
				linkRule(japanTrip, "contribution"),
				"editor",
			);
			expect(rule.actions).toMatchObject({
				linkGoalId: japanTrip,
				goalLinkKind: "contribution",
			});
			const updated = rules.update(
				"fc",
				rule.id,
				{ actions: { linkGoalId: japanTrip, goalLinkKind: "spend_from_goal" } },
				"editor",
			);
			expect(updated.actions.goalLinkKind).toBe("spend_from_goal");
		});

		it.each([
			["linkGoalId without goalLinkKind", { linkGoalId: "goal" }],
			[
				"goalLinkKind without linkGoalId",
				{ goalLinkKind: "contribution" as const },
			],
		])("rejects %s", (_name, actions) => {
			expectRefusal(
				() =>
					rules.create(
						"fc",
						{ ...linkRule(japanTrip, "contribution"), actions },
						"owner",
					),
				400,
				/linkGoalId and goalLinkKind together/,
			);
		});

		it("rejects a missing, archived, or unsuitable Goal on create and update", () => {
			const archived = createGoal("Old Trip");
			goals.update("fc", archived, { isArchived: true }, "owner", NOW);
			const saved = rules.create(
				"fc",
				linkRule(japanTrip, "contribution"),
				"owner",
			);
			for (const [goalId, kind, message] of [
				["nope", "contribution", /Goal not found/],
				[archived, "contribution", /Archived Goals/],
				[insertPayDownGoal(), "spend_from_goal", /Only Save Up Goals/],
			] as const) {
				const rule = linkRule(goalId, kind);
				expectRefusal(() => rules.create("fc", rule, "owner"), 422, message);
				expectRefusal(
					() =>
						rules.update("fc", saved.id, { actions: rule.actions }, "owner"),
					422,
					message,
				);
			}
			expect(
				rules.create("fc", linkRule("pay-down", "contribution"), "owner")
					.actions.linkGoalId,
			).toBe("pay-down");
		});

		it("rejects the action in Zero-Based Mode, even for another Budget's Goal", () => {
			expectRefusal(
				() => rules.create("zb", linkRule(japanTrip, "contribution"), "owner"),
				422,
				/only available in Forecast Mode/,
			);
		});

		it("still lets a rule be turned off, but not back on, once its Goal is archived", () => {
			const { id } = rules.create(
				"fc",
				linkRule(japanTrip, "contribution"),
				"owner",
			);
			goals.update("fc", japanTrip, { isArchived: true }, "owner", NOW);
			expect(rules.update("fc", id, { enabled: false }, "owner").enabled).toBe(
				false,
			);
			expectRefusal(
				() => rules.update("fc", id, { enabled: true }, "owner"),
				422,
				/Archived Goals/,
			);
		});
	});

	describe("cascade", () => {
		it("lets a later rule replace an earlier rule's link", () => {
			const flight = addTransaction();
			rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
			rules.create("fc", linkRule(emergencyFund, "contribution"), "owner");
			expect(xrayOf(flight.id).after).toMatchObject({
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			});
		});

		it("skips an archived Goal with a guard, leaving the row's own link", () => {
			const flight = addTransaction({
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			});
			rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
			goals.update("fc", japanTrip, { isArchived: true }, "owner", NOW);

			const xray = xrayOf(flight.id);
			expect(xray.steps[0]).toMatchObject({
				status: "goal_link_skipped",
				guards: ["goal_link"],
			});
			expect(xray.after).toMatchObject({
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			});
			expect(applies.preview("fc", { ruleId: null }, "owner").willUpdate).toBe(
				0,
			);
		});

		it("leaves a row that was already split alone, since its lines hold the links", () => {
			const split = addTransaction({
				splits: [
					{ categoryId: "fc-travel", amount: -100_000 },
					{ categoryId: "fc-dining", amount: -42_000 },
				],
			});
			rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
			expect(xrayOf(split.id).steps[0]).toMatchObject({
				status: "already_split_guarded",
				guards: ["already_split"],
			});
			expect(applies.preview("fc", { ruleId: null }, "owner")).toMatchObject({
				willUpdate: 0,
				alreadySplitGuarded: 1,
			});
		});

		it("links every line of an Auto-Split, in preview, apply, import and the API", () => {
			const flight = addTransaction();
			const rule = rules.create(
				"fc",
				linkRule(japanTrip, "spend_from_goal", {
					actions: {
						classification: {
							type: "autoSplit",
							mode: "percent",
							lines: ["fc-travel", "fc-dining"].map((categoryId) => ({
								categoryId,
								share: { type: "percent" as const, basisPoints: 5_000 },
							})),
						},
					},
				}),
				"owner",
			);
			const link = { goalId: japanTrip, goalLinkKind: "spend_from_goal" };
			const outcome = { goalId: null, goalLinkKind: null };

			expect(previewOf(rule).rows[0].after).toMatchObject({
				...outcome,
				splitLines: [link, link],
			});
			const { batchId } = applyRules();
			const created = createThroughApi({
				accountId: "fc-card",
				date: "2026-05-15",
				amount: -1_000,
				payeeName: "ANA Airlines",
			});
			for (const row of [ledger.getById("fc", flight.id), ingest(), created]) {
				expect(row).toMatchObject({ ...outcome, splits: [link, link] });
			}
			// X-Ray reads the row as already split: its links are on lines the
			// snapshot doesn't carry, not absent.
			const { before, after } = xrayOf(flight.id);
			for (const snapshot of [before, after]) {
				expect(snapshot).toMatchObject({ ...outcome, isSplit: true });
				expect(snapshot).not.toHaveProperty("splitLines");
			}

			undo(batchId);
			expect(ledger.getById("fc", flight.id)).toMatchObject({
				...outcome,
				splits: [],
			});
		});
	});

	it("links a transaction created through the API, keeping a link the rules leave alone", () => {
		rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
		const create = (overrides: Partial<CreateTransactionInput>) =>
			createThroughApi({
				accountId: "fc-card",
				date: "2026-05-15",
				amount: -1_000,
				payeeName: "ANA Airlines",
				...overrides,
			});
		expect(create({})).toMatchObject({
			goalId: japanTrip,
			goalLinkKind: "spend_from_goal",
		});
		expect(
			create({
				payeeName: "Other",
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			}),
		).toMatchObject({ goalId: emergencyFund, goalLinkKind: "contribution" });
	});

	describe("Undo", () => {
		it("restores the link a rule replaced", () => {
			const flight = addTransaction({
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			});
			const { id } = rules.create(
				"fc",
				linkRule(japanTrip, "spend_from_goal"),
				"owner",
			);
			const { batchId } = applyRules(id);
			expect(ledger.getById("fc", flight.id).goalId).toBe(japanTrip);
			undo(batchId);
			expect(ledger.getById("fc", flight.id)).toMatchObject({
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			});
		});

		it("restores no link when the earlier Goal was deleted since", () => {
			const flight = addTransaction({
				goalId: emergencyFund,
				goalLinkKind: "contribution",
			});
			rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
			const { batchId } = applyRules();
			goals.delete("fc", emergencyFund, "owner");
			undo(batchId);
			expect(ledger.getById("fc", flight.id)).toMatchObject({
				goalId: null,
				goalLinkKind: null,
			});
		});
	});

	it("rejects an apply whose Goal was archived after the preview", () => {
		const flight = addTransaction();
		rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
		const { previewVersion } = applies.preview("fc", { ruleId: null }, "owner");
		goals.update("fc", japanTrip, { isArchived: true }, "owner", NOW);
		expectRefusal(
			() => applies.apply("fc", { ruleId: null, previewVersion }, "owner"),
			409,
			/changed since the preview/,
		);
		expect(ledger.getById("fc", flight.id).goalId).toBeNull();
	});

	it("turns a rule off and flags it when its Goal is deleted", () => {
		const { id } = rules.create(
			"fc",
			linkRule(japanTrip, "spend_from_goal"),
			"owner",
		);
		goals.delete("fc", japanTrip, "owner");
		const rule = rules.list("fc").find((row) => row.id === id);
		expect(rule).toMatchObject({
			enabled: false,
			hasWarning: true,
			warningMessage: 'Goal "Japan Trip" was deleted.',
		});
		expect(rule?.actions).not.toHaveProperty("linkGoalId");
		expect(rule?.actions).not.toHaveProperty("goalLinkKind");
	});

	it("turns the copied rule off on Fresh Start, which doesn't carry Goals over", () => {
		rules.create("fc", linkRule(japanTrip, "spend_from_goal"), "owner");
		const { id } = new BudgetService(db).freshStart("alex", "fc", {
			name: "Fresh",
			month: "2026-06",
		});
		const copied = db
			.select()
			.from(schema.transactionRule)
			.where(eq(schema.transactionRule.budgetId, id))
			.all();
		expect(copied).toMatchObject([
			{
				enabled: false,
				hasWarning: true,
				warningMessage: 'Not carried over by Fresh Start: Goal "Japan Trip".',
			},
		]);
		expect(copied[0].actions).not.toHaveProperty("linkGoalId");
	});
});
