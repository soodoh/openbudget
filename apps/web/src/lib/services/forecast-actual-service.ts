import {
	lastDayOfMonth,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import type { PlanningGroupKind } from "@/lib/contracts/forecast";
import type {
	ForecastActualsQueryResult,
	ForecastCategoryActual,
	ForecastMonthActuals,
} from "@/lib/contracts/planning";
import { requireForecastMode } from "./budget-mode-guard";
import {
	type LedgerQueryDb,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
	validateMonthRange,
} from "./ledger-line-items";
import { ServiceError } from "./payee-service";
import { classifyReportLine } from "./reports/classify-report-line";

export class ForecastActualServiceError extends ServiceError {
	declare readonly status: 400 | 404 | 422;

	constructor(status: 400 | 404 | 422, message: string) {
		super(status, message);
		this.name = "ForecastActualServiceError";
	}
}

/**
 * Shared Forecast Mode budget Actual query contract (ADR-0002).
 *
 * Excludes hidden transactions (`isHidden = true`), `opening` and `adjustment`
 * entries, Budget <-> Budget transfers and **Spend from Goal** purchases while
 * expanding split lines and treating positive inflows on expense categories as refunds offsetting spending.
 */
export class ForecastActualService {
	constructor(private readonly db: LedgerQueryDb) {}

	getMonthlyActuals(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): ForecastActualsQueryResult {
		validateMonthRange(
			startMonth,
			endMonth,
			(status, message) => new ForecastActualServiceError(status, message),
		);
		requireForecastMode(this.db, budgetId, {
			message: "Forecast Actual queries are only available in Forecast Mode",
			createError: (message, status) =>
				new ForecastActualServiceError(status, message),
		});
		return computeForecastActuals(this.db, budgetId, startMonth, endMonth);
	}
}

/**
 * Unguarded Forecast Actual over `[startMonth, endMonth]`. Callers must have
 * validated the range and checked Forecast Mode with their own guard; planning
 * code reuses this instead of re-deriving Actual from the ledger.
 */
export function computeForecastActuals(
	db: LedgerReadDb,
	budgetId: string,
	startMonth: Month,
	endMonth: Month,
): ForecastActualsQueryResult {
	const { categories, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const months = monthRange(startMonth, endMonth);
	const lines = loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		`${startMonth}-01`,
		lastDayOfMonth(endMonth),
	);

	const buckets = new Map<
		Month,
		{
			byCategory: Map<string, number>;
			uncategorizedIncome: number;
			uncategorizedExpenseNet: number;
		}
	>();
	for (const month of months) {
		buckets.set(month, {
			byCategory: new Map(),
			uncategorizedIncome: 0,
			uncategorizedExpenseNet: 0,
		});
	}

	for (const line of lines) {
		// Callers have checked Forecast Mode, where income Categories count.
		const role = classifyReportLine(line, "forecast", categoryById, {
			includeSpendFromGoal: false,
		});
		if (role === "excluded") continue;
		const bucket = buckets.get(monthFromDay(line.date));
		if (!bucket) continue;

		if (line.categoryId === null) {
			if (role === "income") bucket.uncategorizedIncome += line.amount;
			else bucket.uncategorizedExpenseNet += line.amount;
			continue;
		}

		bucket.byCategory.set(
			line.categoryId,
			(bucket.byCategory.get(line.categoryId) ?? 0) + line.amount,
		);
	}

	const forecastCategories = categories.filter(
		(cat): cat is typeof cat & { groupKind: PlanningGroupKind } =>
			cat.groupKind === "income" || cat.groupKind === "expense",
	);

	const monthRows: ForecastMonthActuals[] = months.map((month) => {
		const bucket = buckets.get(month);
		let totalIncomeActual = bucket?.uncategorizedIncome ?? 0;
		const uncategorizedExpenses =
			bucket && bucket.uncategorizedExpenseNet !== 0
				? -bucket.uncategorizedExpenseNet
				: 0;
		let totalExpenseActual = uncategorizedExpenses;

		const categoryActuals: ForecastCategoryActual[] = forecastCategories.map(
			(cat) => {
				const netSigned = bucket?.byCategory.get(cat.id) ?? 0;
				const actual =
					cat.groupKind === "income"
						? netSigned
						: netSigned === 0
							? 0
							: -netSigned;
				if (cat.groupKind === "income") {
					totalIncomeActual += actual;
				} else {
					totalExpenseActual += actual;
				}
				return {
					categoryId: cat.id,
					categoryName: cat.name,
					groupKind: cat.groupKind,
					actual,
				};
			},
		);

		return {
			month,
			categories: categoryActuals,
			uncategorizedIncome: bucket?.uncategorizedIncome ?? 0,
			uncategorizedExpenses,
			totalIncomeActual,
			totalExpenseActual,
		};
	});

	return {
		startMonth,
		endMonth,
		months: monthRows,
	};
}
