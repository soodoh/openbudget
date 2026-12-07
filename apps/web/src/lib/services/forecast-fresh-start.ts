import { and, asc, eq, isNull } from "drizzle-orm";
import { budget, category, categoryGroup, target } from "@/db/schema";
import type { FreshStartInput } from "@/lib/contracts/budget";
import {
	addMonths,
	type FlexBucket,
	type Minor,
	type Month,
} from "@/lib/contracts/common";
import {
	type FlexBucketSuggestion,
	type ForecastPlanTarget,
	type FreshStartRolloverBalance,
	forecastPlanTargetKey,
} from "@/lib/contracts/forecast";
import { requireZeroBasedMode } from "./budget-mode-guard";
import type { FreshStartHookContext, FreshStartHooks } from "./budget-service";
import { requireForecastPlanning } from "./forecast-guards";
import { computeForecastMonth } from "./forecast-planning-service";
import { loadRolloverSettings } from "./forecast-rollover-settings";
import { assignFlexBucket } from "./forecast-settings-service";
import { type DbExecutor, ServiceError } from "./payee-service";
import { loadScheduledCategoryLines } from "./scheduled-outflow-projections";

/**
 * The suggested **Flex Bucket** for every expense Category a Zero-Based →
 * Forecast Fresh Start carries over, in budget order. Fixed: an active monthly
 * Scheduled Transaction outflow. Non-Monthly: a yearly or custom Target, or a
 * Target that keeps a balance. Flex: everything else. Fixed wins over
 * Non-Monthly. 422 unless the budget is in Zero-Based Mode.
 */
export function readFlexBucketSuggestions(
	db: DbExecutor,
	sourceBudgetId: string,
): FlexBucketSuggestion[] {
	requireZeroBasedMode(db, sourceBudgetId, {
		message: "Flex Bucket suggestions are only available in Zero-Based Mode",
		createError: (message, status) => new ServiceError(status, message),
	});
	const monthlyOutflowCategories = new Set(
		loadScheduledCategoryLines(db, sourceBudgetId, {
			includeClosedAccounts: false,
		})
			.filter(
				({ schedule, amount }) =>
					schedule.frequency === "monthly" && amount < 0,
			)
			.map(({ categoryId }) => categoryId),
	);
	return db
		.select({
			categoryId: category.id,
			name: category.name,
			groupName: categoryGroup.name,
			cadence: target.cadence,
			rolloverBehavior: target.rolloverBehavior,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.leftJoin(target, eq(target.categoryId, category.id))
		.where(
			and(
				eq(categoryGroup.budgetId, sourceBudgetId),
				eq(categoryGroup.kind, "expense"),
				isNull(category.linkedAccountId),
			),
		)
		.orderBy(
			asc(categoryGroup.sortOrder),
			asc(categoryGroup.id),
			asc(category.sortOrder),
			asc(category.id),
		)
		.all()
		.map(({ cadence, rolloverBehavior, ...row }) => ({
			...row,
			suggestedBucket: monthlyOutflowCategories.has(row.categoryId)
				? "fixed"
				: cadence === "yearly" ||
						cadence === "custom" ||
						rolloverBehavior === "have_balance"
					? "non_monthly"
					: "flex",
		}));
}

/**
 * Every target whose **Rollover** applies in the source budget's active
 * Forecast Layout and is on, in row order, with its current balance: its
 * Remaining in the month before `startMonth`. These are the rows of a Forecast
 * → Forecast Fresh Start's Rollover balances step. 422 unless the budget is in
 * Forecast Mode.
 */
export function readRolloverStartingBalances(
	db: DbExecutor,
	sourceBudgetId: string,
	startMonth: Month,
): FreshStartRolloverBalance[] {
	const { forecastLayout } = requireForecastPlanning(db, sourceBudgetId, {
		read: true,
	});
	const settings = loadRolloverSettings(db, sourceBudgetId);
	const { rows, hiddenActiveCategories } = computeForecastMonth(
		db,
		sourceBudgetId,
		forecastLayout,
		addMonths(startMonth, -1),
	);
	return [...rows, ...hiddenActiveCategories]
		.filter((row) => settings.get(forecastPlanTargetKey(row.target))?.enabled)
		.map(({ target, name, groupName, remaining }) => ({
			target,
			name,
			groupName,
			currentBalance: remaining,
		}));
}

/** A source target's Rollover columns that a Fresh Start reads. */
interface SourceRollover {
	rolloverEnabled: boolean;
	rolloverConfigured: boolean;
}

/**
 * The new budget's Rollover columns for a carried target: on from the Fresh
 * Start month with the chosen signed balance when the source's is on, off
 * otherwise. Whether it was set explicitly carries over, so Flex Bucket
 * defaults keep applying only to targets nobody configured.
 */
function carriedRollover(
	{ rolloverEnabled, rolloverConfigured }: SourceRollover,
	startMonth: Month,
	startBalance: Minor,
) {
	return {
		rolloverEnabled,
		rolloverConfigured,
		rolloverStartMonth: rolloverEnabled ? startMonth : null,
		rolloverStartBalance: rolloverEnabled ? startBalance : 0,
		rolloverDisabledFromMonth: null,
		rolloverEarlierPeriods: [],
	};
}

/**
 * Copies a Forecast budget's planning settings into its Forecast Fresh Start:
 * the Forecast Layout, each carried group's Budgeting Scope and Flex Bucket,
 * each carried Category's Flex Bucket, and the Rollover of every Category,
 * group, and the Flex Budget, restarted in `startMonth` with the chosen
 * balances (keyed by source `forecastPlanTargetKey`, default 0). Planned
 * values and Rollover history stay in the source budget.
 */
function copyForecastPlanningSettings(
	{
		tx,
		sourceBudgetId,
		targetBudgetId,
		startMonth,
		groupIds,
		categoryIds,
	}: FreshStartHookContext,
	balances: Partial<Record<string, Minor>>,
): void {
	const rollover = (target: ForecastPlanTarget, source: SourceRollover) =>
		carriedRollover(
			source,
			startMonth,
			balances[forecastPlanTargetKey(target)] ?? 0,
		);
	const source = tx
		.select({
			forecastLayout: budget.forecastLayout,
			flexLayoutInitialized: budget.flexLayoutInitialized,
			rolloverEnabled: budget.rolloverEnabled,
			rolloverConfigured: budget.rolloverConfigured,
		})
		.from(budget)
		.where(eq(budget.id, sourceBudgetId))
		.get();
	if (source) {
		const { forecastLayout, flexLayoutInitialized } = source;
		tx.update(budget)
			.set({
				forecastLayout,
				flexLayoutInitialized,
				...rollover({ kind: "flex_budget" }, source),
			})
			.where(eq(budget.id, targetBudgetId))
			.run();
	}
	const groups = tx
		.select({
			id: categoryGroup.id,
			budgetingScope: categoryGroup.budgetingScope,
			flexBucket: categoryGroup.flexBucket,
			rolloverEnabled: categoryGroup.rolloverEnabled,
			rolloverConfigured: categoryGroup.rolloverConfigured,
		})
		.from(categoryGroup)
		.where(eq(categoryGroup.budgetId, sourceBudgetId))
		.all();
	for (const { id, budgetingScope, flexBucket, ...group } of groups) {
		const targetGroupId = groupIds.get(id);
		if (!targetGroupId) continue;
		tx.update(categoryGroup)
			.set({
				budgetingScope,
				flexBucket,
				...rollover({ kind: "category_group", groupId: id }, group),
			})
			.where(eq(categoryGroup.id, targetGroupId))
			.run();
	}
	const categories = tx
		.select({
			id: category.id,
			flexBucket: category.flexBucket,
			rolloverEnabled: category.rolloverEnabled,
			rolloverConfigured: category.rolloverConfigured,
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, sourceBudgetId))
		.all();
	for (const { id, flexBucket, ...cat } of categories) {
		const targetCategoryId = categoryIds.get(id);
		if (!targetCategoryId) continue;
		tx.update(category)
			.set({
				flexBucket,
				...rollover({ kind: "category", categoryId: id }, cat),
			})
			.where(eq(category.id, targetCategoryId))
			.run();
	}
}

/**
 * Forecast Mode's part of a Fresh Start. Zero-Based → Forecast: every carried
 * expense Category gets the member's chosen Flex Bucket, or its suggestion,
 * through `assignFlexBucket` so bucket defaults follow: Rollover is on for
 * Non-Monthly Categories from the Fresh Start month. Forecast → Forecast: the
 * source's planning settings carry over, with each Rollover restarting in the
 * Fresh Start month from its chosen starting balance.
 */
export function forecastFreshStartHooks(
	input: Pick<FreshStartInput, "flexBuckets" | "rolloverStartingBalances">,
): FreshStartHooks {
	let buckets: Map<string, FlexBucket> | undefined;
	return {
		onForecastExpenseCategory: ({
			tx,
			sourceMode,
			sourceBudgetId,
			targetBudgetId,
			sourceCategoryId,
			targetCategoryId,
			startMonth,
		}) => {
			if (sourceMode !== "zero_based") return;
			buckets ??= new Map(
				readFlexBucketSuggestions(tx, sourceBudgetId).map(
					({ categoryId, suggestedBucket }) => [
						categoryId,
						input.flexBuckets?.[categoryId] ?? suggestedBucket,
					],
				),
			);
			const bucket = buckets.get(sourceCategoryId);
			if (!bucket) return;
			assignFlexBucket(
				tx,
				targetBudgetId,
				{ kind: "category", categoryId: targetCategoryId },
				bucket,
				// The new budget starts in `startMonth`, so bucket defaults such as
				// Rollover start there too. Mid-month noon UTC falls in that month
				// in every timezone.
				new Date(`${startMonth}-15T12:00:00Z`),
			);
		},
		afterClone: (context) => {
			if (
				context.sourceMode !== "forecast" ||
				context.targetMode !== "forecast"
			)
				return;
			copyForecastPlanningSettings(
				context,
				input.rolloverStartingBalances ?? {},
			);
		},
	};
}
