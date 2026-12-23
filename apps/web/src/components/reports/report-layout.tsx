import {
	ReportChange,
	ReportComparedDates,
	type ReportMeasure,
} from "@/components/reports/report-comparison";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import type { CashFlowGrouping } from "@/lib/contracts/cash-flow";
import type { BudgetMode, Day, Month } from "@/lib/contracts/common";
import type {
	ReportComparison,
	ReportComparisonKind,
} from "@/lib/contracts/report-comparison";
import type { ReportFilters } from "@/lib/contracts/report-filters";
import type { ReportGroupingMode } from "@/lib/contracts/report-grouping";
import type {
	ReportDateRange,
	ReportPeriod,
} from "@/lib/contracts/report-period";
import { useFormatAmount } from "@/lib/hide-amounts";
import { cn } from "@/lib/utils";

export type ReportProps = {
	budgetId: string;
	currency: string;
	period: ReportPeriod;
	filters: ReportFilters;
	/** Whether any of the filters applies to this report. */
	filtered: boolean;
	/** What the headline figures are compared with. */
	comparison: ReportComparisonKind;
	mode: BudgetMode;
	/** The chosen grouping, for the reports that offer one. */
	grouping: ReportGroupingMode;
	onGroupingChange: (grouping: ReportGroupingMode) => void;
	/** Cash Flow: what its spending side shows a band for. */
	cashFlowGrouping: CashFlowGrouping;
	/** Income vs. Expense: whether its averages cover unfinished months. */
	includeCurrentMonth: boolean;
	onIncludeCurrentMonthChange: (include: boolean) => void;
	/** Turns on Include Spend from Goal, from a report that is empty without it. */
	onIncludeSpendFromGoal: () => void;
	/** Sets Include Spend from Goal, from a report that has its control. */
	onSpendFromGoalChange: (include: boolean) => void;
};

const monthFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	year: "numeric",
	timeZone: "UTC",
});
const dayFormatter = new Intl.DateTimeFormat("en-US", {
	month: "short",
	day: "numeric",
	year: "numeric",
	timeZone: "UTC",
});

const changePercentFormatter = new Intl.NumberFormat("en-US", {
	style: "percent",
	maximumFractionDigits: 1,
	signDisplay: "exceptZero",
});

export function formatReportMonth(month: Month) {
	return monthFormatter.format(new Date(`${month}-01T00:00:00Z`));
}

export function formatReportDay(day: Day) {
	return dayFormatter.format(new Date(`${day}T00:00:00Z`));
}

export function formatReportDateRange({ startDate, endDate }: ReportDateRange) {
	return startDate === endDate
		? formatReportDay(startDate)
		: `${formatReportDay(startDate)} – ${formatReportDay(endDate)}`;
}

/** A change as a signed percentage. */
export function formatReportChangePercent(ratio: number) {
	return changePercentFormatter.format(ratio);
}

export function useReportAmount(currency: string) {
	const formatAmount = useFormatAmount();
	return (amount: number) => formatAmount(amount, currency);
}

export function ReportLoading() {
	return (
		<Card role="status">
			<CardContent>
				<span className="sr-only">Loading report</span>
				<Skeleton className="mb-4 h-8 w-32" />
				<Skeleton className="h-36" />
			</CardContent>
		</Card>
	);
}

export function ReportError({ error }: { error: Error }) {
	return (
		<p role="alert" className="rounded-xl border p-4 text-destructive">
			{error.message}
		</p>
	);
}

export function ReportEmpty({
	children,
	onIncludeSpendFromGoal,
}: {
	children: React.ReactNode;
	/** Offered when only Spend from Goal purchases are left out of the report. */
	onIncludeSpendFromGoal?: () => void;
}) {
	return (
		<Card>
			<CardContent className="py-5 text-center text-muted-foreground">
				{children}
				{onIncludeSpendFromGoal && (
					<div className="mt-3 space-y-2">
						<p>Spend from Goal purchases match, but they are left out.</p>
						<Button
							type="button"
							variant="outline"
							size="sm"
							onClick={onIncludeSpendFromGoal}
						>
							Turn on Include Spend from Goal
						</Button>
					</div>
				)}
			</CardContent>
		</Card>
	);
}

/** The Include Spend from Goal control. Forecast Mode only. */
export function SpendFromGoalCheckbox({
	filters,
	onChange,
	className,
	...props
}: {
	filters: ReportFilters;
	onChange: (include: boolean) => void;
	className?: string;
	"aria-describedby"?: string;
}) {
	return (
		<label className={cn("inline-flex items-center gap-2 text-sm", className)}>
			<input
				type="checkbox"
				className="size-4 rounded border-input accent-primary"
				checked={filters.includeSpendFromGoal === true}
				onChange={(event) => onChange(event.target.checked)}
				{...props}
			/>
			Include Spend from Goal
		</label>
	);
}

/** A loaded report under the dates the server resolved its period to. */
export function ReportBody({
	range,
	children,
}: {
	/** Left out while it loads, by a report that shows controls meanwhile. */
	range: ReportDateRange | undefined;
	children: React.ReactNode;
}) {
	return (
		<div className="space-y-4">
			{range && (
				<p className="text-sm text-muted-foreground">
					{formatReportDateRange(range)}
				</p>
			)}
			{children}
		</div>
	);
}

/**
 * The headline figures. With a `comparison`, each shows how its `measure`
 * changed, above the dates compared.
 */
export function ReportStats<Figure extends string>({
	stats,
	comparison,
	currency,
	balances = false,
}: {
	stats: {
		label: string;
		value: React.ReactNode;
		measure: ReportMeasure<Figure>;
	}[];
	comparison: ReportComparison<Figure> | undefined;
	currency: string;
	/** The figures are balances on a day, not totals over a range. */
	balances?: boolean;
}) {
	return (
		<div className="space-y-2">
			<dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,11rem),1fr))] gap-3">
				{stats.map(({ label, value, measure }) => (
					<div
						key={label}
						data-testid={`report-stat-${label}`}
						className="min-w-0 rounded-xl border bg-card p-4"
					>
						<dt className="text-sm text-muted-foreground">{label}</dt>
						<dd className="mt-1 break-words text-2xl font-semibold tabular-nums">
							{value}
						</dd>
						{comparison && (
							<dd
								data-testid={`report-change-${label}`}
								className="mt-1 text-sm break-words tabular-nums"
							>
								<ReportChange
									comparison={comparison}
									measure={measure}
									currency={currency}
								/>
							</dd>
						)}
					</div>
				))}
			</dl>
			{comparison && (
				<ReportComparedDates comparison={comparison} balances={balances} />
			)}
		</div>
	);
}

export function ReportChart({
	title,
	children,
}: {
	title: string;
	children: React.ReactNode;
}) {
	return (
		<Card>
			<CardHeader>
				<CardTitle>{title}</CardTitle>
			</CardHeader>
			<CardContent>{children}</CardContent>
		</Card>
	);
}

export function ReportTable({
	title,
	columns,
	rows,
}: {
	title: string;
	columns: string[];
	rows: { key: string | null; cells: React.ReactNode[] }[];
}) {
	return (
		<div className="overflow-x-auto rounded-xl border bg-card">
			<table className="w-full text-sm tabular-nums">
				<caption className="sr-only">{title}</caption>
				<thead className="bg-muted/60 text-muted-foreground">
					<tr>
						{columns.map((column, index) => (
							<th
								key={column}
								scope="col"
								className={`px-4 py-2 font-medium whitespace-nowrap ${index === 0 ? "text-left" : "text-right"}`}
							>
								{column}
							</th>
						))}
					</tr>
				</thead>
				<tbody>
					{rows.map(({ key, cells }) => (
						<tr key={key ?? ""} className="border-t">
							<th scope="row" className="px-4 py-2 text-left font-medium">
								{cells[0]}
							</th>
							{columns.slice(1).map((column, index) => (
								<td
									key={column}
									className="px-4 py-2 text-right whitespace-nowrap"
								>
									{cells[index + 1]}
								</td>
							))}
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}
