import type { ReportHandler } from "@/__tests__/components/reports/report-stub";
import type { SpendingBreakdownReport } from "@/lib/contracts/planning";
import type { ReportComparisonKind } from "@/lib/contracts/report-comparison";

/**
 * May's spending, all on Dining Out, with no positive inflows or comparison
 * unless given. `comparison` answers by the kind the request asks for.
 */
export function spendingBreakdownStub({
	comparison,
	...overrides
}: Partial<
	Pick<
		SpendingBreakdownReport,
		"positiveInflowCategories" | "total" | "items" | "spendFromGoalHidden"
	> & {
		comparison: (
			kind: ReportComparisonKind,
		) => SpendingBreakdownReport["comparison"];
	}
> = {}): ReportHandler {
	return (params, range) => ({
		...range,
		total: 12050,
		items: [
			{ categoryId: "dining", categoryName: "Dining Out", amount: 12050 },
		],
		positiveInflowCategories: [],
		comparison: comparison?.(params.get("comparison") as ReportComparisonKind),
		...overrides,
	});
}
