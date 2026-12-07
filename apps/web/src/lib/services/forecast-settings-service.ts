import { and, eq } from "drizzle-orm";
import { budget, category, categoryGroup } from "@/db/schema";
import type { BudgetRole, FlexBucket, Minor } from "@/lib/contracts/common";
import type {
	BudgetingScopeResult,
	FlexBucketResult,
	FlexBucketTarget,
	ForecastLayoutResult,
	ForecastPlanTarget,
	SetBudgetingScopeInput,
	SetFlexBucketInput,
	SetForecastLayoutInput,
} from "@/lib/contracts/forecast";
import { currentBudgetMonth } from "@/lib/planning/budget-month";
import {
	requireForecastExpenseGroup,
	requireForecastPlanning,
} from "./forecast-guards";
import {
	applyForecastPlannedChange,
	planForecastPlannedEdit,
} from "./forecast-plan-store";
import { computeForecastMonth } from "./forecast-planning-service";
import { applyRolloverDefault } from "./forecast-rollover-settings";
import type { LedgerQueryDb } from "./ledger-line-items";
import { type DbExecutor, ServiceError } from "./payee-service";

const FLEX_BUDGET: ForecastPlanTarget = { kind: "flex_budget" };

/**
 * The one place a **Flex Bucket** is written. Validates that the target is an
 * expense Category or expense Category Group of the budget; callers own the
 * Forecast planning guard and the transaction. Category creation and Fresh
 * Start route bucket choices through here so bucket-dependent defaults stay in
 * one place: a Category or Category Group whose Rollover was never set gets
 * the bucket's Rollover default from the current budget month (`now` pins
 * "today"). A group's bucket and Rollover are stored whatever its Budgeting
 * Scope and apply while it is `By Group`.
 */
export function assignFlexBucket(
	tx: DbExecutor,
	budgetId: string,
	target: FlexBucketTarget,
	bucket: FlexBucket,
	now = new Date(),
): void {
	if (target.kind === "category_group") {
		requireForecastExpenseGroup(
			tx,
			budgetId,
			target.groupId,
			"Only expense Category Groups have a Flex Bucket",
		);
		tx.update(categoryGroup)
			.set({ flexBucket: bucket })
			.where(eq(categoryGroup.id, target.groupId))
			.run();
	} else {
		const row = tx
			.select({ kind: categoryGroup.kind })
			.from(category)
			.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
			.where(
				and(
					eq(category.id, target.categoryId),
					eq(categoryGroup.budgetId, budgetId),
				),
			)
			.get();
		if (!row) throw new ServiceError(404, "Category not found");
		if (row.kind !== "expense") {
			throw new ServiceError(422, "Only expense Categories have a Flex Bucket");
		}
		tx.update(category)
			.set({ flexBucket: bucket })
			.where(eq(category.id, target.categoryId))
			.run();
	}
	const timezone = tx
		.select({ timezone: budget.timezone })
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get()?.timezone;
	applyRolloverDefault(
		tx,
		budgetId,
		target,
		bucket,
		currentBudgetMonth(timezone ?? "UTC", now),
	);
}

/** Forecast Mode settings: the Forecast Layout and Flex Buckets. */
export class ForecastSettingsService {
	constructor(private readonly db: LedgerQueryDb) {}

	/**
	 * Switches the Forecast Layout in place without changing any Planned value.
	 * The budget's first entry into Flex Layout seeds the Flex Budget with the
	 * current month's Flex-bucket Category Planned total, applied to future
	 * months; later switches never seed again.
	 */
	setLayout(
		budgetId: string,
		{ layout }: SetForecastLayoutInput,
		actorRole: BudgetRole,
		now = new Date(),
	): ForecastLayoutResult {
		return this.db.transaction((tx) => {
			const current = requireForecastPlanning(tx, budgetId, {
				writeAs: actorRole,
			});
			const seededFlexBudget =
				layout === "flex" &&
				current.forecastLayout === "category" &&
				!current.flexLayoutInitialized
					? seedFlexBudget(tx, budgetId, current.timezone, now)
					: null;
			tx.update(budget)
				.set({
					forecastLayout: layout,
					flexLayoutInitialized:
						current.flexLayoutInitialized ||
						current.forecastLayout === "flex" ||
						layout === "flex",
				})
				.where(eq(budget.id, budgetId))
				.run();
			return { layout, seededFlexBudget };
		});
	}

	setFlexBucket(
		budgetId: string,
		{ target, bucket }: SetFlexBucketInput,
		actorRole: BudgetRole,
		now = new Date(),
	): FlexBucketResult {
		return this.db.transaction((tx) => {
			requireForecastPlanning(tx, budgetId, { writeAs: actorRole });
			assignFlexBucket(tx, budgetId, target, bucket, now);
			return { target, bucket };
		});
	}

	/**
	 * Switches an expense Category Group between `By Category` and `By Group`.
	 * Only the scope changes: the group's own Planned and Flex Bucket and its
	 * Categories' are kept, so switching back restores them exactly. Income
	 * and credit card payment groups stay `By Category` (422).
	 */
	setBudgetingScope(
		budgetId: string,
		{ groupId, scope }: SetBudgetingScopeInput,
		actorRole: BudgetRole,
	): BudgetingScopeResult {
		return this.db.transaction((tx) => {
			requireForecastPlanning(tx, budgetId, { writeAs: actorRole });
			requireForecastExpenseGroup(
				tx,
				budgetId,
				groupId,
				"Only expense Category Groups can be budgeted By Group",
			);
			tx.update(categoryGroup)
				.set({ budgetingScope: scope })
				.where(eq(categoryGroup.id, groupId))
				.run();
			return { groupId, scope };
		});
	}
}

/**
 * Seeds the Flex Budget from the current month onward with the total Planned
 * of the Flex-bucket Categories as Category Layout counts it. Seeds nothing
 * when that total is 0.
 */
function seedFlexBudget(
	tx: DbExecutor,
	budgetId: string,
	timezone: string,
	now: Date,
): { month: string; amount: Minor } | null {
	const month = currentBudgetMonth(timezone, now);
	const summary = computeForecastMonth(tx, budgetId, "category", month);
	const amount = [...summary.rows, ...summary.hiddenActiveCategories]
		.filter((row) => row.groupKind === "expense" && row.flexBucket === "flex")
		.reduce((sum, row) => sum + row.planned, 0);
	if (amount === 0) return null;
	const change = planForecastPlannedEdit(tx, budgetId, FLEX_BUDGET, {
		month,
		amount,
		applyToFuture: true,
	});
	applyForecastPlannedChange(tx, budgetId, FLEX_BUDGET, change);
	return { month, amount };
}
