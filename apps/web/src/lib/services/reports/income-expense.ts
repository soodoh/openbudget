import { eq } from "drizzle-orm";
import { payee } from "@/db/schema";
import {
	type Day,
	type Minor,
	monthFromDay,
	monthRange,
} from "@/lib/contracts/common";
import type {
	IncomeExpenseAmounts,
	IncomeExpenseGroupRow,
	IncomeExpenseIncomeRow,
	IncomeExpenseReport,
} from "@/lib/contracts/planning";
import type { ReportGroupingMode } from "@/lib/contracts/report-grouping";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/**
 * Income, expenses and net by month over an already-resolved range, with the
 * matrix rows they add up from. A month only partly in range counts only its
 * days in range. Filters apply to each line before anything is netted. A month
 * has ended when it is before the month of `today`. `grouping` picks the Forecast
 * Mode income rows; Zero-Based Mode always groups by Payee.
 */
export function computeIncomeExpense(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	grouping: ReportGroupingMode,
	today: Day,
): IncomeExpenseReport {
	const { mode, categories, categoryById } = loadBudgetLedgerContext(
		db,
		budgetId,
	);
	const months = monthRange(monthFromDay(startDate), monthFromDay(endDate));
	const monthIndex = new Map(months.map((month, index) => [month, index]));
	const incomeSource = mode === "zero_based" ? "payee" : grouping;
	/** Each row's amounts by month, under its Payee or Category ID. */
	const income = new Map<string | null, Minor[]>();
	const expenses = new Map<string | null, Minor[]>();
	const add = (
		rows: typeof income,
		id: string | null,
		index: number,
		amount: Minor,
	) => {
		const amounts = rows.get(id) ?? months.map(() => 0);
		amounts[index] += amount;
		rows.set(id, amounts);
	};

	const lines = loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine);
	for (const line of lines) {
		const index = monthIndex.get(monthFromDay(line.date));
		if (index === undefined) continue;
		const role = classifyReportLine(line, mode, categoryById, filter);
		if (role === "income") {
			const id = incomeSource === "payee" ? line.payeeId : line.categoryId;
			add(income, id, index, line.amount);
		} else if (role === "expense") {
			add(expenses, line.categoryId, index, -line.amount);
		}
	}

	const incomeTotals = sumRows([...income.values()], months.length);
	const expenseTotals = sumRows([...expenses.values()], months.length);
	return {
		startDate,
		endDate,
		completedMonths: months.filter((month) => month < monthFromDay(today))
			.length,
		rows: months.map((month, index) => ({
			month,
			income: incomeTotals.amounts[index],
			expenses: expenseTotals.amounts[index],
			net: incomeTotals.amounts[index] - expenseTotals.amounts[index],
		})),
		total: {
			income: incomeTotals.total,
			expenses: expenseTotals.total,
			net: incomeTotals.total - expenseTotals.total,
		},
		incomeRows:
			incomeSource === "payee"
				? payeeIncomeRows(db, budgetId, income)
				: [...categories, { id: null, name: null }].flatMap(({ id, name }) => {
						const amounts = shownAmounts(income.get(id));
						return amounts
							? { source: incomeSource, id, name, ...amounts }
							: [];
					}),
		expenseGroups: expenseGroupRows(categories, expenses, months.length),
		uncategorizedExpenses: shownAmounts(expenses.get(null)),
	};
}

/** Each Payee's income, largest first, with No Payee last. */
function payeeIncomeRows(
	db: LedgerReadDb,
	budgetId: string,
	income: Map<string | null, Minor[]>,
): IncomeExpenseIncomeRow[] {
	const names = new Map(
		db
			.select({ id: payee.id, name: payee.name })
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.all()
			.map(({ id, name }) => [id, name]),
	);
	return [...income]
		.flatMap(([id, byMonth]): IncomeExpenseIncomeRow[] => {
			const amounts = shownAmounts(byMonth);
			const name = id === null ? null : (names.get(id) ?? null);
			return amounts ? [{ source: "payee", id, name, ...amounts }] : [];
		})
		.sort(
			(a, b) =>
				Number(a.id === null) - Number(b.id === null) ||
				b.total - a.total ||
				(a.name ?? "").localeCompare(b.name ?? ""),
		);
}

/** The Category Groups with a Category to show; `categories` sets the order. */
function expenseGroupRows(
	categories: ReturnType<typeof loadBudgetLedgerContext>["categories"],
	expenses: Map<string | null, Minor[]>,
	monthCount: number,
): IncomeExpenseGroupRow[] {
	const groups = new Map<
		string,
		Omit<IncomeExpenseGroupRow, keyof IncomeExpenseAmounts>
	>();
	for (const { id, name, groupId, groupName } of categories) {
		const amounts = shownAmounts(expenses.get(id));
		if (!amounts) continue;
		const group = groups.get(groupId) ?? { groupId, groupName, categories: [] };
		group.categories.push({ categoryId: id, categoryName: name, ...amounts });
		groups.set(groupId, group);
	}
	return [...groups.values()].map((group) => ({
		...group,
		...sumRows(
			group.categories.map(({ amounts }) => amounts),
			monthCount,
		),
	}));
}

/** A row's amounts with their total, or `null` when every month is zero. */
function shownAmounts(
	amounts: Minor[] | undefined,
): IncomeExpenseAmounts | null {
	return amounts?.some((amount) => amount !== 0)
		? sumRows([amounts], amounts.length)
		: null;
}

function sumRows(rows: Minor[][], monthCount: number): IncomeExpenseAmounts {
	const amounts = Array.from({ length: monthCount }, (_, index) =>
		rows.reduce((sum, row) => sum + row[index], 0),
	);
	return {
		amounts,
		total: amounts.reduce((sum, amount) => sum + amount, 0),
	};
}
