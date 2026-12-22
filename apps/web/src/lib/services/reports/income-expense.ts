import { type Month, monthFromDay, monthRange } from "@/lib/contracts/common";
import type {
	IncomeExpenseMonthRow,
	IncomeExpenseReport,
} from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/**
 * Monthly income, expenses and net over an already-resolved range. A month only
 * partly in range counts only its days in range. Filters apply to each line
 * before anything is netted.
 */
export function computeIncomeExpense(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
): IncomeExpenseReport {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const months = monthRange(monthFromDay(startDate), monthFromDay(endDate));
	const totalsByMonth = new Map<
		Month,
		{ income: number; expenseNet: number }
	>();
	for (const m of months) {
		totalsByMonth.set(m, { income: 0, expenseNet: 0 });
	}

	const lines = loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine);

	for (const line of lines) {
		const month = monthFromDay(line.date);
		const bucket = totalsByMonth.get(month);
		if (!bucket) continue;
		const role = classifyReportLine(line, mode, categoryById);
		if (role === "income") {
			bucket.income += line.amount;
		} else if (role === "expense") {
			bucket.expenseNet += line.amount;
		}
	}

	const rows: IncomeExpenseMonthRow[] = months.map((month) => {
		const bucket = totalsByMonth.get(month) ?? { income: 0, expenseNet: 0 };
		const income = bucket.income;
		const expenses = bucket.expenseNet === 0 ? 0 : -bucket.expenseNet;
		return {
			month,
			income,
			expenses,
			net: income - expenses,
		};
	});

	return {
		startDate,
		endDate,
		rows,
	};
}
