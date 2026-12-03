import { Tabs } from "@base-ui/react/tabs";
import { useState } from "react";
import { IncomeExpense } from "@/components/reports/income-expense";
import { NetWorth } from "@/components/reports/net-worth";
import {
	currentReportMonth,
	getReportRangeError,
	ReportDateRange,
	type ReportRange,
} from "@/components/reports/report-date-range";
import { SpendingBreakdown } from "@/components/reports/spending-breakdown";

const reportTabs = [
	{ id: "spending", label: "Spending Breakdown", View: SpendingBreakdown },
	{ id: "income-expense", label: "Income vs. Expense", View: IncomeExpense },
	{ id: "net-worth", label: "Net Worth", View: NetWorth },
] as const;

export function ReflectReports({
	budgetId,
	currency,
}: {
	budgetId: string;
	currency: string;
}) {
	const [currentMonth] = useState(currentReportMonth);
	const [range, setRange] = useState<ReportRange>({
		startMonth: currentMonth,
		endMonth: currentMonth,
	});
	const rangeError = getReportRangeError(range);

	return (
		<div className="mx-auto max-w-6xl space-y-5">
			<div>
				<h1 className="text-2xl font-semibold">Reflect</h1>
				<p className="text-sm text-muted-foreground">
					See where your money goes and how your balances change over time.
				</p>
			</div>
			<ReportDateRange
				currentMonth={currentMonth}
				range={range}
				error={rangeError}
				onChange={setRange}
			/>
			<Tabs.Root defaultValue={reportTabs[0].id} className="space-y-4">
				<Tabs.List
					aria-label="Budget reports"
					className="flex flex-wrap gap-1 rounded-xl bg-muted p-1"
				>
					{reportTabs.map(({ id, label }) => (
						<Tabs.Tab
							key={id}
							value={id}
							className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:bg-background data-active:text-foreground data-active:shadow-sm"
						>
							{label}
						</Tabs.Tab>
					))}
				</Tabs.List>
				{reportTabs.map(({ id, View }) => (
					<Tabs.Panel
						key={id}
						value={id}
						className="rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
					>
						{!rangeError && (
							<View budgetId={budgetId} currency={currency} {...range} />
						)}
					</Tabs.Panel>
				))}
			</Tabs.Root>
		</div>
	);
}
