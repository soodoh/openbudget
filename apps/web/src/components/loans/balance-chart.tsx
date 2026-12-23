import { formatGoalMonth } from "@/components/goals/goal-projection-chart";
import { addMonths, type Minor, type Month } from "@/lib/contracts/common";
import { useFormatAmount } from "@/lib/hide-amounts";

/** The pieces the **Loan Planner**'s balance-by-month charts are built from. */

/** The month a chart shows until one is picked. */
export const FIRST_SHOWN_MONTH = 12;

export interface ChartSeries {
	name: string;
	/** What is owed, indexed by months from the current one. */
	values: readonly Minor[];
	/** Whether the plan behind it ends debt-free. */
	paidOff: boolean;
	/** Classes for the legend key, the plotted line and its dot. */
	key: string;
	line: string;
	dot: string;
}

/**
 * Past its last projected month a paid-off plan owes nothing. One that is never
 * paid off is unknown there, because the engine stopped projecting it: null.
 */
export function balanceAt(
	projected: Minor | undefined,
	paidOff: boolean,
): Minor | null {
	return projected ?? (paidOff ? 0 : null);
}

/** Every series' balance in one month, as the legend and the dots show it. */
export function balancesAt<Series extends ChartSeries>(
	series: readonly Series[],
	month: number,
) {
	return series.map((line) => ({
		...line,
		balance: balanceAt(line.values[month], line.paidOff),
	}));
}

/** The month and every balance in it, for the month slider to announce. */
export function useMonthValueText(currency: string) {
	const formatAmount = useFormatAmount();
	return (
		monthLabel: string,
		shown: readonly { name: string; balance: Minor | null }[],
	) => {
		const balances = shown
			.map(({ name, balance }) => {
				const amount =
					balance === null ? "not projected" : formatAmount(balance, currency);
				return `${name.toLowerCase()} ${amount}`;
			})
			.join(", ");
		return `${monthLabel}: ${balances}`;
	};
}

export function monthLabelFrom(currentMonth: Month, offset: number): string {
	return formatGoalMonth(addMonths(currentMonth, offset));
}

/** The legend, which also reads out the month the chart marks. */
export function BalanceReadout({
	testId,
	monthLabel,
	shown,
	currency,
}: {
	testId: string;
	monthLabel: string;
	shown: readonly (ChartSeries & { balance: Minor | null; note?: string })[];
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	return (
		<div
			data-testid={testId}
			className="flex flex-wrap items-center gap-x-4 gap-y-1 tabular-nums"
		>
			<span className="font-medium">{monthLabel}</span>
			{shown.map(({ name, balance, key, note }) => (
				<span key={name} className="inline-flex items-center gap-1.5">
					<span aria-hidden="true" className={`w-4 ${key}`} />
					<span className="text-muted-foreground">{name} </span>
					<strong>
						{balance === null ? "—" : formatAmount(balance, currency)}
					</strong>
					{note && <span className="text-muted-foreground"> ({note})</span>}
				</span>
			))}
		</div>
	);
}

/**
 * One line per series over the months up to `end`, with `month` marked. Pointing
 * at the plot picks a month. Earlier series are drawn on top of later ones.
 */
export function BalancePlot({
	label,
	series,
	end,
	month,
	onPick,
	currentMonth,
	currency,
}: {
	label: string;
	series: readonly ChartSeries[];
	end: number;
	month: number;
	onPick: (month: number) => void;
	currentMonth: Month;
	currency: string;
}) {
	const formatAmount = useFormatAmount();
	const top = Math.max(...series.flatMap(({ values }) => values));
	const x = (offset: number) => (offset / end) * 100;
	const y = (balance: Minor) => 100 - (balance / top) * 100;
	const path = (values: readonly Minor[]) =>
		values
			.map(
				(balance, offset) =>
					`${offset === 0 ? "M" : "L"}${x(offset).toFixed(2)},${y(balance).toFixed(2)}`,
			)
			.join(" ");

	return (
		<div className="grid grid-cols-[auto_1fr] gap-x-2">
			<div className="flex h-44 flex-col justify-between text-right text-[10px] leading-none text-muted-foreground tabular-nums">
				{[top, Math.round(top / 2), 0].map((tick) => (
					<span key={tick}>{formatAmount(tick, currency)}</span>
				))}
			</div>
			<div
				role="img"
				aria-label={label}
				className="relative h-44"
				onPointerMove={(event) => {
					const box = event.currentTarget.getBoundingClientRect();
					const share = (event.clientX - box.left) / box.width;
					onPick(Math.round(Math.min(1, Math.max(0, share)) * end));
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
					data-testid="chart-month-marker"
					className="pointer-events-none absolute inset-y-0 w-px bg-foreground/30"
					style={{ left: `${x(month)}%` }}
				/>
				{balancesAt(series, month).map(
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
				<span>{monthLabelFrom(currentMonth, 0)}</span>
				<span>{monthLabelFrom(currentMonth, end)}</span>
			</div>
		</div>
	);
}

export function MonthSlider({
	label,
	valueText,
	end,
	month,
	onPick,
}: {
	label: string;
	valueText: string;
	end: number;
	month: number;
	onPick: (month: number) => void;
}) {
	return (
		<input
			type="range"
			aria-label={label}
			aria-valuetext={valueText}
			min={0}
			max={end}
			value={month}
			onChange={(event) => onPick(Number(event.target.value))}
			className="w-full accent-primary"
		/>
	);
}
