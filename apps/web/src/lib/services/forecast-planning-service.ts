import { asc, eq } from "drizzle-orm";
import { category, categoryGroup } from "@/db/schema";
import {
	addMonths,
	type BudgetRole,
	type ForecastLayout,
	type Month,
	monthRange,
} from "@/lib/contracts/common";
import {
	canHoldForecastPlanned,
	type ForecastMonthRow,
	type ForecastMonthSummary,
	type ForecastPlannedPreview,
	type ForecastPlannedResult,
	type ForecastQuickFillInput,
	type ForecastQuickFillResult,
	type ForecastStructure,
	type ForecastStructureGroup,
	type ForecastYearlyCalendar,
	forecastPlanTargetKey,
	type SetForecastPlannedInput,
} from "@/lib/contracts/forecast";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import { buildForecastCalendar } from "@/lib/planning/forecast-calendar";
import {
	buildForecastRows,
	computeForecastMonths,
	type ForecastEngineCategory,
	type ForecastEngineGroup,
	type ForecastMonthsInput,
} from "@/lib/planning/forecast-month-engine";
import type { ForecastPlannedChange } from "@/lib/planning/forecast-plan-series";
import {
	type ForecastQuickFillPlan,
	planForecastQuickFill,
	QUICK_FILL_AVERAGE_MONTHS,
} from "@/lib/planning/forecast-quick-fill";
import { rolloverSeriesStart } from "@/lib/planning/forecast-rollover";
import { getTodayInTimezone } from "@/lib/planning/occurrences";
import { computeForecastActuals } from "./forecast-actual-service";
import {
	requireFlexBudgetInFlexLayout,
	requireForecastCategory,
	requireForecastExpenseGroup,
	requireForecastPlanning,
	requireForecastTargetInStructure,
} from "./forecast-guards";
import {
	applyForecastPlannedChange,
	type ForecastPlanEntryRef,
	loadForecastPlanEntries,
	loadForecastPlanEntryRefs,
	loadPlannedResolver,
	planForecastPlannedEdit,
} from "./forecast-plan-store";
import { loadRolloverSettings } from "./forecast-rollover-settings";
import { loadRolloverAdjustments } from "./forecast-rollover-store";
import { sumActiveGoalMonthlyPlanned } from "./goal-service";
import type { LedgerQueryDb } from "./ledger-line-items";
import { type DbExecutor, ServiceError } from "./payee-service";
import {
	loadScheduledCategoryLines,
	scheduledCategoryNetInMonth,
} from "./scheduled-outflow-projections";

/** Category Groups and Categories of a budget in display order. */
export function loadForecastStructure(
	db: DbExecutor,
	budgetId: string,
): { groups: ForecastEngineGroup[]; categories: ForecastEngineCategory[] } {
	const groups = db
		.select({
			id: categoryGroup.id,
			name: categoryGroup.name,
			kind: categoryGroup.kind,
			isHidden: categoryGroup.isHidden,
			budgetingScope: categoryGroup.budgetingScope,
			flexBucket: categoryGroup.flexBucket,
		})
		.from(categoryGroup)
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(categoryGroup.sortOrder), asc(categoryGroup.id))
		.all();
	const categories = db
		.select({
			id: category.id,
			groupId: category.groupId,
			name: category.name,
			isHidden: category.isHidden,
			flexBucket: category.flexBucket,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(category.sortOrder), asc(category.id))
		.all();
	return { groups, categories };
}

/**
 * The month engine's input for contiguous months of the Forecast in `layout`,
 * from `firstMonth` through `lastMonth`: Actual back to the earliest Rollover
 * start that the range depends on, and every Move and Reset Rollover.
 */
export function loadForecastMonthsInput(
	db: DbExecutor,
	budgetId: string,
	layout: ForecastLayout,
	firstMonth: Month,
	lastMonth: Month,
): ForecastMonthsInput {
	const rolloverSettings = loadRolloverSettings(db, budgetId);
	return {
		months: monthRange(firstMonth, lastMonth),
		layout,
		...loadForecastStructure(db, budgetId),
		planned: loadPlannedResolver(db, budgetId),
		actuals: computeForecastActuals(
			db,
			budgetId,
			rolloverSeriesStart(rolloverSettings.values(), firstMonth),
			lastMonth,
		),
		rollover: {
			settings: rolloverSettings,
			adjustments: loadRolloverAdjustments(db, budgetId),
		},
		plannedGoals: sumActiveGoalMonthlyPlanned(db, budgetId),
	};
}

/**
 * Contiguous months of the Forecast in `layout`, from `firstMonth` through
 * `lastMonth`, without guards. Callers own the Forecast planning guard.
 */
export function computeForecastMonthRange(
	db: DbExecutor,
	budgetId: string,
	layout: ForecastLayout,
	firstMonth: Month,
	lastMonth: Month,
): ForecastMonthSummary[] {
	return computeForecastMonths(
		loadForecastMonthsInput(db, budgetId, layout, firstMonth, lastMonth),
	);
}

/**
 * One month of the Forecast in `layout`, without guards. Callers own the
 * Forecast planning guard.
 */
export function computeForecastMonth(
	db: DbExecutor,
	budgetId: string,
	layout: ForecastLayout,
	month: Month,
): ForecastMonthSummary {
	const [summary] = computeForecastMonthRange(
		db,
		budgetId,
		layout,
		month,
		month,
	);
	return summary;
}

/** Forecast Mode planning: Planned writes and the month summary query. */
export class ForecastPlanningService {
	constructor(private readonly db: LedgerQueryDb) {}

	getMonth(budgetId: string, month: Month): ForecastMonthSummary {
		const { forecastLayout } = requireForecastPlanning(this.db, budgetId, {
			read: true,
		});
		return computeForecastMonth(this.db, budgetId, forecastLayout, month);
	}

	/**
	 * Budget structure metadata for the Forecast UI: currency, timezone, today's
	 * date, planning Category Groups and Categories, Rollover settings, and (when
	 * `month` is passed) the Flex-bucket expense rows rolled into Flex Budget.
	 */
	getStructure(
		budgetId: string,
		month?: Month,
		now = new Date(),
	): ForecastStructure {
		const { currency, timezone } = requireForecastPlanning(this.db, budgetId, {
			read: true,
		});
		const structure = loadForecastStructure(this.db, budgetId);
		const groups: ForecastStructureGroup[] = structure.groups.flatMap(
			(group) => {
				if (!canHoldForecastPlanned(group.kind)) return [];
				return [
					{
						id: group.id,
						name: group.name,
						kind: group.kind,
						isHidden: group.isHidden,
						budgetingScope: group.budgetingScope,
						flexBucket: group.flexBucket,
						categories: structure.categories.filter(
							(cat) => cat.groupId === group.id,
						),
					},
				];
			},
		);
		const rolloverSettings = Object.fromEntries(
			loadRolloverSettings(this.db, budgetId),
		);
		const categoryMonth =
			month === undefined
				? undefined
				: computeForecastMonth(this.db, budgetId, "category", month);
		const isFlexExpenseRow = (row: ForecastMonthRow) =>
			row.groupKind === "expense" && row.flexBucket === "flex";
		const flexRows = categoryMonth?.rows.filter(isFlexExpenseRow);
		const hiddenFlexRows = categoryMonth?.hiddenActiveCategories.filter(
			(row) => isFlexExpenseRow(row) && row.actual !== 0,
		);
		return {
			currency,
			timezone,
			today: getTodayInTimezone(timezone, now),
			groups,
			rolloverSettings,
			...(flexRows !== undefined && { flexRows }),
			...(hiddenFlexRows !== undefined && { hiddenFlexRows }),
		};
	}

	/**
	 * The Yearly Budget Calendar for `year` in the active Forecast Layout:
	 * January through December computed in one pass of the month query's
	 * range calculation, so every month equals the month query. `now` pins the
	 * current month (budget timezone) for `annualProjectedActual`.
	 *
	 * Known gap: in Flex Layout the calendar's `hiddenActiveCategories` lists
	 * only what the Flex Layout month query reports, so a hidden Flex-bucket
	 * category with Actual is not added back as it is in the monthly view
	 * (`ForecastStructure.hiddenFlexRows`); it appears in the Category Layout
	 * calendar footer only.
	 */
	getYearlyCalendar(
		budgetId: string,
		year: number,
		now = new Date(),
	): ForecastYearlyCalendar {
		const { forecastLayout, timezone } = requireForecastPlanning(
			this.db,
			budgetId,
			{ read: true },
		);
		const yyyy = String(year).padStart(4, "0");
		const structure = loadForecastStructure(this.db, budgetId);
		return buildForecastCalendar({
			year,
			currentMonth: currentBudgetMonth(timezone, now),
			summaries: computeForecastMonthRange(
				this.db,
				budgetId,
				forecastLayout,
				`${yyyy}-01`,
				`${yyyy}-12`,
			),
			rowOrder: buildForecastRows(
				forecastLayout,
				structure.groups,
				structure.categories,
			).map((row) => row.target),
		});
	}

	/**
	 * What a Planned edit would overwrite, without saving: with
	 * `applyToFuture`, the later custom months and later effective-from values
	 * the apply would replace. Same guards as the write.
	 */
	previewPlanned(
		budgetId: string,
		input: SetForecastPlannedInput,
		actorRole: BudgetRole,
	): ForecastPlannedPreview {
		return this.db.transaction((tx) => {
			const { overwrittenMonths } = planPlannedEdit(
				tx,
				budgetId,
				input,
				actorRole,
			);
			return { overwrittenMonths };
		});
	}

	/**
	 * Sets Planned for a single month, or with `applyToFuture` from `month`
	 * onward indefinitely, replacing every later custom value.
	 */
	setPlanned(
		budgetId: string,
		input: SetForecastPlannedInput,
		actorRole: BudgetRole,
	): ForecastPlannedResult {
		return this.db.transaction((tx) => {
			const change = planPlannedEdit(tx, budgetId, input, actorRole);
			applyForecastPlannedChange(tx, budgetId, input.target, change);
			return {
				target: input.target,
				month: input.month,
				planned: input.amount,
				applyToFuture: input.applyToFuture ?? false,
				overwrittenMonths: change.overwrittenMonths,
			};
		});
	}

	/**
	 * Sets Planned for several targets in one transaction, in order: a refusal
	 * on any edit applies none. 400 when a target appears twice.
	 */
	setPlannedBatch(
		budgetId: string,
		inputs: readonly SetForecastPlannedInput[],
		actorRole: BudgetRole,
	): void {
		const keys = new Set(
			inputs.map((input) => forecastPlanTargetKey(input.target)),
		);
		if (keys.size !== inputs.length) {
			throw new ServiceError(400, "Each target can appear once");
		}
		this.db.transaction((tx) => {
			requireForecastPlanning(tx, budgetId, { writeAs: actorRole });
			for (const input of inputs) {
				const change = planPlannedEdit(tx, budgetId, input, actorRole);
				applyForecastPlannedChange(tx, budgetId, input.target, change);
			}
		});
	}

	/**
	 * The stored Planned entries of a budget, each with its target and the
	 * **Budget Revision** it last changed at, so Delta Sync can tell which
	 * planned rows changed.
	 */
	listPlanEntries(budgetId: string): ForecastPlanEntryRef[] {
		return loadForecastPlanEntryRefs(this.db, budgetId);
	}

	/**
	 * The Planned values a Quick-Fill would set, without saving. Same guards
	 * as the write.
	 */
	previewQuickFill(
		budgetId: string,
		input: ForecastQuickFillInput,
		actorRole: BudgetRole,
	): ForecastQuickFillResult {
		return this.db.transaction((tx) =>
			quickFillResult(input, planQuickFill(tx, budgetId, input, actorRole)),
		);
	}

	/**
	 * Fills Planned for one planned row, or every planned row of the active
	 * Forecast Layout, from `source`, saving all rows in one transaction.
	 */
	quickFill(
		budgetId: string,
		input: ForecastQuickFillInput,
		actorRole: BudgetRole,
	): ForecastQuickFillResult {
		return this.db.transaction((tx) => {
			const plan = planQuickFill(tx, budgetId, input, actorRole);
			for (const { row, change } of plan.rows) {
				applyForecastPlannedChange(tx, budgetId, row.target, change);
			}
			return quickFillResult(input, plan);
		});
	}
}

function quickFillResult(
	input: ForecastQuickFillInput,
	plan: ForecastQuickFillPlan,
): ForecastQuickFillResult {
	return {
		month: input.month,
		source: input.source,
		applyToFuture: input.applyToFuture ?? false,
		rows: plan.rows.map(({ row }) => row),
	};
}

/**
 * Guards a Quick-Fill, resolves its rows (the visible planned rows of the
 * active layout, or the one requested), then derives its outcome.
 */
function planQuickFill(
	tx: DbExecutor,
	budgetId: string,
	input: ForecastQuickFillInput,
	actorRole: BudgetRole,
): ForecastQuickFillPlan {
	const { forecastLayout } = requireForecastPlanning(tx, budgetId, {
		writeAs: actorRole,
	});
	const structure = loadForecastStructure(tx, budgetId);
	let rows = buildForecastRows(
		forecastLayout,
		structure.groups,
		structure.categories,
	).filter((row) => !row.isHidden);
	const { target, month } = input;
	if (target) {
		requireForecastTargetInStructure(structure, target);
		const targetKey = forecastPlanTargetKey(target);
		rows = rows.filter(
			(row) => forecastPlanTargetKey(row.target) === targetKey,
		);
		if (rows.length === 0) {
			throw new ServiceError(
				422,
				"Quick-Fill only fills a planned row of the active Forecast Layout",
			);
		}
	}

	const summaries = computeForecastMonthRange(
		tx,
		budgetId,
		forecastLayout,
		addMonths(month, -QUICK_FILL_AVERAGE_MONTHS),
		month,
	);
	const scheduledNet =
		input.source === "scheduled_transactions"
			? scheduledCategoryNetInMonth(
					loadScheduledCategoryLines(tx, budgetId, {
						throughMonth: month,
						includeClosedAccounts: false,
					}),
					month,
				)
			: new Map<string, number>();
	return planForecastQuickFill({
		month,
		source: input.source,
		applyToFuture: input.applyToFuture ?? false,
		rows,
		summaries,
		scheduledNet,
		entries: loadForecastPlanEntries(tx, budgetId),
	});
}

/** Guards and validates a Planned edit, then derives its outcome. */
function planPlannedEdit(
	tx: DbExecutor,
	budgetId: string,
	input: SetForecastPlannedInput,
	actorRole: BudgetRole,
): ForecastPlannedChange {
	const { forecastLayout } = requireForecastPlanning(tx, budgetId, {
		writeAs: actorRole,
	});
	const { target, month, amount } = input;
	const change = { month, amount, applyToFuture: input.applyToFuture ?? false };
	requireFlexBudgetInFlexLayout(
		target,
		forecastLayout,
		"The Flex Budget can only be set in Flex Layout",
	);
	if (target.kind === "category_group") {
		requireForecastExpenseGroup(
			tx,
			budgetId,
			target.groupId,
			"Only expense Category Groups have a group Planned amount",
		);
	}
	if (target.kind === "category") {
		requireForecastCategory(
			tx,
			budgetId,
			target.categoryId,
			canHoldForecastPlanned,
			"Credit card payment Categories have no Planned amount",
		);
	}
	return planForecastPlannedEdit(tx, budgetId, target, change);
}
