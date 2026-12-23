import { Tabs } from "@base-ui/react/tabs";
import { useMemo, useRef, useState } from "react";
import {
	CashFlow,
	CashFlowGroupingSelect,
} from "@/components/reports/cash-flow";
import { CashFlowDrillDown } from "@/components/reports/cash-flow-drill-down";
import { DrillDownDrawer } from "@/components/reports/drill-down-drawer";
import { IncomeExpense } from "@/components/reports/income-expense";
import { NetWorth } from "@/components/reports/net-worth";
import { ReportCommandBar } from "@/components/reports/report-command-bar";
import { ReportComparisonSelect } from "@/components/reports/report-comparison";
import { ReportExportMenu } from "@/components/reports/report-export-menu";
import {
	BAR_CLEARANCE,
	DRAWER_HEIGHT,
	ReportDrillDownContext,
	type ReportFigureSource,
} from "@/components/reports/report-figure";
import {
	activeReportFilters,
	ReportFiltersPopover,
} from "@/components/reports/report-filters-popover";
import {
	type ReportProps,
	SpendFromGoalCheckbox,
} from "@/components/reports/report-layout";
import {
	RemovedFiltersNotice,
	SaveChangesControl,
	SavedReportsMenu,
	SaveReportControl,
} from "@/components/reports/saved-reports";
import { SpendingBreakdown } from "@/components/reports/spending-breakdown";
import { SpendingTrends } from "@/components/reports/spending-trends";
import {
	CASH_FLOW_GROUPINGS,
	DEFAULT_CASH_FLOW_GROUPING,
} from "@/lib/contracts/cash-flow";
import type { BudgetMode } from "@/lib/contracts/common";
import { DEFAULT_REPORT_COMPARISON } from "@/lib/contracts/report-comparison";
import {
	NO_REPORT_FILTERS,
	withSpendFromGoal,
} from "@/lib/contracts/report-filters";
import {
	DEFAULT_REPORT_GROUPING,
	REPORT_GROUPING_MODES,
} from "@/lib/contracts/report-grouping";
import type { ReportPeriod } from "@/lib/contracts/report-period";
import {
	applicableReportFilters,
	effectiveReportGrouping,
	REPORT_TYPE_FILTER_DIMENSIONS,
	REPORT_TYPE_LABELS,
	type ReportType,
} from "@/lib/contracts/report-types";
import {
	isSameReportSetup,
	type ReportSetup,
	type SavedReport,
} from "@/lib/contracts/saved-reports";
import { cn } from "@/lib/utils";

const reportTabs = (
	[
		{
			type: "spending_breakdown",
			View: SpendingBreakdown,
			budgetAccountsOnly: true,
		},
		{ type: "spending_trends", View: SpendingTrends, budgetAccountsOnly: true },
		{ type: "income_expense", View: IncomeExpense, budgetAccountsOnly: true },
		{ type: "cash_flow", View: CashFlow, budgetAccountsOnly: true },
		{ type: "net_worth", View: NetWorth, budgetAccountsOnly: false },
	] as const satisfies {
		type: ReportType;
		View: React.ComponentType<ReportProps>;
		budgetAccountsOnly: boolean;
	}[]
).map((tab) => ({
	...tab,
	label: REPORT_TYPE_LABELS[tab.type],
	dimensions: REPORT_TYPE_FILTER_DIMENSIONS[tab.type],
}));

/**
 * A Saved Report's grouping, for each control that sets one. A report's load
 * puts the control it doesn't use back to its default.
 */
function savedGroupings({ reportType, groupingMode }: SavedReport) {
	const isCashFlow = reportType === "cash_flow";
	return {
		grouping:
			REPORT_GROUPING_MODES.find(
				(mode) => !isCashFlow && mode === groupingMode,
			) ?? DEFAULT_REPORT_GROUPING,
		cashFlowGrouping:
			CASH_FLOW_GROUPINGS.find((mode) => isCashFlow && mode === groupingMode) ??
			DEFAULT_CASH_FLOW_GROUPING,
	};
}

export function Reports({
	budgetId,
	currency,
	timezone,
	mode,
	readOnly,
	initialReportType = reportTabs[0].type,
}: {
	budgetId: string;
	currency: string;
	timezone: string;
	mode: BudgetMode;
	/** Whether the member is a Viewer, who can load Saved Reports but not save. */
	readOnly: boolean;
	/** The report open at first, such as the one a Dashboard band links to. */
	initialReportType?: ReportType;
}) {
	const [period, setPeriod] = useState<ReportPeriod>({
		kind: "relative",
		preset: "this_month",
	});
	const [filters, setFilters] = useState(NO_REPORT_FILTERS);
	const [comparison, setComparison] = useState(DEFAULT_REPORT_COMPARISON);
	const [grouping, setGrouping] = useState(DEFAULT_REPORT_GROUPING);
	const [cashFlowGrouping, setCashFlowGrouping] = useState(
		DEFAULT_CASH_FLOW_GROUPING,
	);
	const [includeCurrentMonth, setIncludeCurrentMonth] = useState(false);
	const [reportType, setReportType] = useState<ReportType>(initialReportType);
	const tab =
		reportTabs.find(({ type }) => type === reportType) ?? reportTabs[0];
	/** The Saved Report loaded or saved last; `loads` tells apart two loads of one. */
	const [savedReport, setSavedReport] = useState<SavedReport | null>(null);
	const [loads, setLoads] = useState(0);
	/** What saving stores: only the settings that the open report uses. */
	const setup: ReportSetup = {
		reportType: tab.type,
		groupingMode: effectiveReportGrouping(
			tab.type,
			mode,
			tab.type === "cash_flow" ? cashFlowGrouping : grouping,
		),
		period,
		filters: applicableReportFilters(filters, tab.type),
	};
	// A report loaded without some filters differs from its saved copy.
	const modified =
		savedReport !== null &&
		(savedReport.removedFilters.length > 0 ||
			!isSameReportSetup(savedReport, setup));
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

	const drawerProps = drillDown && {
		budgetId,
		currency,
		period,
		filters,
		figure: drillDown.figure,
		onClose: closeDrillDown,
	};

	function closeDrillDown() {
		// A filter may have removed the figure since it was clicked.
		const figure = openId === null ? null : document.getElementById(openId);
		(figure ?? activePanel.current)?.focus();
		setDrillDown(null);
	}

	function includeSpendFromGoal(include: boolean) {
		setFilters((current) => withSpendFromGoal(current, include));
	}

	function loadReport(report: SavedReport) {
		const groupings = savedGroupings(report);
		setReportType(report.reportType);
		setPeriod(report.period);
		setFilters(report.filters);
		setGrouping(groupings.grouping);
		setCashFlowGrouping(groupings.cashFlowGrouping);
		// Not saved, so a load returns it to its default.
		setComparison(DEFAULT_REPORT_COMPARISON);
		setIncludeCurrentMonth(false);
		setSavedReport(report);
		setLoads((count) => count + 1);
		setDrillDown(null);
	}

	return (
		<div
			className={cn(
				"mx-auto max-w-6xl space-y-5",
				DRAWER_HEIGHT,
				BAR_CLEARANCE,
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
				savedReports={
					<SavedReportsMenu
						budgetId={budgetId}
						loaded={savedReport}
						modified={modified}
						onLoad={loadReport}
						readOnly={readOnly}
						onRenamed={({ id, name }) =>
							setSavedReport((loaded) =>
								loaded?.id === id ? { ...loaded, name } : loaded,
							)
						}
						// The page keeps its setup, no longer tied to a Saved Report.
						onDeleted={(id) =>
							setSavedReport((loaded) => (loaded?.id === id ? null : loaded))
						}
					/>
				}
				saveReport={
					!readOnly && (
						<>
							{savedReport && (
								<SaveChangesControl
									// A load clears the last save's error.
									key={loads}
									budgetId={budgetId}
									reportId={savedReport.id}
									setup={setup}
									modified={modified}
									onSaved={setSavedReport}
								/>
							)}
							<SaveReportControl
								budgetId={budgetId}
								setup={setup}
								onSaved={setSavedReport}
							/>
						</>
					)
				}
				filters={
					<ReportFiltersPopover
						budgetId={budgetId}
						scope={tab}
						filters={filters}
						onFiltersChange={setFilters}
					/>
				}
				grouping={
					tab.type === "cash_flow" && (
						<CashFlowGroupingSelect
							mode={mode}
							value={cashFlowGrouping}
							onChange={setCashFlowGrouping}
						/>
					)
				}
				spendFromGoal={
					mode === "forecast" &&
					tab.dimensions.includes("goal") &&
					// It has the control beside its diagram.
					tab.type !== "cash_flow" && (
						<SpendFromGoalCheckbox
							className="h-8 px-1"
							filters={filters}
							onChange={includeSpendFromGoal}
						/>
					)
				}
				comparison={
					<ReportComparisonSelect value={comparison} onChange={setComparison} />
				}
				exportControl={
					<ReportExportMenu
						// A failed export's message belongs to the report it was for.
						key={`${tab.type}:${loads}`}
						budgetId={budgetId}
						request={{
							report: tab.type,
							period,
							filters,
							grouping,
							includeCurrentMonth,
							cashFlowGrouping,
						}}
					/>
				}
			/>
			{savedReport && <RemovedFiltersNotice report={savedReport} />}
			<Tabs.Root
				value={tab.type}
				onValueChange={(type) => {
					setReportType(type);
					setDrillDown(null);
					setIncludeCurrentMonth(false);
				}}
				className="min-w-0 space-y-4"
			>
				<Tabs.List
					aria-label="Budget reports"
					className="flex flex-wrap gap-1 rounded-xl bg-muted p-1"
				>
					{reportTabs.map(({ type, label }) => (
						<Tabs.Tab
							key={type}
							value={type}
							className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-active:bg-background data-active:text-foreground data-active:shadow-sm"
						>
							{label}
						</Tabs.Tab>
					))}
				</Tabs.List>
				{reportTabs.map(({ type, View, ...scope }) => (
					<Tabs.Panel
						key={type}
						value={type}
						ref={type === tab.type ? activePanel : undefined}
						className="rounded-xl focus-visible:outline-2 focus-visible:outline-ring"
					>
						<ReportDrillDownContext value={drillDownContext}>
							<View
								// A load starts the report afresh, so what the view holds and
								// isn't saved, such as collapsed groups, returns to its default.
								key={loads}
								budgetId={budgetId}
								currency={currency}
								period={period}
								filters={filters}
								filtered={activeReportFilters(filters, scope).length > 0}
								comparison={comparison}
								mode={mode}
								grouping={grouping}
								onGroupingChange={setGrouping}
								cashFlowGrouping={cashFlowGrouping}
								includeCurrentMonth={includeCurrentMonth}
								onIncludeCurrentMonthChange={setIncludeCurrentMonth}
								onIncludeSpendFromGoal={() => {
									includeSpendFromGoal(true);
									// The offer leaves with the empty report.
									activePanel.current?.focus();
								}}
								onSpendFromGoalChange={includeSpendFromGoal}
							/>
						</ReportDrillDownContext>
					</Tabs.Panel>
				))}
			</Tabs.Root>
			{drawerProps &&
				(tab.type === "cash_flow" ? (
					<CashFlowDrillDown
						key={drillDown.opening}
						{...drawerProps}
						grouping={cashFlowGrouping}
						comparison={comparison}
					/>
				) : (
					<DrillDownDrawer key={drillDown.opening} {...drawerProps} />
				))}
		</div>
	);
}
