import { ChevronDown, ChevronRight } from "lucide-react";
import { Fragment } from "react";
import { ReportFigure } from "@/components/reports/report-figure";
import { formatReportMonth } from "@/components/reports/report-layout";
import type {
	IncomeExpenseAmounts,
	IncomeExpenseReport,
} from "@/lib/contracts/planning";
import { reportAverage } from "@/lib/contracts/report-average";
import type { ReportDrillDownTargetInput } from "@/lib/contracts/report-drill-down";
import { incomeRowName } from "@/lib/contracts/report-presentation";
import { cn } from "@/lib/utils";

type FigureKey = keyof IncomeExpenseReport["total"];

/** The report's own figures, with what they drill down to. */
export const INCOME_EXPENSE_FIGURES = {
	income: { label: "Income", total: "Total Income", role: "income" },
	expenses: { label: "Expenses", total: "Total Expenses", role: "expense" },
	net: { label: "Net", total: "Net Savings", role: undefined },
} as const satisfies Record<
	FigureKey,
	{ label: string; total: string; role: ReportDrillDownTargetInput["role"] }
>;

/** Stays in view while the months scroll under it. */
const labelCell =
	"sticky left-0 z-10 w-36 min-w-36 border-r px-3 py-2 text-left wrap-anywhere sm:w-60 sm:min-w-60";

/**
 * Income by source and expenses by Category Group and Category, with a column
 * for each month, their Total, and the Average of the first `averagedMonths`.
 * Every nonzero month and Total cell opens its drill-down.
 */
export function IncomeExpenseMatrix({
	report,
	averagedMonths,
	money,
	collapsedGroupIds,
	onToggleGroup,
}: {
	report: IncomeExpenseReport;
	averagedMonths: number;
	money: (amount: number) => string;
	collapsedGroupIds: ReadonlySet<string>;
	onToggleGroup: (groupId: string) => void;
}) {
	const months = report.rows.map(({ month }) => month);
	const columnCount = months.length + 3;

	const cells = (
		id: string,
		title: string,
		{ amounts, total }: IncomeExpenseAmounts,
		target: ReportDrillDownTargetInput,
		totalTitle = title,
	) => [
		...[...months, null].map((month, index) => {
			const amount = month === null ? total : amounts[index];
			return (
				<td
					key={month ?? "total"}
					className={cn(
						"px-3 py-2 text-right whitespace-nowrap",
						month === null && "border-l font-semibold",
					)}
				>
					<ReportFigure
						id={`income-expense-table-${id}-${month ?? "total"}`}
						title={
							month === null
								? totalTitle
								: `${title}, ${formatReportMonth(month)}`
						}
						target={month === null ? target : { ...target, month }}
						amount={amount}
					>
						{money(amount)}
					</ReportFigure>
				</td>
			);
		}),
		// An average has no set of transactions to open.
		<td key="average" className="px-3 py-2 text-right whitespace-nowrap">
			{money(reportAverage(amounts, averagedMonths))}
		</td>,
	];
	const sectionHeader = (label: string) => (
		<tr className="border-t bg-muted">
			<th
				scope="rowgroup"
				colSpan={columnCount}
				className="px-3 py-1.5 text-left font-semibold"
			>
				<span className="sticky left-3">{label}</span>
			</th>
		</tr>
	);
	const totalRow = (key: FigureKey, label: string) => {
		const figure = INCOME_EXPENSE_FIGURES[key];
		return (
			<tr className="border-t bg-muted font-semibold">
				<th scope="row" className={cn(labelCell, "bg-muted")}>
					{label}
				</th>
				{cells(
					key,
					figure.label,
					{
						amounts: report.rows.map((row) => row[key]),
						total: report.total[key],
					},
					{ role: figure.role },
					figure.total,
				)}
			</tr>
		);
	};

	return (
		<div className="isolate scroll-pl-40 overflow-x-auto rounded-xl border bg-card sm:scroll-pl-64">
			<table className="w-full text-sm tabular-nums">
				<caption className="sr-only">Income and expenses by month</caption>
				<thead className="bg-muted text-muted-foreground">
					<tr>
						<th scope="col" className={cn(labelCell, "bg-muted font-medium")}>
							<span className="sr-only">Income or expense</span>
						</th>
						{months.map((month) => (
							<th
								key={month}
								scope="col"
								className="px-3 py-2 text-right font-medium whitespace-nowrap"
							>
								{formatReportMonth(month)}
							</th>
						))}
						<th
							scope="col"
							className="border-l px-3 py-2 text-right font-medium"
						>
							Total
						</th>
						<th scope="col" className="px-3 py-2 text-right font-medium">
							Average
						</th>
					</tr>
				</thead>
				<tbody>
					{sectionHeader("Income")}
					{report.incomeRows.map((row) => {
						const byPayee = row.source === "payee";
						const name = incomeRowName(row);
						return (
							<tr key={row.id ?? ""} className="border-t">
								<th
									scope="row"
									className={cn(labelCell, "bg-card font-medium")}
								>
									{name}
								</th>
								{cells(`${row.source}-${row.id ?? "none"}`, name, row, {
									role: "income",
									filters: {
										include: byPayee
											? { payeeIds: [row.id] }
											: { categoryIds: [row.id] },
									},
								})}
							</tr>
						);
					})}
					{totalRow("income", INCOME_EXPENSE_FIGURES.income.total)}
				</tbody>
				<tbody>
					{sectionHeader("Expenses")}
					{report.expenseGroups.map((group) => {
						const collapsed = collapsedGroupIds.has(group.groupId);
						const Chevron = collapsed ? ChevronRight : ChevronDown;
						return (
							<Fragment key={group.groupId}>
								<tr className="border-t font-medium">
									<th scope="row" className={cn(labelCell, "bg-card")}>
										<button
											type="button"
											aria-expanded={!collapsed}
											onClick={() => onToggleGroup(group.groupId)}
											className="flex w-full cursor-pointer items-center gap-1 rounded-sm text-left hover:underline focus-visible:outline-2 focus-visible:outline-ring"
										>
											<Chevron aria-hidden="true" className="size-4 shrink-0" />
											{group.groupName}
										</button>
									</th>
									{cells(`group-${group.groupId}`, group.groupName, group, {
										role: "expense",
										filters: {
											include: { categoryGroupIds: [group.groupId] },
										},
									})}
								</tr>
								{!collapsed &&
									group.categories.map((row) => (
										<tr key={row.categoryId} className="border-t">
											<th
												scope="row"
												className={cn(labelCell, "bg-card pl-8 font-normal")}
											>
												{row.categoryName}
											</th>
											{cells(
												`category-${row.categoryId}`,
												row.categoryName,
												row,
												{
													role: "expense",
													filters: {
														include: { categoryIds: [row.categoryId] },
													},
												},
											)}
										</tr>
									))}
							</Fragment>
						);
					})}
					{report.uncategorizedExpenses && (
						<tr className="border-t">
							<th scope="row" className={cn(labelCell, "bg-card font-medium")}>
								Uncategorized
							</th>
							{cells(
								"category-none",
								"Uncategorized",
								report.uncategorizedExpenses,
								{
									role: "expense",
									filters: { include: { categoryIds: [null] } },
								},
							)}
						</tr>
					)}
					{totalRow("expenses", INCOME_EXPENSE_FIGURES.expenses.total)}
				</tbody>
				<tbody>{totalRow("net", INCOME_EXPENSE_FIGURES.net.label)}</tbody>
			</table>
		</div>
	);
}
