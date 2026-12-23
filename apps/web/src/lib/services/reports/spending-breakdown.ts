import type { BudgetMode } from "@/lib/contracts/common";
import type {
	PositiveInflowCategory,
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import { negateMinor } from "@/lib/currency";
import {
	type EffectiveLedgerLineItem,
	type LedgerCategoryMeta,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import {
	type ClassifyReportLineOptions,
	classifyReportLine,
} from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/** Each expense Category's spending less its refunds. `null` is Uncategorized. */
function netExpenseByCategory(
	lines: EffectiveLedgerLineItem[],
	mode: BudgetMode,
	categoryById: Map<string, LedgerCategoryMeta>,
	options: ClassifyReportLineOptions,
): Map<string | null, number> {
	const spending = new Map<string | null, number>();
	for (const line of lines) {
		if (classifyReportLine(line, mode, categoryById, options) !== "expense") {
			continue;
		}
		spending.set(
			line.categoryId,
			(spending.get(line.categoryId) ?? 0) - line.amount,
		);
	}
	return spending;
}

/** The Categories that Total Spending counts: those with net spending. */
export function netSpendingByCategory(
	lines: EffectiveLedgerLineItem[],
	mode: BudgetMode,
	categoryById: Map<string, LedgerCategoryMeta>,
	options: ClassifyReportLineOptions,
): Map<string | null, number> {
	return onlySpending(netExpenseByCategory(lines, mode, categoryById, options));
}

function onlySpending(netExpense: Map<string | null, number>) {
	return new Map([...netExpense].filter(([, amount]) => amount > 0));
}

/**
 * The expense Categories whose refunds exceed their spending, largest first.
 * Uncategorized is never one: an uncategorized inflow is income.
 */
export function positiveInflows(
	netExpense: Map<string | null, number>,
	categoryById: Map<string, LedgerCategoryMeta>,
): PositiveInflowCategory[] {
	return [...netExpense]
		.flatMap(([categoryId, net]) => {
			const category =
				categoryId === null ? undefined : categoryById.get(categoryId);
			if (!category || net >= 0) return [];
			return {
				categoryId: category.id,
				categoryName: category.name,
				groupName: category.groupName,
				amount: negateMinor(net),
			};
		})
		.sort(
			(a, b) =>
				b.amount - a.amount || a.categoryName.localeCompare(b.categoryName),
		);
}

/** Net spending and Positive Inflow Categories over an already-resolved range, after the filters. */
export function computeSpendingBreakdown(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
): SpendingBreakdownReport {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const lines = loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine);

	const netExpense = netExpenseByCategory(lines, mode, categoryById, filter);
	const items: SpendingBreakdownItem[] = [...onlySpending(netExpense)].map(
		([categoryId, amount]) => ({
			categoryId,
			categoryName:
				categoryId !== null
					? (categoryById.get(categoryId)?.name ?? null)
					: null,
			amount,
		}),
	);

	items.sort((a, b) => {
		if (b.amount !== a.amount) return b.amount - a.amount;
		return (a.categoryName ?? "").localeCompare(b.categoryName ?? "");
	});

	const total = items.reduce((sum, item) => sum + item.amount, 0);

	return {
		startDate,
		endDate,
		total,
		items,
		positiveInflowCategories: positiveInflows(netExpense, categoryById),
	};
}
