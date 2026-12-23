import {
	MAY,
	type ReportHandler,
} from "@/__tests__/components/reports/report-stub";
import type { ReportDrillDown } from "@/lib/contracts/report-drill-down";

const drillDownRow = {
	splitId: null,
	accountId: "checking",
	accountName: "Checking",
	payeeName: "Store A",
	isTransfer: false,
	categoryName: "Dining Out",
	memo: null,
	reviewStatus: "reviewed" as const,
	tags: [],
	goalLink: null,
};
/** Three lines behind Dining Out's $120.50; the last is one line of a split. */
export const DRILL_DOWN: ReportDrillDown = {
	...MAY,
	total: 12050,
	count: 3,
	matchCount: 3,
	rows: [
		{
			...drillDownRow,
			id: "bought",
			transactionId: "bought",
			date: "2026-05-12",
			amount: -13050,
			memo: "Anniversary",
			reviewStatus: "needs_review",
			tags: [{ id: "trip", name: "Trip", color: "blue", isArchived: false }],
		},
		{
			...drillDownRow,
			id: "refund",
			transactionId: "refund",
			date: "2026-05-11",
			amount: 3000,
		},
		{
			...drillDownRow,
			id: "split-line",
			transactionId: "split-parent",
			splitId: "split-line",
			date: "2026-05-05",
			accountId: "visa",
			accountName: "Visa",
			payeeName: null,
			amount: -2000,
		},
	],
	nextCursor: null,
};

export function drillDownStub(
	drillDown: (params: URLSearchParams) => ReportDrillDown = () => DRILL_DOWN,
): ReportHandler {
	return (params) => drillDown(params);
}
