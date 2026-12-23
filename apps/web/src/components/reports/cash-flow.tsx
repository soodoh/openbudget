import { useId, useState } from "react";
import {
	CashFlowBreakdown,
	highlightedRowIds,
} from "@/components/reports/cash-flow-breakdown";
import { inflowFigure } from "@/components/reports/cash-flow-figures";
import { CashFlowFunnel } from "@/components/reports/cash-flow-funnel";
import { CashFlowSankey } from "@/components/reports/cash-flow-sankey";
import {
	IsolateGroupPills,
	isolatableGroups,
	isolateGroup,
	ZoomBreadcrumb,
} from "@/components/reports/cash-flow-zoom";
import { useReportFigureButton } from "@/components/reports/report-figure";
import {
	ReportBody,
	ReportChart,
	ReportEmpty,
	ReportError,
	ReportLoading,
	type ReportProps,
	ReportStats,
	SpendFromGoalCheckbox,
	useReportAmount,
} from "@/components/reports/report-layout";
import { useIsMobile } from "@/hooks/use-mobile";
import {
	CASH_FLOW_GROUPING_LABELS,
	type CashFlowExcludedCounts,
	type CashFlowGroupBreakdown,
	type CashFlowGrouping,
	type CashFlowPositiveInflow,
	type CashFlowReport,
	cashFlowGroupings,
} from "@/lib/contracts/cash-flow";
import type { BudgetMode } from "@/lib/contracts/common";
import { reportSavingsRate } from "@/lib/contracts/report-comparison";
import {
	cashFlowBreakdownNodes,
	formatReportPercent,
} from "@/lib/contracts/report-presentation";
import { useCashFlow } from "@/lib/hooks/use-reports";
import { cn } from "@/lib/utils";

export function CashFlow({
	budgetId,
	currency,
	period,
	filters,
	filtered,
	comparison,
	mode,
	cashFlowGrouping,
	onIncludeSpendFromGoal,
	onSpendFromGoalChange,
}: ReportProps) {
	const { data, error } = useCashFlow(
		budgetId,
		period,
		filters,
		cashFlowGrouping,
		comparison,
	);
	const money = useReportAmount(currency);
	const isMobile = useIsMobile();
	const report = error ? undefined : data;
	const [isolatedId, setIsolatedId] = useState<string | null>(null);
	const groups = report ? isolatableGroups(report) : [];
	const isolated = groups.find(({ group }) => group.groupId === isolatedId);
	// Forgotten once a report lacks the group, so it can't zoom in again by itself.
	if (report && isolatedId !== null && !isolated) setIsolatedId(null);
	const hasRail =
		mode === "forecast" ||
		(report !== undefined &&
			(report.totalFlow > 0 || report.positiveInflowCategories.length > 0));

	let content: React.ReactNode;
	if (error) content = <ReportError error={error} />;
	else if (!data) content = <ReportLoading />;
	else if (data.totalFlow === 0)
		content = (
			<ReportEmpty
				onIncludeSpendFromGoal={
					data.spendFromGoalHidden && onIncludeSpendFromGoal
				}
			>
				{filtered
					? "No income or expenses match the filters in this date range."
					: "No income or expenses in this date range."}
			</ReportEmpty>
		);
	// A phone has no room to draw the flow sideways.
	else if (isMobile) content = <CashFlowFunnel report={data} money={money} />;
	else
		content = (
			<FlowDeck
				report={data}
				groups={groups}
				isolated={isolated}
				onIsolate={setIsolatedId}
				headings={{
					first: `Income by ${mode === "forecast" ? "Category" : "Payee"}`,
					last: `Spending by ${
						CASH_FLOW_GROUPING_LABELS[
							isolated ? "category" : LAST_COLUMN[cashFlowGrouping]
						]
					}`,
				}}
				money={money}
			/>
		);

	return (
		<ReportBody range={report}>
			<div
				className={cn(
					"grid items-start gap-4",
					hasRail && "xl:grid-cols-[minmax(0,1fr)_17rem]",
				)}
			>
				<div className="min-w-0 space-y-3">
					{content}
					{report && (
						<ExcludedSummary counts={report.excludedCounts} money={money} />
					)}
				</div>
				{hasRail && (
					// Mounted while a report loads, so its checkbox keeps the focus.
					<ConservationRail
						report={report}
						currency={currency}
						money={money}
						spendFromGoal={
							mode === "forecast"
								? { filters, onChange: onSpendFromGoalChange }
								: null
						}
					/>
				)}
			</div>
		</ReportBody>
	);
}

/** The grouping whose bands the diagram's last column shows. */
const LAST_COLUMN: Record<CashFlowGrouping, CashFlowGrouping> = {
	category_group: "category_group",
	category: "category",
	group_to_category: "category",
	// Flex Buckets come before their Category Groups.
	flex_bucket: "category_group",
};

/** The diagram, and the table beneath it that lights up with it. */
function FlowDeck({
	report,
	groups,
	isolated,
	onIsolate,
	headings,
	money,
}: {
	report: CashFlowReport;
	groups: CashFlowGroupBreakdown[];
	isolated: CashFlowGroupBreakdown | undefined;
	onIsolate: (groupId: string | null) => void;
	headings: { first: string; last: string };
	money: (amount: number) => string;
}) {
	const [activeId, setActiveId] = useState<string | null>(null);
	const shown = isolated ? isolateGroup(report, isolated) : report;
	const rows = isolated ? isolated.categories : cashFlowBreakdownNodes(report);
	function isolate(groupId: string | null) {
		// What was pointed at may not be drawn any more.
		setActiveId(null);
		onIsolate(groupId);
	}
	return (
		<>
			<ReportChart title="Cash flow">
				<div className="space-y-3">
					{groups.length > 0 && (
						<IsolateGroupPills
							groups={groups}
							isolatedId={isolated?.group.groupId ?? null}
							onIsolate={isolate}
						/>
					)}
					{isolated && (
						<ZoomBreadcrumb
							group={isolated.group}
							onReset={() => isolate(null)}
						/>
					)}
					<CashFlowSankey
						report={shown}
						headings={headings}
						money={money}
						activeId={activeId}
						onActiveChange={setActiveId}
					/>
				</div>
			</ReportChart>
			<CashFlowBreakdown
				rows={rows}
				highlighted={highlightedRowIds(rows, shown, activeId)}
				onActiveChange={setActiveId}
				money={money}
			/>
		</>
	);
}

const counted = (count: number, one: string, many = `${one}s`) =>
	`${count} ${count === 1 ? one : many}`;

/** What the report left out, and why; nothing when it left out nothing. */
function ExcludedSummary({
	counts,
	money,
}: {
	counts: CashFlowExcludedCounts;
	money: (amount: number) => string;
}) {
	const parts = [
		counts.transfers > 0 && counted(counts.transfers, "transfer"),
		counts.creditCardPayments > 0 &&
			counted(counts.creditCardPayments, "credit card payment"),
		counts.pending > 0 && `${counts.pending} pending`,
		counts.hidden > 0 && `${counts.hidden} hidden`,
		counts.spendFromGoal > 0 &&
			`${counts.spendFromGoal} Spend from Goal (${money(counts.spendFromGoalAmount)})`,
	].filter((part) => part !== false);
	if (parts.length === 0) return null;
	return (
		<p
			data-testid="cash-flow-excluded"
			className="px-1 text-xs text-muted-foreground tabular-nums"
		>
			<span className="font-medium text-foreground">Not counted:</span>{" "}
			{parts.join(" · ")}
		</p>
	);
}

/** Picks what the spending side shows a band for. */
export function CashFlowGroupingSelect({
	mode,
	value,
	onChange,
}: {
	mode: BudgetMode;
	value: CashFlowGrouping;
	onChange: (grouping: CashFlowGrouping) => void;
}) {
	const id = useId();
	return (
		<div className="flex items-center gap-2 text-sm">
			{/* Phones have no room for it beside the select. */}
			<label htmlFor={id} className="text-muted-foreground max-sm:sr-only">
				Group spending by
			</label>
			<select
				id={id}
				value={value}
				onChange={(event) => onChange(event.target.value as CashFlowGrouping)}
				className="h-8 rounded-lg border border-input bg-background px-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
			>
				{cashFlowGroupings(mode).map((option) => (
					<option key={option} value={option}>
						{CASH_FLOW_GROUPING_LABELS[option]}
					</option>
				))}
			</select>
		</div>
	);
}

/** How the two sides balance, and what the diagram can't show. */
function ConservationRail({
	report,
	currency,
	money,
	spendFromGoal,
}: {
	/** Missing until it loads. */
	report: CashFlowReport | undefined;
	currency: string;
	money: (amount: number) => string;
	/** Include Spend from Goal, or `null` in Zero-Based Mode. */
	spendFromGoal: Pick<
		React.ComponentProps<typeof SpendFromGoalCheckbox>,
		"filters" | "onChange"
	> | null;
}) {
	const helpId = useId();
	const flowed = report !== undefined && report.totalFlow > 0;
	return (
		<section aria-label="Flow Conservation" className="min-w-0 space-y-4">
			{flowed && <ConservationEquation report={report} money={money} />}
			{flowed && (
				<ReportStats
					comparison={report.comparison}
					currency={currency}
					stats={[
						{
							label: "Savings Rate",
							measure: { rate: reportSavingsRate, better: "higher" },
							value:
								report.savingsRate === null
									? "—"
									: formatReportPercent(report.savingsRate),
						},
					]}
				/>
			)}
			{spendFromGoal && (
				<div className="space-y-1.5 rounded-xl border bg-card p-4">
					<SpendFromGoalCheckbox
						{...spendFromGoal}
						className="font-medium"
						aria-describedby={helpId}
					/>
					<p id={helpId} className="text-xs text-muted-foreground tabular-nums">
						{spendFromGoalHelp(
							spendFromGoal.filters.includeSpendFromGoal === true,
							report?.excludedCounts,
							money,
						)}
					</p>
				</div>
			)}
			{report && report.positiveInflowCategories.length > 0 && (
				<PositiveInflowPills
					categories={report.positiveInflowCategories}
					money={money}
				/>
			)}
		</section>
	);
}

function spendFromGoalHelp(
	included: boolean,
	counts: CashFlowExcludedCounts | undefined,
	money: (amount: number) => string,
): string {
	if (included) return "Purchases paid for from a Goal count as spending.";
	if (!counts?.spendFromGoal) {
		return "Purchases paid for from a Goal are left out of spending.";
	}
	const { spendFromGoal, spendFromGoalAmount } = counts;
	return `Leaves out ${counted(spendFromGoal, "purchase")} paid for from a Goal, ${money(spendFromGoalAmount)} in all.`;
}

function ConservationEquation({
	report: { totalIncome, totalExpenses, deficit, surplus, totalFlow },
	money,
}: {
	report: CashFlowReport;
	money: (amount: number) => string;
}) {
	const lines = [
		{ label: "Total Income", amount: totalIncome },
		...(deficit > 0
			? [
					{
						label: "+ Deficit Bridge",
						amount: deficit,
						className: "text-destructive",
					},
				]
			: []),
		{ label: "Total Expenses", amount: totalExpenses, className: "border-t" },
		...(surplus > 0
			? [
					{
						label: "+ Net Savings",
						amount: surplus,
						className: "text-emerald-700 dark:text-emerald-300",
					},
				]
			: []),
		{
			label: "Balanced Pool",
			amount: totalFlow,
			className: "border-t font-semibold",
		},
	];
	return (
		<div className="rounded-xl border bg-card p-4">
			<h2 className="mb-2 font-semibold">Flow Conservation</h2>
			<dl className="text-sm tabular-nums">
				{lines.map(({ label, amount, className }) => (
					<div
						key={label}
						className={cn(
							"flex flex-wrap justify-between gap-x-3 py-1.5",
							className,
						)}
					>
						<dt>{label}</dt>
						<dd className="ml-auto wrap-anywhere">{money(amount)}</dd>
					</div>
				))}
			</dl>
		</div>
	);
}

/** The Categories refunded more than they spent; each opens its transactions. */
function PositiveInflowPills({
	categories,
	money,
}: {
	categories: CashFlowPositiveInflow[];
	money: (amount: number) => string;
}) {
	const headingId = useId();
	const figureButton = useReportFigureButton();
	return (
		<div className="space-y-2 rounded-xl border bg-card p-4">
			<h3 id={headingId} className="font-semibold">
				Positive Inflow Categories
			</h3>
			<p className="text-xs text-muted-foreground">
				Refunded more than they spent, so they are in neither income nor
				expenses.
			</p>
			<ul aria-labelledby={headingId} className="flex flex-wrap gap-2">
				{categories.map((category) => {
					const { categoryId, categoryName, groupName, amount } = category;
					const {
						description,
						props: { className, ...props },
					} = figureButton(inflowFigure(category));
					return (
						<li key={categoryId} className="max-w-full">
							<button
								type="button"
								title={`${groupName}: ${categoryName}. ${description}`}
								{...props}
								className={cn(
									"flex max-w-full cursor-pointer flex-wrap gap-x-2 rounded-2xl border border-emerald-600/40 bg-emerald-500/10 px-3 py-1 text-left text-sm outline-offset-2 hover:bg-emerald-500/20 focus-visible:outline-2 focus-visible:outline-ring aria-[current=true]:border-emerald-600",
									className,
								)}
							>
								<span className="min-w-0 wrap-anywhere">{categoryName}</span>{" "}
								<span className="font-medium text-emerald-700 tabular-nums dark:text-emerald-300">
									+{money(amount)}
								</span>
							</button>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
