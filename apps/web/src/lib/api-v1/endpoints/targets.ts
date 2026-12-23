import { z } from "zod";
import {
	TARGET_CADENCES,
	TARGET_INTERVAL_UNITS,
	TARGET_ROLLOVER_BEHAVIORS,
} from "@/lib/contracts/common";
import {
	type TargetDto,
	type UpsertTargetInput,
	upsertTargetInput,
} from "@/lib/contracts/planning";
import { TargetService } from "@/lib/services/target-service";
import { apiV1Component } from "../components";
import {
	DELTA_SYNC_ERRORS,
	deltaSyncEnvelope,
	deltaSyncQuery,
	readDeltaSyncWindow,
} from "../delta-sync";
import {
	ApiV1Error,
	changesSomething,
	dataEnvelope,
	defineBudgetEndpoint,
} from "../endpoint";
import {
	budgetCurrency,
	currencyFields,
	calendarDay as day,
	minorAmount as minor,
} from "../schemas";

const id = z.string().min(1);

export const apiV1TargetSchema = apiV1Component(
	"Target",
	z
		.object({
			id: z.string(),
			category_id: z.string(),
			cadence: z.enum(TARGET_CADENCES),
			rollover_behavior: z
				.enum(TARGET_ROLLOVER_BEHAVIORS)
				.describe(
					"`set_aside`, `refill_up_to` or `have_balance`; `cc_payoff_by_date` on a Credit Card Payment Category",
				),
			amount: minor("The amount to fund each cycle; 0 on a payoff Target"),
			day_of_week: z
				.int()
				.nullable()
				.describe("Weekly: 0 for Sunday through 6 for Saturday"),
			day_of_month: z.int().nullable().describe("Monthly: the due day"),
			interval_count: z
				.int()
				.nullable()
				.describe("Custom: repeats every this many `interval_unit`"),
			interval_unit: z.enum(TARGET_INTERVAL_UNITS).nullable(),
			target_date: z
				.string()
				.nullable()
				.describe("Yearly, Custom and payoff: the due day, YYYY-MM-DD"),
			start_month: z
				.string()
				.nullable()
				.describe("Yearly and Custom: the first month funding counts, YYYY-MM"),
			next_reset_date: z
				.string()
				.nullable()
				.describe("Yearly and repeating Custom: when the cycle next resets"),
			...currencyFields,
		})
		.describe("A funding rule on a Category in a Zero-Based Budget"),
);

function toApiTargets(
	currency: ReturnType<typeof budgetCurrency>,
	rows: readonly TargetDto[],
): z.input<typeof apiV1TargetSchema>[] {
	return rows.map((row) => ({
		id: row.id,
		category_id: row.categoryId,
		cadence: row.cadence,
		rollover_behavior: row.rolloverBehavior,
		amount: row.amount,
		day_of_week: row.dayOfWeek,
		day_of_month: row.dayOfMonth,
		interval_count: row.intervalCount,
		interval_unit: row.intervalUnit,
		target_date: row.targetDate,
		start_month: row.startMonth,
		next_reset_date: row.nextResetDate,
		...currency,
	}));
}

const definitionFields = {
	cadence: z.enum(TARGET_CADENCES),
	rollover_behavior: z.enum(TARGET_ROLLOVER_BEHAVIORS),
	amount: z.int().nonnegative(),
	day_of_week: z.int().describe("Weekly: 0 for Sunday through 6 for Saturday"),
	day_of_month: z.int().describe("Monthly: the due day"),
	interval_count: z
		.int()
		.describe("Custom: repeats every this many `interval_unit`"),
	interval_unit: z.enum(TARGET_INTERVAL_UNITS),
	target_date: day.describe("Yearly, Custom and payoff: the due day"),
	start_month: z
		.string()
		.describe(
			"Yearly and Custom: the first month funding counts, YYYY-MM. Defaults to the current month",
		),
};

type DefinitionFields = {
	[Key in keyof typeof definitionFields]?: z.output<
		(typeof definitionFields)[Key]
	> | null;
};

const createBody = z.object({
	category_id: id.describe("The Category the Target funds"),
	cadence: definitionFields.cadence,
	rollover_behavior: definitionFields.rollover_behavior,
	amount: definitionFields.amount.optional(),
	day_of_week: definitionFields.day_of_week.optional(),
	day_of_month: definitionFields.day_of_month.nullable().optional(),
	interval_count: definitionFields.interval_count.nullable().optional(),
	interval_unit: definitionFields.interval_unit.nullable().optional(),
	target_date: definitionFields.target_date.optional(),
	start_month: definitionFields.start_month.optional(),
});

const updateBody = z
	.object({
		cadence: definitionFields.cadence.optional(),
		rollover_behavior: definitionFields.rollover_behavior.optional(),
		amount: definitionFields.amount.optional(),
		day_of_week: definitionFields.day_of_week.nullable().optional(),
		day_of_month: definitionFields.day_of_month.nullable().optional(),
		interval_count: definitionFields.interval_count.nullable().optional(),
		interval_unit: definitionFields.interval_unit.nullable().optional(),
		target_date: definitionFields.target_date.nullable().optional(),
		start_month: definitionFields.start_month.nullable().optional(),
	})
	.refine(...changesSomething());

const targetIdParams = z.object({
	budgetId: z.string().min(1),
	targetId: z.string().min(1),
});

/** The service's input for a definition; 400 when its cadence rules refuse it. */
function toTargetInput(fields: DefinitionFields): UpsertTargetInput {
	const parsed = upsertTargetInput.safeParse({
		cadence: fields.cadence ?? undefined,
		rolloverBehavior: fields.rollover_behavior ?? undefined,
		amount: fields.amount ?? undefined,
		dayOfWeek: fields.day_of_week ?? undefined,
		dayOfMonth: fields.day_of_month ?? undefined,
		intervalCount: fields.interval_count ?? undefined,
		intervalUnit: fields.interval_unit ?? undefined,
		targetDate: fields.target_date ?? undefined,
		startMonth: fields.start_month ?? undefined,
	});
	if (!parsed.success) {
		const issue = parsed.error.issues.at(0);
		throw new ApiV1Error(
			400,
			"invalid_request",
			`body: not a valid Target for this cadence${issue?.path.length ? ` (${issue.path.join(".")}: ${issue.message})` : ""}`,
		);
	}
	return parsed.data;
}

const TARGET_ERRORS = {
	400: "The fields don't make a valid Target for its cadence",
	404: "The Category or Target doesn't exist in this Budget",
	422: "The Budget is in Forecast Mode, a payoff Target is not on a Credit Card Payment Category, or a loan paired with the Category doesn't allow the Target",
} as const;

export const listTargets = defineBudgetEndpoint(
	{
		method: "GET",
		path: "/budgets/{budgetId}/targets",
		operationId: "listTargets",
		summary: "List Targets",
		description:
			"Zero-Based Budgets only; a Forecast Budget answers 422. Supports Delta Sync with `since_revision`: snoozing a Target for a month also counts as a change to it.",
		tag: "Targets",
		access: "read",
		query: z.object(deltaSyncQuery),
		response: deltaSyncEnvelope(apiV1TargetSchema),
		errors: { ...DELTA_SYNC_ERRORS, 422: "The Budget is in Forecast Mode" },
	},
	({ db, budget, query }) => {
		const targets = new TargetService(db).listZeroBased(
			budget.id,
			query.since_revision,
		);
		const window = readDeltaSyncWindow(
			db,
			budget.id,
			"target",
			query.since_revision,
		);
		return {
			data: toApiTargets(budgetCurrency(db, budget.id), targets),
			deleted_ids: window.deletedIds,
			revision: window.revision,
		};
	},
);

export const createTarget = defineBudgetEndpoint(
	{
		method: "POST",
		path: "/budgets/{budgetId}/targets",
		operationId: "createTarget",
		summary: "Create a Target",
		description:
			"Zero-Based Budgets only; a Forecast Budget answers 422 and nothing changes. A Category has at most one Target. Each `cadence` takes its own fields: `weekly` needs `day_of_week`; `yearly` and `custom` need `target_date`; `custom` may repeat with `interval_count` and `interval_unit`.",
		tag: "Targets",
		access: "write",
		successStatus: 201,
		body: createBody,
		response: dataEnvelope(apiV1TargetSchema),
		errors: {
			...TARGET_ERRORS,
			409: "The Category already has a Target; update it instead",
		},
	},
	({ db, budget, body }) => {
		const created = new TargetService(db).create(
			budget.id,
			body.category_id,
			() => toTargetInput(body),
			budget.role,
		);
		return { data: toApiTargets(budgetCurrency(db, budget.id), [created])[0] };
	},
);

export const updateTarget = defineBudgetEndpoint(
	{
		method: "PATCH",
		path: "/budgets/{budgetId}/targets/{targetId}",
		operationId: "updateTarget",
		summary: "Update a Target",
		description:
			"Zero-Based Budgets only. Send only the fields to change; `null` clears an optional one, and clearing `start_month` restarts it at the current month. The result must be a valid Target for its cadence. While a loan is paired with the Category, its Target must stay a monthly `set_aside` one of at least the loan's minimum payment, due on the loan's payment day.",
		tag: "Targets",
		access: "write",
		params: targetIdParams,
		body: updateBody,
		response: dataEnvelope(apiV1TargetSchema),
		errors: TARGET_ERRORS,
	},
	({ db, budget, params, body }) => {
		const updated = new TargetService(db).update(
			budget.id,
			params.targetId,
			(current) =>
				toTargetInput(
					mergeDefinition(
						{
							cadence: current.cadence,
							rollover_behavior: current.rolloverBehavior,
							amount: current.amount,
							day_of_week: current.dayOfWeek,
							day_of_month: current.dayOfMonth,
							interval_count: current.intervalCount,
							interval_unit: current.intervalUnit,
							target_date: current.targetDate,
							start_month: current.startMonth,
						},
						body,
					),
				),
			budget.role,
		);
		return { data: toApiTargets(budgetCurrency(db, budget.id), [updated])[0] };
	},
);

/** `patch` laid over `current`: a field left out stays, `null` clears it. */
function mergeDefinition(
	current: DefinitionFields,
	patch: DefinitionFields,
): DefinitionFields {
	return {
		...current,
		...Object.fromEntries(
			Object.entries(patch).filter(([, value]) => value !== undefined),
		),
	};
}
