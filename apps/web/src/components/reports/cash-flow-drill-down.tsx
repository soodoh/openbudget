import { findCashFlowFigure } from "@/components/reports/cash-flow-figures";
import { DrillDownDrawer } from "@/components/reports/drill-down-drawer";
import type { CashFlowGrouping } from "@/lib/contracts/cash-flow";
import type { ReportComparisonKind } from "@/lib/contracts/report-comparison";
import { useCashFlow } from "@/lib/hooks/use-reports";

/**
 * The drawer for a Cash Flow figure. It takes the target from the report on
 * screen, not from when the figure was clicked, and waits for that report to
 * load, so new filters or dates are never paired with an old target.
 */
export function CashFlowDrillDown({
	grouping,
	comparison,
	...props
}: Omit<
	React.ComponentProps<typeof DrillDownDrawer>,
	"target" | "targetError" | "gone"
> & {
	grouping: CashFlowGrouping;
	comparison: ReportComparisonKind;
}) {
	const { budgetId, period, filters, figure } = props;
	const { data: report, error } = useCashFlow(
		budgetId,
		period,
		filters,
		grouping,
		comparison,
		// The view beside it has just loaded the same report.
		{ refetchOnMount: false },
	);
	const current =
		report && !error ? findCashFlowFigure(report, figure.id) : undefined;
	return (
		<DrillDownDrawer
			{...props}
			target={current?.target ?? null}
			targetError={error}
			gone={report !== undefined && !error && !current}
		/>
	);
}
