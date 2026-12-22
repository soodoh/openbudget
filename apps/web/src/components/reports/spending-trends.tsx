import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
	ReportFigure,
	useReportFigureButton,
} from "@/components/reports/report-figure";
import {
	formatReportMonth,
	ReportBody,
	ReportChart,
	ReportEmpty,
	ReportError,
	ReportLoading,
	type ReportProps,
	ReportStats,
	ReportTable,
	useReportAmount,
} from "@/components/reports/report-layout";
import {
	SpendingTrendsChart,
	seriesFill,
	seriesKey,
	seriesName,
} from "@/components/reports/spending-trends-chart";
import { Button } from "@/components/ui/button";
import type { Month } from "@/lib/contracts/common";
import {
	type SpendingTrendsSeries,
	spendingTrendsTotal,
} from "@/lib/contracts/planning";
import type { ReportDrillDownTargetInput } from "@/lib/contracts/report-drill-down";
import { useSpendingTrends } from "@/lib/hooks/use-reports";

type Filters = ReportDrillDownTargetInput["filters"];
/** The Category Group whose Categories are showing. */
type Selected = Pick<SpendingTrendsSeries, "id" | "name">;

const BACK_ID = "spending-trends-back";
const legendId = (group: Selected) =>
	`spending-trends-legend-${seriesKey(group)}`;

const groupFilters = ({ id }: Selected): Filters => ({
	include: id === null ? { categoryIds: [null] } : { categoryGroupIds: [id] },
});
const categoryFilters = ({ id }: Selected): Filters => ({
	include: { categoryIds: [id] },
});

export function SpendingTrends({
	budgetId,
	currency,
	period,
	filters,
	filtered,
	comparison,
	onIncludeSpendFromGoal,
}: ReportProps) {
	const { data, error } = useSpendingTrends(
		budgetId,
		period,
		filters,
		comparison,
	);
	const money = useReportAmount(currency);
	const figureButton = useReportFigureButton();
	const [selected, setSelected] = useState<Selected | null>(null);
	/** Switching views removes the control that did it, so focus moves here. */
	const focusNext = useRef<string | null>(null);
	const view = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (focusNext.current === null) return;
		// A filter may have removed the target, so the report panel stands in.
		const target =
			document.getElementById(focusNext.current) ??
			view.current?.closest<HTMLElement>('[role="tabpanel"]');
		target?.focus();
		focusNext.current = null;
	});

	if (error) return <ReportError error={error} />;
	if (!data) return <ReportLoading />;

	const matching = filtered ? " matches the filters" : "";
	const offer = data.spendFromGoalHidden && onIncludeSpendFromGoal;
	if (!selected && data.groups.length === 0)
		return (
			<div ref={view}>
				<ReportBody range={data}>
					<ReportEmpty
						onIncludeSpendFromGoal={offer}
					>{`No spending${matching} in this date range.`}</ReportEmpty>
				</ReportBody>
			</div>
		);

	const series: SpendingTrendsSeries[] = selected
		? (data.groups.find(({ id }) => id === selected.id)?.categories ?? [])
		: data.groups;
	const level = selected ? "category" : "group";
	const filtersFor = selected ? categoryFilters : groupFilters;

	function showCategories({ id, name }: Selected) {
		focusNext.current = BACK_ID;
		setSelected({ id, name });
	}

	function showGroups() {
		if (selected) focusNext.current = legendId(selected);
		setSelected(null);
	}

	function segment(item: SpendingTrendsSeries, month: Month) {
		const id = `spending-trends-chart-${level}-${seriesKey(item)}-${month}`;
		if (!selected) {
			return {
				id,
				"aria-description": `Show ${seriesName(item)} Categories`,
				onClick: () => showCategories(item),
			};
		}
		const { description, props } = figureButton({
			id,
			title: `${seriesName(item)}, ${formatReportMonth(month)}`,
			target: { role: "expense", month, filters: categoryFilters(item) },
		});
		return { ...props, "aria-description": description };
	}

	/** A table cell that opens the lines behind it, unless it is zero. */
	const cell = (
		key: string,
		title: string,
		amount: number,
		month: Month | undefined,
		targetFilters: Filters,
	) => (
		<ReportFigure
			key={month ?? "total"}
			id={`spending-trends-table-${level}-${key}-${month ?? "total"}`}
			title={title}
			target={{
				role: "expense",
				...(month && { month }),
				...(targetFilters && { filters: targetFilters }),
			}}
			amount={amount}
		>
			{money(amount)}
		</ReportFigure>
	);
	const sum = (amounts: number[]) =>
		amounts.reduce((total, amount) => total + amount, 0);
	const rows = series.map((item) => {
		const key = seriesKey(item);
		const name = seriesName(item);
		return {
			key,
			cells: [
				name,
				...data.months.map((month, index) =>
					cell(
						key,
						`${name}, ${formatReportMonth(month)}`,
						item.amounts[index] ?? 0,
						month,
						filtersFor(item),
					),
				),
				cell(
					key,
					`${name}, total`,
					sum(item.amounts),
					undefined,
					filtersFor(item),
				),
			],
		};
	});
	const monthTotals = data.months.map((_, index) =>
		sum(series.map((item) => item.amounts[index] ?? 0)),
	);
	const viewFilters = selected ? groupFilters(selected) : undefined;
	const totalTitle = selected
		? `Total ${seriesName(selected)} spending`
		: "Total spending";
	const totalRow = {
		key: "month-totals",
		cells: [
			"Total",
			...data.months.map((month, index) =>
				cell(
					"month-totals",
					`${totalTitle}, ${formatReportMonth(month)}`,
					monthTotals[index] ?? 0,
					month,
					viewFilters,
				),
			),
			cell(
				"month-totals",
				totalTitle,
				sum(monthTotals),
				undefined,
				viewFilters,
			),
		],
	};

	// The whole report's total, whichever Category Group is showing.
	const total = spendingTrendsTotal(data);

	return (
		<div ref={view}>
			<ReportBody range={data}>
				<ReportStats
					comparison={data.comparison}
					currency={currency}
					stats={[
						{
							label: "Total Spending",
							measure: { figure: ({ total }) => total, better: "lower" },
							value: (
								<ReportFigure
									id="spending-trends-total"
									title="Total Spending"
									target={{ role: "expense" }}
									amount={total}
								>
									{money(total)}
								</ReportFigure>
							),
						},
					]}
				/>
				{selected && (
					<Button
						type="button"
						id={BACK_ID}
						variant="outline"
						size="sm"
						onClick={showGroups}
					>
						<ArrowLeft aria-hidden="true" />
						All Category Groups
					</Button>
				)}
				{series.length === 0 ? (
					<ReportEmpty onIncludeSpendFromGoal={offer}>
						{`No spending in ${selected ? seriesName(selected) : ""}${matching} in this date range.`}
					</ReportEmpty>
				) : (
					<>
						<ReportChart
							title={
								selected
									? `${seriesName(selected)} spending by Category`
									: "Spending by Category Group"
							}
						>
							<div className="space-y-3">
								<ul
									aria-label={selected ? "Categories" : "Category Groups"}
									className="flex flex-wrap gap-x-3 gap-y-1 text-xs"
								>
									{series.map((item) => {
										const entry = (
											<>
												<span
													aria-hidden="true"
													className="size-3 shrink-0 rounded-xs"
													style={seriesFill(item.colorIndex)}
												/>
												{seriesName(item)}
											</>
										);
										return (
											<li key={seriesKey(item)}>
												{selected ? (
													<span className="flex items-center gap-1.5 py-1">
														{entry}
													</span>
												) : (
													<button
														type="button"
														id={legendId(item)}
														aria-label={`Show ${seriesName(item)} Categories`}
														onClick={() => showCategories(item)}
														className="flex cursor-pointer items-center gap-1.5 rounded-sm py-1 underline decoration-muted-foreground/60 decoration-dotted underline-offset-4 hover:decoration-solid focus-visible:outline-2 focus-visible:outline-ring"
													>
														{entry}
													</button>
												)}
											</li>
										);
									})}
								</ul>
								<SpendingTrendsChart
									months={data.months}
									series={series}
									money={money}
									segment={segment}
								/>
							</div>
						</ReportChart>
						<ReportTable
							title={
								selected
									? `Monthly ${seriesName(selected)} spending by Category`
									: "Monthly spending by Category Group"
							}
							columns={[
								selected ? "Category" : "Category Group",
								...data.months.map(formatReportMonth),
								"Total",
							]}
							rows={[...rows, totalRow]}
						/>
					</>
				)}
			</ReportBody>
		</div>
	);
}
