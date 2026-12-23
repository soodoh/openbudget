import { useState } from "react";
import type { Minor, Month } from "@/lib/contracts/common";
import type { LoanAmortization } from "@/lib/planning/loan-planner";
import {
	BalancePlot,
	BalanceReadout,
	balancesAt,
	type ChartSeries,
	FIRST_SHOWN_MONTH,
	MonthSlider,
	monthLabelFrom,
	useMonthValueText,
} from "./balance-chart";

/**
 * What is owed month by month at the minimum payment ("Current") and on the
 * simulated plan. Pointing at the plot or moving the month slider shows both
 * balances for that month.
 */
export function LoanBalanceChart({
	loanName,
	debtBalance,
	currentMonth,
	baseline,
	simulated,
	currency,
}: {
	loanName: string;
	debtBalance: Minor;
	currentMonth: Month;
	baseline: LoanAmortization;
	simulated: LoanAmortization;
	currency: string;
}) {
	const valueTextFor = useMonthValueText(currency);
	const [picked, setPicked] = useState<number | null>(null);

	// A plan that never ends has no last month of its own to draw to.
	const end =
		baseline.payoffMonths ??
		simulated.payoffMonths ??
		simulated.schedule.length;
	const balances = ({ schedule }: LoanAmortization) => [
		debtBalance,
		...schedule.slice(0, end).map(({ endingBalance }) => endingBalance),
	];
	const month = Math.min(picked ?? FIRST_SHOWN_MONTH, end);
	const monthLabel = monthLabelFrom(currentMonth, month);

	// Current comes first, so it stays visible where the two meet.
	const series: ChartSeries[] = [
		{
			name: "Current",
			values: balances(baseline),
			paidOff: baseline.payoffMonths !== null,
			key: "border-t-2 border-dashed border-muted-foreground",
			line: "stroke-muted-foreground [stroke-dasharray:5_4]",
			dot: "bg-muted-foreground",
		},
		{
			name: "Simulated",
			values: balances(simulated),
			paidOff: simulated.payoffMonths !== null,
			key: "border-t-2 border-emerald-600 dark:border-emerald-500",
			line: "stroke-emerald-600 dark:stroke-emerald-500",
			dot: "bg-emerald-600 dark:bg-emerald-500",
		},
	];
	const shown = balancesAt(series, month);

	return (
		<figure className="space-y-2">
			<figcaption className="font-medium text-muted-foreground">
				Balance over time
			</figcaption>
			<BalanceReadout
				testId="loan-chart-readout"
				monthLabel={monthLabel}
				shown={shown}
				currency={currency}
			/>
			<BalancePlot
				label={`Current and simulated balance of ${loanName} by month`}
				series={series}
				end={end}
				month={month}
				onPick={setPicked}
				currentMonth={currentMonth}
				currency={currency}
			/>
			<MonthSlider
				label="Chart month"
				valueText={valueTextFor(monthLabel, shown)}
				end={end}
				month={month}
				onPick={setPicked}
			/>
		</figure>
	);
}
