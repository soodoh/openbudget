import {
	MAY,
	type ReportHandler,
} from "@/__tests__/components/reports/report-stub";
import type { IncomeExpenseReport } from "@/lib/contracts/planning";

/** Income from Acme and spending on Dining Out, each in May 2026 alone. */
export function mayIncomeExpense(
	income: number,
	expenses: number,
): IncomeExpenseReport {
	const row = (amount: number) => ({ amounts: [amount], total: amount });
	const net = income - expenses;
	return {
		...MAY,
		rows: [{ month: "2026-05", income, expenses, net }],
		completedMonths: 1,
		total: { income, expenses, net },
		incomeRows: income
			? [{ source: "payee", id: "acme", name: "Acme", ...row(income) }]
			: [],
		expenseGroups: expenses
			? [
					{
						groupId: "food",
						groupName: "Food",
						...row(expenses),
						categories: [
							{
								categoryId: "dining",
								categoryName: "Dining Out",
								...row(expenses),
							},
						],
					},
				]
			: [],
		uncategorizedExpenses: null,
	};
}

/** A function answers by the request's query, such as its `grouping`. */
export function incomeExpenseStub(
	report:
		| IncomeExpenseReport
		| ((params: URLSearchParams) => IncomeExpenseReport) = mayIncomeExpense(
		25000,
		12050,
	),
): ReportHandler {
	return (params, range) => ({
		...(typeof report === "function" ? report(params) : report),
		...range,
	});
}
