import type {
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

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

	// Map categoryId (or null for uncategorized) -> net signed sum (negative = net spending)
	const netByCategory = new Map<string | null, number>();
	for (const line of lines) {
		if (classifyReportLine(line, mode, categoryById) !== "expense") {
			continue;
		}
		netByCategory.set(
			line.categoryId,
			(netByCategory.get(line.categoryId) ?? 0) + line.amount,
		);
	}

	const items: SpendingBreakdownItem[] = [];
	for (const [categoryId, netSigned] of netByCategory.entries()) {
		const netSpending = -netSigned;
		if (netSpending > 0) {
			items.push({
				categoryId,
				categoryName:
					categoryId !== null
						? (categoryById.get(categoryId)?.name ?? null)
						: null,
				amount: netSpending,
			});
		}
	}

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
