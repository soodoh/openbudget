import { and, asc, eq } from "drizzle-orm";
import { category, categoryGroup } from "@/db/schema";
import type { BudgetRole, Month } from "@/lib/contracts/common";
import type {
	ForecastMonthSummary,
	ForecastPlannedResult,
	SetForecastPlannedInput,
} from "@/lib/contracts/forecast";
import {
	computeForecastMonths,
	type ForecastEngineCategory,
	type ForecastEngineGroup,
} from "@/lib/planning/forecast-month-engine";
import { computeForecastActuals } from "./forecast-actual-service";
import { requireForecastPlanning } from "./forecast-guards";
import {
	loadPlannedResolver,
	setForecastMonthPlan,
} from "./forecast-plan-store";
import type { LedgerQueryDb } from "./ledger-line-items";
import { type DbExecutor, ServiceError } from "./payee-service";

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
		})
		.from(category)
		.innerJoin(categoryGroup, eq(category.groupId, categoryGroup.id))
		.where(eq(categoryGroup.budgetId, budgetId))
		.orderBy(asc(category.sortOrder), asc(category.id))
		.all();
	return { groups, categories };
}

/** Forecast Mode planning: Planned writes and the month summary query. */
export class ForecastPlanningService {
	constructor(private readonly db: LedgerQueryDb) {}

	getMonth(budgetId: string, month: Month): ForecastMonthSummary {
		requireForecastPlanning(this.db, budgetId, { read: true });
		const [summary] = computeForecastMonths({
			months: [month],
			...loadForecastStructure(this.db, budgetId),
			planned: loadPlannedResolver(this.db, budgetId),
			actuals: computeForecastActuals(this.db, budgetId, month, month),
		});
		return summary;
	}

	/** Sets Planned for a single month; every other month is unchanged. */
	setPlanned(
		budgetId: string,
		input: SetForecastPlannedInput,
		actorRole: BudgetRole,
	): ForecastPlannedResult {
		return this.db.transaction((tx) => {
			requireForecastPlanning(tx, budgetId, { writeAs: actorRole });
			const { target, month, amount } = input;
			if (target.kind !== "category") {
				throw new ServiceError(
					422,
					"Only Category Planned amounts can be set in Category Layout",
				);
			}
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
			if (row.kind === "cc_payment") {
				throw new ServiceError(
					422,
					"Credit card payment Categories have no Planned amount",
				);
			}
			setForecastMonthPlan(tx, budgetId, target, month, amount);
			return { target, month, planned: amount };
		});
	}
}
