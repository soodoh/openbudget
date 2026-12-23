/** Labels and figures that a report on screen and its export must share. */
import type { CashFlowNode, CashFlowReport } from "./cash-flow";
import {
	DASHBOARD_ACCOUNT_FAMILIES,
	type DashboardAccountFamily,
	type Minor,
} from "./common";
import type { IncomeExpenseIncomeRow, NetWorthPoint } from "./planning";

const percentFormatter = new Intl.NumberFormat("en-US", {
	style: "percent",
	maximumFractionDigits: 1,
});

export function formatReportPercent(ratio: number) {
	return percentFormatter.format(ratio);
}

/** The `--series-*` tokens, whose order keeps neighbors apart. */
export const REPORT_SERIES_COLORS = 8;

/**
 * The color of the Category Group or Category at one place in the Budget's
 * order, so it is the same in every report. Uncategorized (`null`) is gray.
 */
export function reportSeriesColor(colorIndex: number | null): string {
	return colorIndex === null
		? "var(--muted-foreground)"
		: `var(--series-${(colorIndex % REPORT_SERIES_COLORS) + 1})`;
}

export function incomeRowName({
	source,
	name,
}: Pick<IncomeExpenseIncomeRow, "source" | "name">): string {
	return name ?? (source === "payee" ? "No Payee" : "Uncategorized Income");
}

/**
 * What the Flow Breakdown lists: where the Cash Pool's money goes, and the
 * Deficit that tops it up.
 */
export function cashFlowBreakdownNodes({
	nodes,
	links,
}: Pick<CashFlowReport, "nodes" | "links">): CashFlowNode[] {
	const poolId = nodes.find(({ kind }) => kind === "pool")?.id;
	const fed = new Set(
		links
			.filter(({ sourceId }) => sourceId === poolId)
			.map(({ targetId }) => targetId),
	);
	return nodes.filter(({ id, kind }) => kind === "deficit" || fed.has(id));
}

export type NetWorthSide = "assets" | "liabilities";

export function netWorthFamilyAmount(
	point: NetWorthPoint,
	family: DashboardAccountFamily,
	side: NetWorthSide,
): Minor {
	return point.families.find((entry) => entry.family === family)?.[side] ?? 0;
}

/** The families that have any of one side at any point. */
export function netWorthFamilies(
	points: NetWorthPoint[],
	side: NetWorthSide,
): DashboardAccountFamily[] {
	return DASHBOARD_ACCOUNT_FAMILIES.filter((family) =>
		points.some((point) => netWorthFamilyAmount(point, family, side) !== 0),
	);
}
