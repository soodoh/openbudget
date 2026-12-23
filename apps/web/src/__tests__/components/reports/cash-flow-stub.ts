import {
	MAY,
	type ReportHandler,
} from "@/__tests__/components/reports/report-stub";
import type {
	CashFlowDrillDownTarget,
	CashFlowGroupBreakdown,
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
		color: outer.color ?? "var(--series-1)",
		transactionCount: outer.transactionCount ?? 1,
		drillDown: outer.drillDown ?? {},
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
		groups: [],
		excludedCounts: {
			transfers: 0,
			creditCardPayments: 0,
			pending: 0,
			hidden: 0,
			spendFromGoal: 0,
			spendFromGoalAmount: 0,
		},
		positiveInflowCategories: [],
		...overrides,
	};
}

/** The target the service gives a band of spending. */
const netSpending = (
	include: NonNullable<CashFlowDrillDownTarget["filters"]>["include"],
): CashFlowDrillDownTarget => ({ role: "net_spending", filters: { include } });

type Leaf = Pick<CashFlowNode, "id" | "label" | "amount">;

const leaf = (label: string, amount: number): Leaf => ({
	id: `category:${label.toLowerCase()}`,
	label,
	amount,
});

/** A group of `report` apart from the rest, with `leaves` as its Categories. */
function groupBreakdown(
	report: CashFlowReport,
	group: CashFlowNode,
	leaves: Leaf[],
): CashFlowGroupBreakdown {
	const pool = report.nodes.find(({ kind }) => kind === "pool") as CashFlowNode;
	const link = (
		from: CashFlowNode,
		to: CashFlowNode,
		outer: CashFlowNode,
	): CashFlowLink => ({
		id: `${from.id}->${to.id}`,
		sourceId: from.id,
		targetId: to.id,
		label: `${from.label} → ${to.label}`,
		amount: outer.amount,
		color: outer.color,
		transactionCount: outer.transactionCount,
		drillDown: outer.drillDown,
	});
	const categories = leaves.map(
		(band): CashFlowNode => ({
			...band,
			kind: "category",
			column: 3,
			groupId: group.groupId,
			sublabel: group.label,
			color: group.color,
			transactionCount: 1,
			drillDown: netSpending({ categoryIds: [band.id.split(":")[1]] }),
			percentOfFlow: (band.amount / report.totalFlow) * 100,
		}),
	);
	return {
		group,
		categories,
		links: [
			link(pool, group, group),
			...categories.map((category) => link(group, category, category)),
		],
	};
}

/**
 * March's worked example by Flex Bucket: Lifestyle's Dining is Flex, and its
 * Travel, a Spend from Goal purchase, is Non-Monthly.
 */
export function makeFlexCashFlow(includeSpendFromGoal: boolean) {
	const home = { groupId: "home", label: "Home", amount: 220_000 };
	const dining = { groupId: "lifestyle", label: "Lifestyle", amount: 120_000 };
	const travel = { ...dining, amount: 100_000 };
	const salary = { id: "salary", label: "Salary", amount: 400_000 };
	const savings = { id: "savings", label: "Net Savings", amount: 60_000 };
	const bucket = (
		flexBucket: "fixed" | "non_monthly" | "flex",
		label: string,
		amount: number,
	) => ({
		id: `bucket:${flexBucket}`,
		label,
		amount,
		kind: "bucket" as const,
		drillDown: netSpending({ flexBuckets: [flexBucket] }),
	});
	const fixed = {
		...bucket("fixed", "Fixed", home.amount),
		color: "var(--series-3)",
	};
	const nonMonthly = {
		...bucket("non_monthly", "Non-Monthly", travel.amount),
		color: "var(--series-7)",
	};
	const flex = bucket("flex", "Flex", dining.amount);
	const balanced = makeCashFlow(
		[
			{ ...salary, kind: "income" },
			...(includeSpendFromGoal
				? [
						{
							id: "deficit",
							label: "Deficit (From Cash / Savings)",
							amount: 40_000,
							kind: "deficit" as const,
						},
					]
				: []),
		],
		[
			fixed,
			...(includeSpendFromGoal ? [nonMonthly] : []),
			flex,
			...(includeSpendFromGoal
				? []
				: [{ ...savings, kind: "savings" as const }]),
		],
	);
	/** As a breakdown places them; among the report's nodes they move right. */
	const groups = [
		home,
		{ ...dining, amount: includeSpendFromGoal ? 220_000 : 120_000 },
	].map(
		(band): CashFlowNode => ({
			...band,
			id: `group:${band.groupId}`,
			kind: "group",
			column: 2,
			color: "var(--series-2)",
			transactionCount: 1,
			drillDown: netSpending({ categoryGroupIds: [band.groupId] }),
			percentOfFlow: (band.amount / balanced.totalFlow) * 100,
		}),
	);
	const bucketLink = (
		from: ReturnType<typeof bucket>,
		to: typeof home,
	): CashFlowLink => ({
		id: `${from.id}->group:${to.groupId}`,
		sourceId: from.id,
		targetId: `group:${to.groupId}`,
		label: `${from.label} → ${to.label}`,
		amount: to.amount,
		color: "var(--series-2)",
		transactionCount: 1,
		drillDown: netSpending({
			...from.drillDown.filters?.include,
			categoryGroupIds: [to.groupId],
		}),
	});
	const leaves: Record<string, Leaf[]> = {
		home: [leaf("Rent", 220_000)],
		lifestyle: [
			leaf("Dining", 120_000),
			...(includeSpendFromGoal ? [leaf("Travel", 100_000)] : []),
		],
	};
	return {
		...balanced,
		groups: groups.map((group) =>
			groupBreakdown(balanced, group, leaves[group.groupId as string]),
		),
		nodes: [
			...balanced.nodes.filter(({ kind }) => kind !== "savings"),
			...groups.map((group) => ({ ...group, column: 3 })),
			...balanced.nodes
				.filter(({ kind }) => kind === "savings")
				.map((node) => ({ ...node, column: 3 })),
		],
		links: [
			...balanced.links,
			bucketLink(fixed, home),
			...(includeSpendFromGoal ? [bucketLink(nonMonthly, travel)] : []),
			bucketLink(flex, dining),
		],
		excludedCounts: {
			transfers: 2,
			creditCardPayments: 1,
			pending: 3,
			hidden: 0,
			spendFromGoal: includeSpendFromGoal ? 0 : 1,
			spendFromGoalAmount: includeSpendFromGoal ? 0 : 100_000,
		},
		positiveInflowCategories: [
			{
				categoryId: "clothing",
				categoryName: "Clothing",
				groupName: "Lifestyle",
				amount: 10_000,
				transactionCount: 2,
				drillDown: {
					role: "net_inflow",
					filters: { include: { categoryIds: ["clothing"] } },
				},
			},
		],
	} satisfies CashFlowReport;
}

/**
 * March's worked example: Living and Food beside Net Savings, and Home Supplies
 * refunded past what it spent. `group_to_category` adds the leaf column.
 */
export function makeGroupedCashFlow(
	grouping: "category_group" | "group_to_category" = "category_group",
	{ livingName = "Living" }: { livingName?: string } = {},
): CashFlowReport {
	const spending = [
		{
			groupId: "living",
			label: livingName,
			amount: 230_000,
			color: "var(--series-1)",
			leaves: [leaf("Rent", 200_000), leaf("Utilities", 30_000)],
		},
		{
			groupId: "food",
			label: "Food",
			amount: 90_000,
			color: "var(--series-2)",
			leaves: [leaf("Groceries", 70_000), leaf("Dining", 20_000)],
		},
	];
	const report = makeCashFlow(
		[{ id: "income:salary", label: "Salary", amount: 500_000, kind: "income" }],
		[
			...spending.map(({ groupId, label, amount, color }) => ({
				id: `group:${groupId}`,
				groupId,
				label,
				amount,
				color,
				kind: "group" as const,
				transactionCount: 2,
				drillDown: netSpending({ categoryGroupIds: [groupId] }),
			})),
			{
				id: "savings",
				label: "Net Savings",
				amount: 180_000,
				kind: "savings",
				color: "var(--series-6)",
			},
		],
	);
	const groups = spending.map(({ groupId, leaves }) =>
		groupBreakdown(
			report,
			report.nodes.find(({ id }) => id === `group:${groupId}`) as CashFlowNode,
			leaves,
		),
	);
	const leafColumn = grouping === "group_to_category";
	return {
		...report,
		nodes: [
			...report.nodes,
			...(leafColumn ? groups.flatMap(({ categories }) => categories) : []),
		],
		links: [
			...report.links,
			...(leafColumn ? groups.flatMap(({ links }) => links.slice(1)) : []),
		],
		groups,
		positiveInflowCategories: [
			{
				categoryId: "supplies",
				categoryName: "Home Supplies",
				groupName: livingName,
				amount: 4_000,
				transactionCount: 2,
				drillDown: {
					role: "net_inflow",
					filters: { include: { categoryIds: ["supplies"] } },
				},
			},
		],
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
