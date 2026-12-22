import { type Month, monthFromDay, monthRange } from "@/lib/contracts/common";
import type {
	IncomeExpenseMonthRow,
	IncomeExpenseReport,
} from "@/lib/contracts/planning";
import {
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";

/** Monthly income, expenses and net over an already-validated range. */
export function computeIncomeExpense(
	db: LedgerReadDb,
	budgetId: string,
	startMonth: Month,
	endMonth: Month,
): IncomeExpenseReport {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const months = monthRange(startMonth, endMonth);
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
		startMonth,
		endMonth,
	);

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
		startMonth,
		endMonth,
		rows,
	};
}
