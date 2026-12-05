import {
	isValidMonth,
	type Month,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import type {
	ForecastActualsQueryResult,
	ForecastCategoryActual,
	ForecastMonthActuals,
} from "@/lib/contracts/planning";
import { requireForecastMode } from "./budget-mode-guard";
import {
	type LedgerQueryDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "./ledger-line-items";

export class ForecastActualServiceError extends Error {
	readonly status: 400 | 404 | 422;

	constructor(status: 400 | 404 | 422, message: string) {
		super(message);
		this.name = "ForecastActualServiceError";
		this.status = status;
	}
}

/**
 * Shared Forecast Mode budget Actual query contract (ADR-0002).
 *
 * Excludes hidden transactions (`isHidden = true`), `opening` and `adjustment`
 * entries, and Budget <-> Budget transfers while expanding split lines and
 * treating positive inflows on expense categories as refunds offsetting spending.
 */
export class ForecastActualService {
	constructor(private readonly db: LedgerQueryDb) {}

	private validateMonthRange(startMonth: string, endMonth: string): void {
		if (!isValidMonth(startMonth)) {
			throw new ForecastActualServiceError(
				400,
				"Invalid startMonth (expected YYYY-MM)",
			);
		}
		if (!isValidMonth(endMonth)) {
			throw new ForecastActualServiceError(
				400,
				"Invalid endMonth (expected YYYY-MM)",
			);
		}
		if (startMonth > endMonth) {
			throw new ForecastActualServiceError(
				400,
				"startMonth must be less than or equal to endMonth",
			);
		}
	}

	getMonthlyActuals(
		budgetId: string,
		startMonth: Month,
		endMonth: Month,
	): ForecastActualsQueryResult {
		this.validateMonthRange(startMonth, endMonth);
		requireForecastMode(this.db, budgetId, {
			message: "Forecast Actual queries are only available in Forecast Mode",
			createError: (message, status) =>
				new ForecastActualServiceError(status, message),
		});

		const { categories, categoryById } = loadBudgetLedgerContext(
			this.db,
			budgetId,
		);
		const months = monthRange(startMonth, endMonth);
		const lines = loadOnBudgetVisibleNormalLineItems(
			this.db,
			budgetId,
			startMonth,
			endMonth,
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
			if (line.isCrossBoundaryTransfer && line.categoryId === null) {
				continue;
			}
			const bucket = buckets.get(monthFromDay(line.date));
			if (!bucket) continue;

			if (line.categoryId === null) {
				if (line.amount > 0) bucket.uncategorizedIncome += line.amount;
				else if (line.amount < 0) bucket.uncategorizedExpenseNet += line.amount;
				continue;
			}

			const meta = categoryById.get(line.categoryId);
			if (!meta || meta.groupKind === "cc_payment") continue;
			bucket.byCategory.set(
				line.categoryId,
				(bucket.byCategory.get(line.categoryId) ?? 0) + line.amount,
			);
		}

		const forecastCategories = categories.filter(
			(cat): cat is typeof cat & { groupKind: "income" | "expense" } =>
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
}
