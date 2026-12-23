import { z } from "zod";
import {
	ACCOUNT_TYPES,
	GOAL_ALLOCATION_MODES,
	GOAL_LIABILITY_TRACKING_PATHS,
	GOAL_STATUSES,
} from "@/lib/contracts/common";
import type {
	CreateGoalInput,
	GoalDto,
	LiabilityLinkInput,
	UpdateGoalInput,
} from "@/lib/contracts/goals";
import { GoalService } from "@/lib/services/goal-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import { dataEnvelope, defineBudgetEndpoint } from "../endpoint";
import {
	budgetCurrency,
	currencyFields,
	calendarDay as day,
	minorAmount as minor,
} from "../schemas";

const id = z.string().min(1);

const goalFields = {
	id: z.string(),
	name: z.string(),
	monthly_planned: minor("The Planned contribution or payment each month"),
	sort_order: z.int(),
	is_completed: z.boolean(),
	is_archived: z.boolean(),
	created_at: z.iso.datetime(),
	updated_at: z.iso.datetime(),
	...currencyFields,
};

export const apiV1SaveUpGoalSchema = apiV1Component(
	"SaveUpGoal",
	z
		.object({
			...goalFields,
			kind: z.literal("save_up"),
			target_amount: minor("The amount to save"),
			target_date: z
				.string()
				.nullable()
				.describe("The day to reach it by, YYYY-MM-DD"),
			expected_annual_growth_bps: z
				.int()
				.nullable()
				.describe("Expected annual growth in basis points"),
			allocations: z
				.array(
					z.object({
						account_id: z.string(),
						allocation_mode: z.enum(GOAL_ALLOCATION_MODES),
						amount: minor(
							"What the allocation claims now; the live balance for `full_balance`",
						),
					}),
				)
				.describe("Fund Allocations on accounts that can fund Goals"),
			has_over_allocated_account: z
				.boolean()
				.describe("Whether it draws from an account claimed past its balance"),
			projection: z.object({
				allocated: minor("Total of the Fund Allocations"),
				spend_from_goal: minor("Total linked as Spend from Goal"),
				contributions_linked: minor("Total linked as Contribution"),
				net_funded: minor(
					"Allocated plus contributions less spending, never below 0",
				),
				remaining_to_target: minor("What is still to save"),
				progress_pct: z.number(),
				months_remaining: z
					.int()
					.nullable()
					.describe("Monthly contributions left until `target_date`"),
				projected_at_target: minor("The projected balance on `target_date`"),
				projected_completion_month: z
					.string()
					.nullable()
					.describe("YYYY-MM, or null when the target isn't reached"),
				projected_completion_months: z.int().nullable(),
				required_monthly_to_hit_target: minor(
					"The monthly contribution that reaches the target by `target_date`",
				).nullable(),
				status: z.enum(GOAL_STATUSES),
			}),
		})
		.describe("A savings plan in a Forecast Budget"),
);

export const apiV1PayDownGoalSchema = apiV1Component(
	"PayDownGoal",
	z
		.object({
			...goalFields,
			kind: z.literal("pay_down"),
			liabilities: z
				.array(
					z.object({
						account_id: z.string(),
						account_name: z.string(),
						account_type: z.enum(ACCOUNT_TYPES),
						debt_balance: minor("What is owed now; 0 when in credit"),
						tracking_path: z
							.enum(GOAL_LIABILITY_TRACKING_PATHS)
							.describe("Where the liability's payments are planned"),
						expense_category_id: z
							.string()
							.nullable()
							.describe("The expense Category that also pays it"),
						apr_basis_points: z.int(),
						minimum_payment: minor(
							"Everything due each month, escrow and fees included",
						),
						monthly_escrow_fees: minor(
							"The part of the minimum payment that never reduces the debt",
						),
						has_loan_profile: z
							.boolean()
							.describe(
								"Whether the account saves the terms itself (a Loan Account or a credit card), rather than the Goal",
							),
						ineligible_reason: z
							.string()
							.nullable()
							.describe("Why the account stopped counting, such as closed"),
					}),
				)
				.describe("Every linked account, however it is tracked"),
			has_double_count_conflict: z
				.boolean()
				.describe(
					"Whether a linked liability is also planned by an expense Category",
				),
			projection: z.object({
				combined_debt_balance: minor("Debt of the tracked liabilities"),
				combined_minimum_payment: minor(
					"The least `monthly_planned` can be while the Goal is active",
				),
				payoff_months: z
					.int()
					.nullable()
					.describe("Null when the debt isn't paid off in 50 years"),
				payoff_month: z.string().nullable().describe("YYYY-MM"),
				total_interest: minor("Interest until payoff").nullable(),
				negative_amortization: z.boolean(),
			}),
		})
		.describe("A debt-reduction plan in a Forecast Budget"),
);

export const apiV1GoalSchema = apiV1Component(
	"Goal",
	z
		.discriminatedUnion("kind", [apiV1SaveUpGoalSchema, apiV1PayDownGoalSchema])
		.describe("A Goal of a Forecast Budget, shaped by its `kind`"),
);

function toApiGoal(
	currency: ReturnType<typeof budgetCurrency>,
	goal: GoalDto,
): z.input<typeof apiV1GoalSchema> {
	const base = {
		id: goal.id,
		name: goal.name,
		monthly_planned: goal.monthlyPlanned,
		sort_order: goal.sortOrder,
		is_completed: goal.isCompleted,
		is_archived: goal.isArchived,
		created_at: goal.createdAt,
		updated_at: goal.updatedAt,
		...currency,
	};
	if (goal.kind === "pay_down") {
		const { projection } = goal;
		return {
			...base,
			kind: goal.kind,
			liabilities: goal.liabilities.map((liability) => ({
				account_id: liability.accountId,
				account_name: liability.accountName,
				account_type: liability.accountType,
				debt_balance: liability.debtBalance,
				tracking_path: liability.trackingPath,
				expense_category_id: liability.expenseCategoryId,
				apr_basis_points: liability.aprBasisPoints,
				minimum_payment: liability.minimumPayment,
				monthly_escrow_fees: liability.monthlyEscrowFees,
				has_loan_profile: liability.hasLoanProfile,
				ineligible_reason: liability.ineligibleReason,
			})),
			has_double_count_conflict: goal.hasDoubleCountConflict,
			projection: {
				combined_debt_balance: projection.combinedDebtBalance,
				combined_minimum_payment: projection.combinedMinimumPayment,
				payoff_months: projection.payoffMonths,
				payoff_month: projection.payoffMonth,
				total_interest: projection.totalInterest,
				negative_amortization: projection.negativeAmortization,
			},
		};
	}
	const { projection } = goal;
	return {
		...base,
		kind: goal.kind,
		target_amount: goal.targetAmount,
		target_date: goal.targetDate,
		expected_annual_growth_bps: goal.expectedAnnualGrowthBps,
		allocations: goal.allocations.map((allocation) => ({
			account_id: allocation.accountId,
			allocation_mode: allocation.allocationMode,
			amount: allocation.amount,
		})),
		has_over_allocated_account: goal.hasOverAllocatedAccount,
		projection: {
			allocated: projection.allocated,
			spend_from_goal: projection.spendFromGoal,
			contributions_linked: projection.contributionsLinked,
			net_funded: projection.netFunded,
			remaining_to_target: projection.remainingToTarget,
			progress_pct: projection.progressPct,
			months_remaining: projection.monthsRemaining,
			projected_at_target: projection.projectedAtTarget,
			projected_completion_month: projection.projectedCompletionMonth,
			projected_completion_months: projection.projectedCompletionMonths,
			required_monthly_to_hit_target: projection.requiredMonthlyToHitTarget,
			status: projection.status,
		},
	};
}

/*
 * The request fields only give types here. The Goals service validates their
 * values, so the API and the app refuse the same things.
 */
const fields = {
	name: z.string().describe("Display name, up to 120 characters"),
	target_amount: minor("Save Up: the amount to save, above 0"),
	target_date: day.describe("Save Up: the day to reach it by"),
	monthly_planned: minor("The Planned contribution or payment each month"),
	expected_annual_growth_bps: z
		.int()
		.describe("Save Up: expected annual growth, 0 to 10000 basis points"),
	liabilities: z
		.array(
			z.object({
				account_id: id.describe(
					"A credit card, other liability or Loan Account",
				),
				expense_category_id: id
					.nullable()
					.optional()
					.describe("The expense Category that also pays it"),
				apr_basis_points: z.int().nullable().optional(),
				minimum_payment: minor("Due each month, escrow and fees included")
					.nullable()
					.optional(),
				monthly_escrow_fees: minor("Escrow and fees within `minimum_payment`")
					.nullable()
					.optional(),
			}),
		)
		.describe(
			"Pay Down: the accounts to pay down. A field left out of a kept link stays as it is",
		),
};

const createBody = z.discriminatedUnion("kind", [
	z.object({
		kind: z.literal("save_up").default("save_up"),
		name: fields.name,
		target_amount: fields.target_amount,
		target_date: fields.target_date.nullable().optional(),
		monthly_planned: fields.monthly_planned.optional(),
		expected_annual_growth_bps: fields.expected_annual_growth_bps
			.nullable()
			.optional(),
	}),
	// Strict, so a Pay Down Goal refuses a target instead of dropping it.
	z.strictObject({
		kind: z.literal("pay_down"),
		name: fields.name,
		monthly_planned: fields.monthly_planned
			.optional()
			.describe("Defaults to the liabilities' combined minimum payments"),
		liabilities: fields.liabilities,
	}),
]);

const updateBody = z
	.object({
		name: fields.name.optional(),
		target_amount: fields.target_amount.optional(),
		target_date: fields.target_date.nullable().optional(),
		monthly_planned: fields.monthly_planned.optional(),
		expected_annual_growth_bps: fields.expected_annual_growth_bps
			.nullable()
			.optional(),
		liabilities: fields.liabilities.optional(),
		is_completed: z.boolean().optional(),
		is_archived: z.boolean().optional(),
	})
	.refine(
		(body) => Object.keys(body).length > 0,
		"Send at least one field to change",
	);

/**
 * The service's input for a request body. Fields left out are omitted, not
 * `undefined`: the Pay Down schemas refuse any key they don't know.
 */
function toGoalInput(body: z.output<typeof updateBody> & { kind?: string }) {
	const input = {
		kind: body.kind,
		name: body.name,
		targetAmount: body.target_amount,
		targetDate: body.target_date,
		monthlyPlanned: body.monthly_planned,
		expectedAnnualGrowthBps: body.expected_annual_growth_bps,
		liabilities: body.liabilities?.map(
			(link): LiabilityLinkInput => ({
				accountId: link.account_id,
				expenseCategoryId: link.expense_category_id,
				aprBasisPoints: link.apr_basis_points,
				minimumPayment: link.minimum_payment,
				monthlyEscrowFees: link.monthly_escrow_fees,
			}),
		),
		isCompleted: body.is_completed,
		isArchived: body.is_archived,
	};
	return Object.fromEntries(
		Object.entries(input).filter(([, value]) => value !== undefined),
	);
}

const goalIdParams = z.object({
	budgetId: z.string().min(1),
	goalId: z.string().min(1),
});

const ZERO_BASED_REFUSAL =
	"The Budget is in Zero-Based Mode, which has no Goals";

export const listGoals = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/goals",
		operationId: "listGoals",
		summary: "List Goals",
		description:
			"Forecast Budgets only; a Zero-Based Budget answers 422. Archived Goals are included. Supports Delta Sync with `since_revision`: changing a Goal's Fund Allocations or liability links also counts as a change to it. Projections, balances, allocation amounts, conflicts and account details, a Loan Account's or credit card's terms included, are computed, so a change to a transaction, account or Planned amount alone doesn't make a Goal reappear; read the list in full for those.",
		tag: "Goals",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1GoalSchema),
		errors: { ...DELTA_SYNC_ERRORS, 422: ZERO_BASED_REFUSAL },
	},
	async ({ db, budget, query }) => {
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"goal",
			query.since_revision,
		);
		const { goals } = await new GoalService(db).loadAll(budget.id, {
			changedSince: query.since_revision,
		});
		const currency = budgetCurrency(db, budget.id);
		return {
			data: goals.map((goal) => toApiGoal(currency, goal)),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createGoal = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/goals",
		operationId: "createGoal",
		summary: "Create a Goal",
		description:
			"Forecast Budgets only; a Zero-Based Budget answers 422 and nothing changes. `kind` defaults to `save_up`, which needs `target_amount`; `pay_down` needs `liabilities`.",
		tag: "Goals",
		access: "write",
		successStatus: 201,
		body: createBody,
		response: dataEnvelope(apiV1GoalSchema),
		errors: {
			404: "A liability account or expense Category doesn't exist in this Budget",
			422: `${ZERO_BASED_REFUSAL}, or the Pay Down plan isn't allowed (such as a payment below the minimum)`,
		},
	},
	({ db, budget, body }) => {
		const created = new GoalService(db).create(
			budget.id,
			toGoalInput(body) as CreateGoalInput,
			budget.role,
		);
		return { data: toApiGoal(budgetCurrency(db, budget.id), created) };
	},
);

export const updateGoal = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/goals/{goalId}",
		operationId: "updateGoal",
		summary: "Update a Goal",
		description:
			"Forecast Budgets only. Send only the fields to change; `null` clears `target_date` or `expected_annual_growth_bps`. A Goal's `kind` never changes. A Pay Down Goal answers 400 to the Save Up fields, and its `liabilities`, when sent, replace the linked accounts. A Save Up Goal ignores `liabilities`.",
		tag: "Goals",
		access: "write",
		params: goalIdParams,
		body: updateBody,
		response: dataEnvelope(apiV1GoalSchema),
		errors: {
			404: "The Goal, a liability account or an expense Category doesn't exist in this Budget",
			422: `${ZERO_BASED_REFUSAL}, or the Pay Down plan isn't allowed (such as a payment below the minimum)`,
		},
	},
	({ db, budget, params, body }) => {
		const updated = new GoalService(db).update(
			budget.id,
			params.goalId,
			toGoalInput(body) as UpdateGoalInput,
			budget.role,
		);
		return { data: toApiGoal(budgetCurrency(db, budget.id), updated) };
	},
);
