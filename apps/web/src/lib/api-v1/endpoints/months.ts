import { z } from "zod";
import {
	FORECAST_LAYOUTS,
	isValidMonth,
	type Month,
} from "@/lib/contracts/common";
import {
	type ForecastPlanTarget,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { BudgetGridService } from "@/lib/services/budget-grid-service";
import { BudgetService } from "@/lib/services/budget-service";
import type { ForecastPlanEntryRef } from "@/lib/services/forecast-plan-store";
import { ForecastPlanningService } from "@/lib/services/forecast-planning-service";
import type { LedgerDb } from "@/lib/services/payee-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import { ApiV1Error, defineBudgetEndpoint } from "../endpoint";
import {
	budgetCurrency,
	currencyFields,
	minorAmount as minor,
} from "../schemas";

const id = z.string().min(1);

/** The most rows one PATCH can change (ADR-0008 batch bound). */
const MAX_CHANGES = 500;

const monthParams = z.object({
	budgetId: z.string().min(1),
	month: z
		.string()
		.refine(isValidMonth, "Expected a month, YYYY-MM")
		.describe("A budget month, YYYY-MM"),
});

const planTarget = z
	.discriminatedUnion("kind", [
		z.object({ kind: z.literal("category"), category_id: id }),
		z.object({ kind: z.literal("category_group"), group_id: id }),
		z.object({ kind: z.literal("flex_budget") }),
	])
	.describe(
		"What a Planned amount is for: an income or expense Category, an expense Category Group (Group-Level Budgeting), or the Flex Budget (Flex Layout)",
	);

type ApiPlanTarget = z.output<typeof planTarget>;

function toPlanTarget(target: ForecastPlanTarget): ApiPlanTarget {
	switch (target.kind) {
		case "category":
			return { kind: "category", category_id: target.categoryId };
		case "category_group":
			return { kind: "category_group", group_id: target.groupId };
		case "flex_budget":
			return { kind: "flex_budget" };
	}
}

function fromPlanTarget(target: ApiPlanTarget): ForecastPlanTarget {
	switch (target.kind) {
		case "category":
			return { kind: "category", categoryId: target.category_id };
		case "category_group":
			return { kind: "category_group", groupId: target.group_id };
		case "flex_budget":
			return { kind: "flex_budget" };
	}
}

export const apiV1ZeroBasedMonthSchema = apiV1Component(
	"ZeroBasedMonth",
	z
		.object({
			mode: z.literal("zero_based"),
			month: z.string().describe("A budget month, YYYY-MM"),
			ready_to_assign: minor("Ready to Assign"),
			categories: z
				.array(
					z.object({
						id: z
							.string()
							.nullable()
							.describe(
								"The stored assignment's id, as listed in `deleted_ids` once it is deleted; null for a Category never assigned in any month",
							),
						category_id: z.string(),
						assigned: minor("Assigned this month"),
						activity: minor("Activity this month"),
						available: minor("Available at the end of the month"),
					}),
				)
				.describe(
					"Every Category, or with `since_revision` those whose Assigned changed after it",
				),
			...currencyFields,
		})
		.describe("A month of a Zero-Based Budget"),
);

export const apiV1ForecastMonthSchema = apiV1Component(
	"ForecastMonth",
	z
		.object({
			mode: z.literal("forecast"),
			month: z.string().describe("A budget month, YYYY-MM"),
			layout: z.enum(FORECAST_LAYOUTS).describe("The active Forecast Layout"),
			expected_income: minor("Expected Income"),
			planned_expenses: minor("Planned expenses"),
			left_to_budget: minor("Left to Budget"),
			rows: z
				.array(
					z.object({
						target: planTarget,
						name: z.string(),
						planned: minor("Planned"),
						actual: minor("Actual"),
						rollover_carry: minor(
							"The balance carried in from last month; 0 without Rollover",
						),
						remaining: minor("Remaining"),
						plan_entry_ids: z
							.array(z.string())
							.describe(
								"Ids of the stored Planned entries behind the row, as listed in `deleted_ids` once one is deleted",
							),
					}),
				)
				.describe(
					"The month's planned rows of the active layout, plus hidden rows with Planned or Actual. With `since_revision`, only rows whose Planned entries changed after it",
				),
			...currencyFields,
		})
		.describe("A month of a Forecast Budget"),
);

const monthResponse = z.object({
	data: z.discriminatedUnion("mode", [
		apiV1ZeroBasedMonthSchema,
		apiV1ForecastMonthSchema,
	]),
	deleted_ids: z
		.array(z.string())
		.describe(
			"Ids of assignments (Zero-Based) or Planned entries (Forecast) deleted after `since_revision`; always empty without it",
		),
	revision: z
		.int()
		.min(0)
		.describe(
			"The Budget's current revision: pass it as `since_revision` next time",
		),
});

function readMonth(
	db: LedgerDb,
	budgetId: string,
	month: Month,
	sinceRevision: number | undefined,
): z.input<typeof monthResponse> {
	const mode = new BudgetService(db).getById(budgetId)?.mode;
	if (!mode) throw new ApiV1Error(404, "not_found", "Budget not found");
	const currency = budgetCurrency(db, budgetId);
	const changedAfter = (revision: number) =>
		sinceRevision === undefined || revision > sinceRevision;

	if (mode === "zero_based") {
		const window = readDeltaSyncWindow(
			db,
			budgetId,
			"monthly_budget",
			sinceRevision,
		);
		const grid = new BudgetGridService(db);
		const stored = new Map(
			grid.listAssignments(budgetId, month).map((row) => [row.categoryId, row]),
		);
		const data = grid.getGridData(budgetId, month);
		return {
			data: {
				mode,
				month,
				ready_to_assign: data.readyToAssign,
				categories: data.groups
					.flatMap((group) => group.categories)
					.flatMap((category) => {
						const row = stored.get(category.id);
						if (sinceRevision !== undefined && !row) return [];
						if (row && !changedAfter(row.updatedRevision)) return [];
						return [
							{
								id: row?.id ?? null,
								category_id: category.id,
								assigned: category.assigned,
								activity: category.activity,
								available: category.available,
							},
						];
					}),
				...currency,
			},
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	}

	const window = readDeltaSyncWindow(
		db,
		budgetId,
		"forecast_plan_entry",
		sinceRevision,
	);
	const forecast = new ForecastPlanningService(db);
	const summary = forecast.getMonth(budgetId, month);
	const entries = new Map<string, ForecastPlanEntryRef[]>();
	for (const entry of forecast.listPlanEntries(budgetId)) {
		const own = entries.get(entry.targetKey) ?? [];
		own.push(entry);
		entries.set(entry.targetKey, own);
	}
	return {
		data: {
			mode,
			month,
			layout: summary.layout,
			expected_income: summary.totals.expectedIncome,
			planned_expenses: summary.totals.plannedExpenses,
			left_to_budget: summary.totals.leftToBudget,
			rows: [...summary.rows, ...summary.hiddenActiveCategories].flatMap(
				(row) => {
					const own = entries.get(forecastPlanTargetKey(row.target)) ?? [];
					if (
						sinceRevision !== undefined &&
						!own.some((entry) => changedAfter(entry.updatedRevision))
					) {
						return [];
					}
					return [
						{
							target: toPlanTarget(row.target),
							name: row.name,
							planned: row.planned,
							actual: row.actual,
							rollover_carry: row.rolloverCarry,
							remaining: row.remaining,
							plan_entry_ids: own.map((entry) => entry.id),
						},
					];
				},
			),
			...currency,
		},
		deleted_ids: window.deletedIds,
		revision: window.revision,
	};
}

export const getMonth = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/months/{month}",
		operationId: "getMonth",
		summary: "Get a budget month",
		description:
			"The month as the Budget's mode plans it: `zero_based` returns Assigned, Activity and Available per Category with Ready to Assign; `forecast` returns Planned, Actual and Remaining per planned row with Left to Budget. Supports Delta Sync with `since_revision` over the stored Assigned amounts or Planned entries. Activity, Actual and balances are computed, so a transaction alone doesn't make a row reappear; read the month in full for those.",
		tag: "Months",
		access: "read",
		params: monthParams,
		query: z.object(deltaSyncQuery),
		response: monthResponse,
		errors: DELTA_SYNC_ERRORS,
	},
	({ db, budget, params, query }) =>
		readMonth(db, budget.id, params.month, query.since_revision),
);

const patchBody = z
	.object({
		assignments: z
			.array(
				z.object({
					category_id: id,
					assigned: minor("The amount to assign to the Category this month"),
				}),
			)
			.min(1)
			.max(MAX_CHANGES)
			.optional()
			.describe(
				"Zero-Based Budgets only. Sets each Category's Assigned for the month; the changes are one Recent Moves entry attributed to the token's owner and this token",
			),
		planned: z
			.array(
				z.object({
					target: planTarget,
					amount: z
						.int()
						.nonnegative()
						.describe(
							"Planned, an integer in minor units of the Budget currency",
						),
					apply_to_future: z
						.boolean()
						.optional()
						.describe(
							"Also plans every later month, replacing their custom values. Defaults to false",
						),
				}),
			)
			.min(1)
			.max(MAX_CHANGES)
			.optional()
			.describe("Forecast Budgets only. Sets Planned for the month"),
	})
	.refine((body) => body.assignments || body.planned, {
		message: "send `assignments` (Zero-Based) or `planned` (Forecast)",
	});

export const updateMonth = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/months/{month}",
		operationId: "updateMonth",
		summary: "Assign or plan a budget month",
		description:
			"Zero-Based Budgets take `assignments`; Forecast Budgets take `planned`. A field of the other mode answers 422 and nothing changes. All changes apply together or not at all. Answers with the month as `GET` does.",
		tag: "Months",
		access: "write",
		params: monthParams,
		body: patchBody,
		response: monthResponse,
		errors: {
			404: "A Category, Category Group or Flex Budget named doesn't exist in this Budget",
			422: "The body has a field for the other Budget Mode, or breaks a planning rule, such as a Planned amount on a credit card payment Category",
		},
	},
	({ db, budget, token, params, body }) => {
		const mode = new BudgetService(db).getById(budget.id)?.mode;
		if (mode === "zero_based") {
			if (body.planned) {
				throw new ApiV1Error(
					422,
					"unprocessable_entity",
					"`planned` is for Forecast Budgets; this Budget is Zero-Based, so use `assignments`",
				);
			}
			new BudgetGridService(db).setAssignments(
				budget.id,
				params.month,
				(body.assignments ?? []).map((change) => ({
					categoryId: change.category_id,
					assigned: change.assigned,
				})),
				token.userId,
				{ tokenId: token.tokenId, tokenName: token.tokenName },
			);
		} else if (mode === "forecast") {
			if (body.assignments) {
				throw new ApiV1Error(
					422,
					"unprocessable_entity",
					"`assignments` is for Zero-Based Budgets; this Budget is in Forecast Mode, so use `planned`",
				);
			}
			const planned = body.planned ?? [];
			const keys = planned.map((change) =>
				forecastPlanTargetKey(fromPlanTarget(change.target)),
			);
			if (new Set(keys).size !== keys.length) {
				throw new ApiV1Error(
					400,
					"invalid_request",
					"body.planned: each target can appear once",
				);
			}
			new ForecastPlanningService(db).setPlannedBatch(
				budget.id,
				planned.map((change) => ({
					target: fromPlanTarget(change.target),
					month: params.month,
					amount: change.amount,
					applyToFuture: change.apply_to_future,
				})),
				budget.role,
			);
		} else {
			throw new ApiV1Error(404, "not_found", "Budget not found");
		}
		return readMonth(db, budget.id, params.month, undefined);
	},
);
