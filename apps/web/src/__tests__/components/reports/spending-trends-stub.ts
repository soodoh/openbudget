import type { ReportHandler } from "@/__tests__/components/reports/report-stub";
import type { SpendingTrendsReport } from "@/lib/contracts/planning";

type Trends = Pick<SpendingTrendsReport, "months" | "groups" | "comparison">;

export const MAY_TRENDS: Trends = {
	months: ["2026-05"],
	groups: [
		{
			id: "food",
			name: "Food",
			colorIndex: 0,
			amounts: [12050],
			categories: [
				{ id: "dining", name: "Dining Out", colorIndex: 0, amounts: [12050] },
			],
		},
	],
};

export function spendingTrendsStub(
	trends: (params: URLSearchParams) => Trends = () => MAY_TRENDS,
): ReportHandler {
	return (params, range) => ({ ...range, ...trends(params) });
}
