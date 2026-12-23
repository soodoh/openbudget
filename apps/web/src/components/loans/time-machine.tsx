import { useMemo, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
	type Month,
	PAYOFF_STRATEGY_LABELS,
	type PayoffStrategy,
} from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import {
	type PayoffPlan,
	ROLLOVER_STRATEGIES,
} from "@/lib/planning/loan-planner";
import {
	BalancePlot,
	BalanceReadout,
	balanceAt,
	balancesAt,
	type ChartSeries,
	FIRST_SHOWN_MONTH,
	MonthSlider,
	monthLabelFrom,
	useMonthValueText,
} from "./balance-chart";

/** Told apart by dash pattern as well as color. */
const LINES: readonly (Pick<ChartSeries, "key" | "line" | "dot"> & {
	strategy: PayoffStrategy;
})[] = [
	{
		strategy: "minimums",
		key: "border-t-2 border-dashed border-muted-foreground",
		line: "stroke-muted-foreground [stroke-dasharray:6_4]",
		dot: "bg-muted-foreground",
	},
	{
		strategy: "avalanche",
		key: "border-t-2 border-dotted border-blue-600 dark:border-blue-500",
		line: "stroke-blue-600 dark:stroke-blue-500 [stroke-dasharray:2_3]",
		dot: "bg-blue-600 dark:bg-blue-500",
	},
	{
		strategy: "snowball",
		key: "border-t-2 border-orange-600",
		line: "stroke-orange-600",
		dot: "bg-orange-600",
	},
];

/**
 * Every plan's total debt by month, and what each debt still owes under
 * **Avalanche** and **Snowball** in the month picked with the **Time Machine
 * Month Scrubber**. It only reads the finished `plans`, and keeps the month to
 * itself, so scrubbing never simulates anything again.
 */
export function TimeMachine({
	plans,
	debts,
	currentMonth,
	currency,
}: {
	plans: Record<PayoffStrategy, PayoffPlan>;
	debts: readonly { id: string; name: string }[];
	currentMonth: Month;
	currency: string;
}) {
	const valueTextFor = useMonthValueText(currency);
	const [picked, setPicked] = useState<number | null>(null);

	// The latest payoff, or as far as a plan that is never debt-free was projected.
	const end = Math.max(
		...Object.values(plans).map(({ months }) => months.length - 1),
	);
	// A shorter range takes the picked month with it, for good.
	if (picked !== null && picked > end) setPicked(end);
	const month = Math.min(picked ?? FIRST_SHOWN_MONTH, end);
	const monthLabel = monthLabelFrom(currentMonth, month);

	// Kept while the month moves, so scrubbing only reads it.
	const series = useMemo(
		() =>
			LINES.map(({ strategy, ...style }) => {
				const plan = plans[strategy];
				const paidOff = plan.payoffMonths !== null;
				return {
					...style,
					name: PAYOFF_STRATEGY_LABELS[strategy],
					values: plan.months.map(({ balances }) =>
						Object.values(balances).reduce((sum, balance) => sum + balance, 0),
					),
					paidOff,
					note: paidOff ? undefined : "never paid off",
				};
			}),
		[plans],
	);
	const shown = balancesAt(series, month);

	return (
		<Card>
			<CardHeader>
				<CardTitle>
					<h3 className="text-sm font-semibold">Time Machine</h3>
				</CardTitle>
				<p className="text-xs text-muted-foreground">
					Pick a month to see what each debt still owes by then.
				</p>
			</CardHeader>
			<CardContent className="space-y-4 text-xs">
				<figure className="space-y-2">
					<figcaption className="font-medium text-muted-foreground">
						Total debt over time
					</figcaption>
					<BalanceReadout
						testId="arena-chart-readout"
						monthLabel={monthLabel}
						shown={shown}
						currency={currency}
					/>
					<BalancePlot
						label="Total remaining debt by month for Minimums Only, Avalanche and Snowball"
						series={series}
						end={end}
						month={month}
						onPick={setPicked}
						currentMonth={currentMonth}
						currency={currency}
					/>
					<MonthSlider
						label="Time Machine month"
						valueText={valueTextFor(monthLabel, shown)}
						end={end}
						month={month}
						onPick={setPicked}
					/>
				</figure>
				<DebtBalances
					plans={plans}
					debts={debts}
					month={month}
					monthLabel={monthLabel}
					currency={currency}
				/>
			</CardContent>
		</Card>
	);
}

function DebtBalances({
	plans,
	debts,
	month,
	monthLabel,
	currency,
}: {
	plans: Record<PayoffStrategy, PayoffPlan>;
	debts: readonly { id: string; name: string }[];
	month: number;
	monthLabel: string;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	return (
		<table className="w-full table-fixed tabular-nums">
			<caption className="sr-only">Balances in {monthLabel}</caption>
			<thead>
				<tr className="border-b align-top">
					<th scope="col" className="py-1.5 text-left font-medium">
						Debt
					</th>
					{ROLLOVER_STRATEGIES.map((strategy) => (
						<th
							key={strategy}
							scope="col"
							className="py-1.5 pl-2 text-right font-medium"
						>
							{PAYOFF_STRATEGY_LABELS[strategy]}
							{plans[strategy].payoffMonths === null && (
								<span className="block font-normal text-muted-foreground">
									Never paid off
								</span>
							)}
						</th>
					))}
				</tr>
			</thead>
			<tbody>
				{debts.map(({ id, name }) => (
					<tr key={id} className="border-b last:border-0">
						<th scope="row" className="truncate py-1.5 text-left font-normal">
							{name}
						</th>
						{ROLLOVER_STRATEGIES.map((strategy) => {
							const { months, payoffMonths } = plans[strategy];
							// A debt paid off before the engine stopped stays paid off.
							const balance = balanceAt(
								months[month]?.balances[id],
								payoffMonths !== null || months.at(-1)?.balances[id] === 0,
							);
							return (
								<td key={strategy} className="py-1.5 pl-2 text-right">
									{balance === null ? (
										<span className="text-muted-foreground">Not projected</span>
									) : balance === 0 ? (
										<span className="inline-block whitespace-nowrap rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
											PAID OFF ✓
										</span>
									) : (
										formatAmount(balance, currency)
									)}
								</td>
							);
						})}
					</tr>
				))}
			</tbody>
		</table>
	);
}
