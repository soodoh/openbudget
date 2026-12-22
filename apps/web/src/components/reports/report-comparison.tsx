import { ArrowDown, ArrowUp, Minus } from "lucide-react";
import { useId } from "react";
import {
	formatReportDateRange,
	formatReportDay,
	useReportAmount,
} from "@/components/reports/report-layout";
import type { Minor } from "@/lib/contracts/common";
import {
	REPORT_COMPARISON_KINDS,
	REPORT_COMPARISON_LABELS,
	type ReportComparison,
	type ReportComparisonKind,
	reportChange,
} from "@/lib/contracts/report-comparison";

/** What a headline figure compares, and which direction is good news. */
export type ReportMeasure<Figure extends string> = {
	better: "higher" | "lower";
} & (
	| { figure: (figures: Record<Figure, Minor>) => Minor }
	/** Changes in percentage points; `null` when there is no rate. */
	| { rate: (figures: Record<Figure, Minor>) => number | null }
);

const changePercentFormatter = new Intl.NumberFormat("en-US", {
	style: "percent",
	maximumFractionDigits: 1,
	signDisplay: "exceptZero",
});
const pointsFormatter = new Intl.NumberFormat("en-US", {
	maximumFractionDigits: 1,
	signDisplay: "exceptZero",
});

export function ReportComparisonSelect({
	value,
	onChange,
}: {
	value: ReportComparisonKind;
	onChange: (kind: ReportComparisonKind) => void;
}) {
	const id = useId();
	return (
		<div className="flex items-center gap-2 text-sm">
			{/* Phones have no room for it beside the select. */}
			<label htmlFor={id} className="text-muted-foreground max-sm:sr-only">
				Compare with
			</label>
			<select
				id={id}
				value={value}
				onChange={(event) =>
					onChange(event.target.value as ReportComparisonKind)
				}
				className="h-8 rounded-lg border border-input bg-background px-2 outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
			>
				{REPORT_COMPARISON_KINDS.map((kind) => (
					<option key={kind} value={kind}>
						{REPORT_COMPARISON_LABELS[kind]}
					</option>
				))}
			</select>
		</div>
	);
}

/** How one headline figure changed: the signed change, and whether it is good. */
export function ReportChange<Figure extends string>({
	comparison,
	measure,
	currency,
}: {
	comparison: ReportComparison<Figure>;
	measure: ReportMeasure<Figure>;
	currency: string;
}) {
	const money = useReportAmount(currency);
	if (comparison.status !== "compared") {
		return (
			<span className="text-muted-foreground">
				{comparison.status === "not_started"
					? "Nothing to compare yet"
					: "No earlier data"}
			</span>
		);
	}
	const { current, earlier } = comparison;

	let text: string;
	/** The sign of the change, or `null` when there is none to judge. */
	let direction: number | null;
	if ("rate" in measure) {
		const now = measure.rate(current);
		const then = measure.rate(earlier);
		// Rounded as shown, so a change that reads as none isn't judged.
		const points =
			now === null || then === null
				? null
				: Math.round((now - then) * 1000) / 10;
		text = points === null ? "—" : `${pointsFormatter.format(points)} pp`;
		direction = points === null ? null : Math.sign(points);
	} else {
		const { amount, ratio } = reportChange(
			measure.figure(current),
			measure.figure(earlier),
		);
		const sign = amount > 0 ? "+" : amount < 0 ? "-" : "";
		text = `${sign}${money(Math.abs(amount))} (${ratio === null ? "—" : changePercentFormatter.format(ratio)})`;
		direction = Math.sign(amount);
	}
	if (direction === null) return <span>{text}</span>;

	const favorable = direction > 0 === (measure.better === "higher");
	const [Icon, verdict, color] =
		direction === 0
			? ([Minus, "No change", "text-muted-foreground"] as const)
			: ([
					direction > 0 ? ArrowUp : ArrowDown,
					favorable ? "Favorable" : "Unfavorable",
					favorable
						? "text-emerald-700 dark:text-emerald-300"
						: "text-destructive",
				] as const);
	return (
		<span className={`flex flex-wrap items-center gap-x-1.5 ${color}`}>
			<Icon aria-hidden="true" className="size-3.5 shrink-0" />
			<span>{text}</span>
			<span>{verdict}</span>
		</span>
	);
}

/** Names the dates each side of the comparison used. */
export function ReportComparedDates({
	comparison,
	balances,
}: {
	comparison: ReportComparison;
	balances: boolean;
}) {
	if (comparison.status !== "compared") return null;
	const { range, earlierRanges } = comparison;
	const dates = balances
		? ({ endDate }: { endDate: string }) => formatReportDay(endDate)
		: formatReportDateRange;
	const earlier = earlierRanges.map(dates).join("; ");
	return (
		<p className="text-sm text-muted-foreground">
			{balances ? "Comparing balances on " : "Comparing "}
			{dates(range)}
			{earlierRanges.length > 1 ? " with the average of " : " with "}
			{earlier}
		</p>
	);
}
