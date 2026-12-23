import {
	MAY,
	type ReportHandler,
} from "@/__tests__/components/reports/report-stub";
import type {
	CashFlowLink,
	CashFlowNode,
	CashFlowReport,
} from "@/lib/contracts/cash-flow";

type Band = Pick<CashFlowNode, "id" | "label" | "amount" | "kind"> &
	Partial<CashFlowNode>;

/** A report whose totals, shares and ribbons follow from its two outer columns. */
export function makeCashFlow(
	sources: Band[],
	uses: Band[],
	overrides: Partial<CashFlowReport> = {},
): CashFlowReport {
	const sum = (bands: Band[], kinds: CashFlowNode["kind"][]) =>
		bands
			.filter(({ kind }) => kinds.includes(kind))
			.reduce((total, { amount }) => total + amount, 0);
	const totalIncome = sum(sources, ["income"]);
	const deficit = sum(sources, ["deficit"]);
	const surplus = sum(uses, ["savings"]);
	const totalFlow = totalIncome + deficit;
	const node = (band: Band, column: number): CashFlowNode => ({
		color: "var(--series-1)",
		transactionCount: 1,
		drillDown: {},
		...band,
		column,
		percentOfFlow: (band.amount / totalFlow) * 100,
	});
	const pool = node(
		{ id: "pool", label: "Cash Pool", amount: totalFlow, kind: "pool" },
		1,
	);
	const link = (from: Band, to: Band, outer: Band): CashFlowLink => ({
		id: `${from.id}->${to.id}`,
		sourceId: from.id,
		targetId: to.id,
		label: `${from.label} → ${to.label}`,
		amount: outer.amount,
		color: "var(--series-1)",
		transactionCount: outer.transactionCount ?? 1,
		drillDown: {},
	});
	return {
		...MAY,
		totalIncome,
		totalExpenses: totalFlow - surplus,
		deficit,
		surplus,
		totalFlow,
		savingsRate: totalIncome > 0 ? (surplus - deficit) / totalIncome : null,
		nodes:
			totalFlow === 0
				? []
				: [
						...sources.map((band) => node(band, 0)),
						pool,
						...uses.map((band) => node(band, 2)),
					],
		links: [
			...sources.map((band) => link(band, pool, band)),
			...uses.map((band) => link(pool, band, band)),
		],
		excludedCounts: {
			transfers: 0,
			creditCardPayments: 0,
			pending: 0,
			hidden: 0,
		},
		...overrides,
	};
}

/** A function answers by the request's query, such as its `grouping`. */
export function cashFlowStub(
	report:
		| CashFlowReport
		| ((params: URLSearchParams) => CashFlowReport) = makeCashFlow(
		[{ id: "acme", label: "Acme", amount: 25_000, kind: "income" }],
		[
			{ id: "food", label: "Food", amount: 12_050, kind: "group" },
			{ id: "savings", label: "Net Savings", amount: 12_950, kind: "savings" },
		],
	),
): ReportHandler {
	return (params, range) => ({
		...(typeof report === "function" ? report(params) : report),
		...range,
	});
}
