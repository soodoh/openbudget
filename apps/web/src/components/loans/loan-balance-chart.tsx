import { useState } from "react";
import { formatGoalMonth } from "@/components/goals/goal-projection-chart";
import { addMonths, type Minor, type Month } from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";
import type { LoanAmortization } from "@/lib/planning/loan-planner";

/** The month shown until one is picked. */
const FIRST_SHOWN_MONTH = 12;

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
	const formatAmount = useFormatAmount();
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
	const current = balances(baseline);
	const planned = balances(simulated);
	const top = Math.max(...current, ...planned);

	const month = Math.min(picked ?? FIRST_SHOWN_MONTH, end);
	const monthLabel = (offset: number) =>
		formatGoalMonth(addMonths(currentMonth, offset));
	const x = (offset: number) => (offset / end) * 100;
	const y = (balance: Minor) => 100 - (balance / top) * 100;
	const path = (series: Minor[]) =>
		series
			.map(
				(balance, offset) =>
					`${offset === 0 ? "M" : "L"}${x(offset).toFixed(2)},${y(balance).toFixed(2)}`,
			)
			.join(" ");

	const series = [
		{
			name: "Current",
			plan: baseline,
			values: current,
			key: "border-t-2 border-dashed border-muted-foreground",
			line: "stroke-muted-foreground [stroke-dasharray:5_4]",
			dot: "bg-muted-foreground",
		},
		{
			name: "Simulated",
			plan: simulated,
			values: planned,
			key: "border-t-2 border-emerald-600 dark:border-emerald-500",
			line: "stroke-emerald-600 dark:stroke-emerald-500",
			dot: "bg-emerald-600 dark:bg-emerald-500",
		},
	];

	// Past its last row a paid-off plan owes nothing. One that is never paid off
	// is unknown there, because the engine stopped projecting it.
	const shown = series.map((line) => ({
		...line,
		balance: line.values[month] ?? (line.plan.payoffMonths === null ? null : 0),
	}));
	const valueText = shown
		.map(({ name, balance }) => {
			const amount =
				balance === null ? "not projected" : formatAmount(balance, currency);
			return `${name.toLowerCase()} ${amount}`;
		})
		.join(", ");

	return (
		<figure className="space-y-2">
			<figcaption className="font-medium text-muted-foreground">
				Balance over time
			</figcaption>
			<div
				data-testid="loan-chart-readout"
				className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums"
			>
				<span className="font-medium">{monthLabel(month)}</span>
				{shown.map(({ name, balance, key }) => (
					<span key={name} className="inline-flex items-center gap-1.5">
						<span aria-hidden="true" className={`w-4 ${key}`} />
						<span className="text-muted-foreground">{name} </span>
						<strong>
							{balance === null ? "—" : formatAmount(balance, currency)}
						</strong>
					</span>
				))}
			</div>

			<div className="grid grid-cols-[auto_1fr] gap-x-2">
				<div className="flex h-44 flex-col justify-between text-right text-[10px] leading-none text-muted-foreground tabular-nums">
					{[top, Math.round(top / 2), 0].map((tick) => (
						<span key={tick}>{formatAmount(tick, currency)}</span>
					))}
				</div>
				<div
					role="img"
					aria-label={`Current and simulated balance of ${loanName} by month`}
					className="relative h-44"
					onPointerMove={(event) => {
						const box = event.currentTarget.getBoundingClientRect();
						const share = (event.clientX - box.left) / box.width;
						setPicked(Math.round(Math.min(1, Math.max(0, share)) * end));
					}}
				>
					<svg
						viewBox="0 0 100 100"
						preserveAspectRatio="none"
						aria-hidden="true"
						className="h-full w-full overflow-visible"
					>
						{[0, 50, 100].map((line) => (
							<line
								key={line}
								x1={0}
								x2={100}
								y1={line}
								y2={line}
								className="stroke-border"
								vectorEffect="non-scaling-stroke"
							/>
						))}
						{/* Current goes on top, so it stays visible where the two meet. */}
						{[...series].reverse().map(({ name, values, line }) => (
							<path
								key={name}
								d={path(values)}
								fill="none"
								strokeWidth={2}
								className={line}
								vectorEffect="non-scaling-stroke"
							/>
						))}
					</svg>
					<div
						aria-hidden="true"
						className="pointer-events-none absolute inset-y-0 w-px bg-foreground/30"
						style={{ left: `${x(month)}%` }}
					/>
					{shown.map(
						({ name, balance, dot }) =>
							balance !== null && (
								<div
									key={name}
									aria-hidden="true"
									className={`pointer-events-none absolute size-2 -translate-1/2 rounded-full ring-2 ring-card ${dot}`}
									style={{ left: `${x(month)}%`, top: `${y(balance)}%` }}
								/>
							),
					)}
				</div>
				<div className="col-start-2 flex justify-between pt-1 text-[10px] text-muted-foreground">
					<span>{monthLabel(0)}</span>
					<span>{monthLabel(end)}</span>
				</div>
			</div>

			<input
				type="range"
				aria-label="Chart month"
				aria-valuetext={`${monthLabel(month)}: ${valueText}`}
				min={0}
				max={end}
				value={month}
				onChange={(event) => setPicked(Number(event.target.value))}
				className="w-full accent-primary"
			/>
		</figure>
	);
}
