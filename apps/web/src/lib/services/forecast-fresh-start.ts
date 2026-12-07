import { and, asc, eq, isNull } from "drizzle-orm";
import { category, categoryGroup, target } from "@/db/schema";
import type { FreshStartInput } from "@/lib/contracts/budget";
import type { FlexBucket } from "@/lib/contracts/common";
import type { FlexBucketSuggestion } from "@/lib/contracts/forecast";
import { requireZeroBasedMode } from "./budget-mode-guard";
import type { FreshStartHooks } from "./budget-service";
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
 * Forecast Mode's part of a Fresh Start. Zero-Based → Forecast: every carried
 * expense Category gets the member's chosen Flex Bucket, or its suggestion,
 * through `assignFlexBucket` so bucket defaults follow: Rollover is on for
 * Non-Monthly Categories from the Fresh Start month.
 */
export function forecastFreshStartHooks(
	input: Pick<FreshStartInput, "flexBuckets">,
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
	};
}
