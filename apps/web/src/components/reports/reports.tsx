import { Tabs } from "@base-ui/react/tabs";
import { useMemo, useRef, useState } from "react";
import { DrillDownDrawer } from "@/components/reports/drill-down-drawer";
import { IncomeExpense } from "@/components/reports/income-expense";
import { NetWorth } from "@/components/reports/net-worth";
import { ReportCommandBar } from "@/components/reports/report-command-bar";
import { ReportComparisonSelect } from "@/components/reports/report-comparison";
import { ReportExportMenu } from "@/components/reports/report-export-menu";
import {
	ReportDrillDownContext,
	type ReportFigureSource,
} from "@/components/reports/report-figure";
import {
	activeReportFilters,
	type ReportFilterScope,
	ReportFiltersPopover,
} from "@/components/reports/report-filters-popover";
import type { ReportProps } from "@/components/reports/report-layout";
import { SpendingBreakdown } from "@/components/reports/spending-breakdown";
import { SpendingTrends } from "@/components/reports/spending-trends";
import type { BudgetMode } from "@/lib/contracts/common";
import type { ReportComparisonKind } from "@/lib/contracts/report-comparison";
import type { ReportType } from "@/lib/contracts/report-export";
import {
	NO_REPORT_FILTERS,
	REPORT_FILTER_DIMENSIONS,
} from "@/lib/contracts/report-filters";
import { DEFAULT_REPORT_GROUPING } from "@/lib/contracts/report-grouping";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import { cn } from "@/lib/utils";

const reportTabs = [
	{
		id: "spending",
		report: "spending-breakdown",
		label: "Spending Breakdown",
		View: SpendingBreakdown,
		dimensions: REPORT_FILTER_DIMENSIONS,
		budgetAccountsOnly: true,
	},
	{
		id: "trends",
		report: "spending-trends",
		label: "Spending Trends",
		View: SpendingTrends,
		dimensions: REPORT_FILTER_DIMENSIONS,
		budgetAccountsOnly: true,
	},
	{
		id: "income-expense",
		report: "income-expense",
		label: "Income vs. Expense",
		View: IncomeExpense,
		dimensions: REPORT_FILTER_DIMENSIONS,
		budgetAccountsOnly: true,
	},
	{
		id: "net-worth",
		report: "net-worth",
		label: "Net Worth",
		View: NetWorth,
		dimensions: ["account", "member"],
		budgetAccountsOnly: false,
	},
] as const satisfies (ReportFilterScope & {
	id: string;
	report: ReportType;
	View: React.ComponentType<ReportProps>;
})[];

export function Reports({
	budgetId,
	currency,
	timezone,
	mode,
}: {
	budgetId: string;
	currency: string;
	timezone: string;
	mode: BudgetMode;
}) {
	const [period, setPeriod] = useState<ReportPeriod>({
		kind: "relative",
		preset: "this_month",
	});
	const [filters, setFilters] = useState(NO_REPORT_FILTERS);
	const [comparison, setComparison] =
		useState<ReportComparisonKind>("prior_period");
	const [grouping, setGrouping] = useState(DEFAULT_REPORT_GROUPING);
	const [includeCurrentMonth, setIncludeCurrentMonth] = useState(false);
	const [tabId, setTabId] = useState<string>(reportTabs[0].id);
	const tab = reportTabs.find(({ id }) => id === tabId) ?? reportTabs[0];
	/** The figure in the drawer; `opening` tells apart two clicks on one. */
	const [drillDown, setDrillDown] = useState<{
		figure: ReportFigureSource;
		opening: number;
	} | null>(null);
	const openId = drillDown?.figure.id ?? null;
	const drillDownContext = useMemo(
		() => ({
			openId,
			open: (figure: ReportFigureSource) =>
				setDrillDown((current) => ({
					figure,
					opening: (current?.opening ?? 0) + 1,
				})),
		}),
		[openId],
	);
	const activePanel = useRef<HTMLDivElement>(null);

	function closeDrillDown() {
		// A filter may have removed the figure since it was clicked.
		const figure = openId === null ? null : document.getElementById(openId);
		(figure ?? activePanel.current)?.focus();
		setDrillDown(null);
	}

	return (
		<div
			className={cn(
				"mx-auto max-w-6xl space-y-5",
				// Fills the page under the app header, so the drawer sits at its bottom.
				drillDown &&
					"flex min-h-[calc(100svh-5.5rem)] flex-col md:min-h-[calc(100svh-6.5rem)]",
			)}
		>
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
				comparison={
					<ReportComparisonSelect value={comparison} onChange={setComparison} />
				}
				exportControl={
					<ReportExportMenu
						// A failed export's message belongs to the report it was for.
						key={tab.id}
						budgetId={budgetId}
						request={{
							report: tab.report,
							period,
							filters,
							grouping,
							includeCurrentMonth,
						}}
					/>
				}
			/>
			<Tabs.Root
				value={tabId}
				onValueChange={(id) => {
					setTabId(id);
					setDrillDown(null);
					setIncludeCurrentMonth(false);
				}}
				className="min-w-0 space-y-4"
			>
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
				{reportTabs.map(({ id, View, report: _report, ...scope }) => (
					<Tabs.Panel
						key={id}
						value={id}
						ref={id === tab.id ? activePanel : undefined}
						className="rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
					>
						<ReportDrillDownContext value={drillDownContext}>
							<View
								budgetId={budgetId}
								currency={currency}
								period={period}
								filters={filters}
								filtered={activeReportFilters(filters, scope).length > 0}
								comparison={comparison}
								mode={mode}
								grouping={grouping}
								onGroupingChange={setGrouping}
								includeCurrentMonth={includeCurrentMonth}
								onIncludeCurrentMonthChange={setIncludeCurrentMonth}
							/>
						</ReportDrillDownContext>
					</Tabs.Panel>
				))}
			</Tabs.Root>
			{drillDown && (
				<DrillDownDrawer
					key={drillDown.opening}
					budgetId={budgetId}
					currency={currency}
					period={period}
					filters={filters}
					figure={drillDown.figure}
					onClose={closeDrillDown}
				/>
			)}
		</div>
	);
}
