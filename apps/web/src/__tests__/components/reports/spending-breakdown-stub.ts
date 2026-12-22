import type { ReportHandler } from "@/__tests__/components/reports/report-stub";
import type { SpendingBreakdownReport } from "@/lib/contracts/planning";

/** May's spending, all on Dining Out, and no positive inflows unless given. */
export function spendingBreakdownStub(
	overrides: Partial<
		Pick<SpendingBreakdownReport, "positiveInflowCategories">
	> = {},
): ReportHandler {
	return (_params, range) => ({
		...range,
		total: 12050,
		items: [
			{ categoryId: "dining", categoryName: "Dining Out", amount: 12050 },
		],
		positiveInflowCategories: [],
		...overrides,
	});
}
