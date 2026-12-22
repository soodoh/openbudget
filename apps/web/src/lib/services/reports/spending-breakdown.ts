import type { BudgetMode } from "@/lib/contracts/common";
import type {
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	type EffectiveLedgerLineItem,
	type LedgerCategoryMeta,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/**
 * Each expense Category's spending less its refunds, for the Categories where
 * that is positive. `null` is Uncategorized.
 */
export function netSpendingByCategory(
	lines: EffectiveLedgerLineItem[],
	mode: BudgetMode,
	categoryById: Map<string, LedgerCategoryMeta>,
): Map<string | null, number> {
	const spending = new Map<string | null, number>();
	for (const line of lines) {
		if (classifyReportLine(line, mode, categoryById) !== "expense") continue;
		spending.set(
			line.categoryId,
			(spending.get(line.categoryId) ?? 0) - line.amount,
		);
	}
	return new Map([...spending].filter(([, amount]) => amount > 0));
}

/** Net spending by Category over an already-resolved range, after the filters. */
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

	const items: SpendingBreakdownItem[] = [
		...netSpendingByCategory(lines, mode, categoryById),
	].map(([categoryId, amount]) => ({
		categoryId,
		categoryName:
			categoryId !== null ? (categoryById.get(categoryId)?.name ?? null) : null,
		amount,
	}));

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
	};
}
