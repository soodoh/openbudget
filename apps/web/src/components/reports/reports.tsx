import { Tabs } from "@base-ui/react/tabs";
import { useState } from "react";
import { IncomeExpense } from "@/components/reports/income-expense";
import { NetWorth } from "@/components/reports/net-worth";
import { ReportCommandBar } from "@/components/reports/report-command-bar";
import {
	activeReportFilters,
	type ReportFilterScope,
	ReportFiltersPopover,
} from "@/components/reports/report-filters-popover";
import type { ReportProps } from "@/components/reports/report-layout";
import { SpendingBreakdown } from "@/components/reports/spending-breakdown";
import {
	NO_REPORT_FILTERS,
	REPORT_FILTER_DIMENSIONS,
} from "@/lib/contracts/report-filters";
import type { ReportPeriod } from "@/lib/contracts/report-period";

const reportTabs = [
	{
		id: "spending",
		label: "Spending Breakdown",
		View: SpendingBreakdown,
		dimensions: REPORT_FILTER_DIMENSIONS,
		budgetAccountsOnly: true,
	},
	{
		id: "income-expense",
		label: "Income vs. Expense",
		View: IncomeExpense,
		dimensions: REPORT_FILTER_DIMENSIONS,
		budgetAccountsOnly: true,
	},
	{
		id: "net-worth",
		label: "Net Worth",
		View: NetWorth,
		dimensions: ["account", "member"],
		budgetAccountsOnly: false,
	},
] as const satisfies (ReportFilterScope & {
	id: string;
	View: React.ComponentType<ReportProps>;
})[];

export function Reports({
	budgetId,
	currency,
	timezone,
}: {
	budgetId: string;
	currency: string;
	timezone: string;
}) {
	const [period, setPeriod] = useState<ReportPeriod>({
		kind: "relative",
		preset: "this_month",
	});
	const [filters, setFilters] = useState(NO_REPORT_FILTERS);
	const [tabId, setTabId] = useState<string>(reportTabs[0].id);
	const tab = reportTabs.find(({ id }) => id === tabId) ?? reportTabs[0];

	return (
		<div className="mx-auto max-w-6xl space-y-5">
			<div>
				<h1 className="text-2xl font-semibold">Reports</h1>
				<p className="text-sm text-muted-foreground">
					See where your money goes and how your balances change over time.
				</p>
			</div>
			<ReportCommandBar
				period={period}
				timezone={timezone}
				onPeriodChange={setPeriod}
				filters={
					<ReportFiltersPopover
						budgetId={budgetId}
						scope={tab}
						filters={filters}
						onFiltersChange={setFilters}
					/>
				}
			/>
			<Tabs.Root value={tabId} onValueChange={setTabId} className="space-y-4">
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
				{reportTabs.map(({ id, View, ...scope }) => (
					<Tabs.Panel
						key={id}
						value={id}
						className="rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
					>
						<View
							budgetId={budgetId}
							currency={currency}
							period={period}
							filters={filters}
							filtered={activeReportFilters(filters, scope).length > 0}
						/>
					</Tabs.Panel>
				))}
			</Tabs.Root>
		</div>
	);
}
