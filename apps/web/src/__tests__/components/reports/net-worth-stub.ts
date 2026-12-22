import type { ReportHandler } from "@/__tests__/components/reports/report-stub";
import type { NetWorthPoint, NetWorthReport } from "@/lib/contracts/planning";

const MAY_NET_WORTH: NetWorthPoint[] = [
	{
		month: "2026-05",
		isToday: false,
		assets: 75000,
		liabilities: 20000,
		netWorth: 55000,
		families: [
			{ family: "cash", assets: 75000, liabilities: 0 },
			{ family: "credit_cards", assets: 0, liabilities: 20000 },
		],
	},
];

export function netWorthStub({
	points = MAY_NET_WORTH,
	comparison,
}: Partial<Pick<NetWorthReport, "points" | "comparison">> = {}): ReportHandler {
	return (_params, range) => ({ ...range, points, comparison });
}
