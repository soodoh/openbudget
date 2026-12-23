import type {
	SpendingBreakdownItem,
	SpendingBreakdownReport,
} from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import type { LedgerReadDb } from "../ledger-line-items";
import type { ReportFilter } from "./report-filter";
import { loadReportLines } from "./report-lines";

/** Net spending and Positive Inflow Categories over an already-resolved range, after the filters. */
export function computeSpendingBreakdown(
	db: LedgerReadDb,
	budgetId: string,
	range: ReportDateRange,
	filter: ReportFilter,
): SpendingBreakdownReport {
	const { categoryById, netByCategory, positiveInflowCategories } =
		loadReportLines(db, budgetId, range, filter);
	const items: SpendingBreakdownItem[] = [
		...netByCategory("expense").counted,
	].map(([categoryId, { amount }]) => ({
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
		startDate: range.startDate,
		endDate: range.endDate,
		total,
		items,
		positiveInflowCategories: positiveInflowCategories(),
	};
}
