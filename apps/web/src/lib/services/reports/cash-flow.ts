import { eq } from "drizzle-orm";
import { payee } from "@/db/schema";
import {
	CASH_FLOW_TOP_PAYEES,
	type CashFlowDrillDownTarget,
	type CashFlowGroupBreakdown,
	type CashFlowGrouping,
	type CashFlowLink,
	type CashFlowNode,
	type CashFlowPositiveInflow,
	type CashFlowReport,
} from "@/lib/contracts/cash-flow";
import {
	FLEX_BUCKET_LABELS,
	FLEX_BUCKETS,
	type FlexBucket,
	type Minor,
} from "@/lib/contracts/common";
import { reportSavingsRate } from "@/lib/contracts/report-comparison";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	incomeRowName,
	reportSeriesColor,
} from "@/lib/contracts/report-presentation";
import { flexBucketsByCategory } from "@/lib/planning/forecast-month-engine";
import { loadForecastStructure } from "../forecast-structure";
import {
	type LedgerCategoryMeta,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadExpenseGroups,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";
import { positiveInflows } from "./spending-breakdown";

/** As in Income vs. Expense, and no Category Group's color. */
const INCOME_COLOR = "var(--primary)";
const DEFICIT_COLOR = "var(--destructive)";
const POOL_COLOR = "var(--muted-foreground)";
const SAVINGS_COLOR = "var(--series-6)";
const FLEX_BUCKET_COLORS: Record<FlexBucket, string> = {
	fixed: "var(--series-3)",
	non_monthly: "var(--series-7)",
	flex: "var(--series-1)",
};

/** The lines of one Payee, Category or Category Group, netted. */
interface Flow {
	amount: Minor;
	count: number;
}
/** Under a Payee, Category or Category Group ID; `null` is none. */
type Flows = Map<string | null, Flow>;

type Band = Omit<CashFlowNode, "column" | "percentOfFlow">;

/** Where the pool's money goes: the last column, and any stops on the way. */
interface Uses {
	/** Between the pool and the last column. */
	buckets: Band[];
	/** What each bucket sends to each of the last column's bands. */
	bucketLinks: CashFlowLink[];
	/** The last column. The pool feeds those that no bucket does. */
	bands: Band[];
	/** Whichever of the columns takes what goes no further, such as Net Savings. */
	direct: Band[];
}

/** An expense Category Group and its Categories, before they are placed. */
interface GroupSpending {
	group: Band;
	categories: Band[];
}

/**
 * Income, expenses and what balances them over an already-resolved range, after
 * the filters, with the bands that carry them through the Cash Pool. Each
 * Category is netted first, and one that nets the wrong way for its side is left
 * out of the bands and the totals alike, so no band is ever negative.
 */
export function computeCashFlow(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
	grouping: CashFlowGrouping,
): Omit<CashFlowReport, "excludedCounts"> {
	const { mode, categoryById } = loadBudgetLedgerContext(db, budgetId);
	const income: Flows = new Map();
	const expenses: Flows = new Map();
	for (const line of loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine)) {
		const role = classifyReportLine(line, mode, categoryById, filter);
		if (role === "income") {
			const source = mode === "zero_based" ? line.payeeId : line.categoryId;
			addFlow(income, source, { amount: line.amount, count: 1 });
		} else if (role === "expense") {
			addFlow(expenses, line.categoryId, { amount: -line.amount, count: 1 });
		}
	}
	// Payees never appear here: a Zero-Based income line is always positive.
	const leftOutIncome = dropNonPositive(income);
	const leftOutExpenses = dropNonPositive(expenses);
	const leftOutCategoryIds = [
		...leftOutIncome.keys(),
		...leftOutExpenses.keys(),
	];

	const totals = {
		income: sumFlows(income),
		expenses: sumFlows(expenses),
	};
	const net = totals.income.amount - totals.expenses.amount;
	const deficit = Math.max(0, -net);
	const surplus = Math.max(0, net);
	/** What the lines on both sides together explain: the pool and its balance. */
	const everyLine = {
		transactionCount: totals.income.count + totals.expenses.count,
		drillDown:
			leftOutCategoryIds.length === 0
				? {}
				: { filters: { exclude: { categoryIds: leftOutCategoryIds } } },
	};

	const sources =
		mode === "zero_based"
			? payeeBands(income, loadPayeeNames(db, budgetId))
			: incomeCategoryBands(income, categoryById);
	if (deficit > 0) {
		sources.push({
			...everyLine,
			id: "deficit",
			label: "Deficit (From Cash / Savings)",
			amount: deficit,
			color: DEFICIT_COLOR,
			kind: "deficit",
		});
	}
	const { uses, groups } = expenseUses(
		expenses,
		grouping,
		categoryById,
		loadExpenseGroups(db, budgetId),
		() => {
			const { groups, categories } = loadForecastStructure(db, budgetId);
			return flexBucketsByCategory(groups, categories);
		},
	);
	if (surplus > 0) {
		uses.direct.push({
			...everyLine,
			id: "savings",
			label: "Net Savings",
			amount: surplus,
			color: SAVINGS_COLOR,
			kind: "savings",
		});
	}

	const totalFlow = totals.income.amount + deficit;
	const pool: Band = {
		...everyLine,
		id: "pool",
		label: "Cash Pool",
		amount: totalFlow,
		color: POOL_COLOR,
		kind: "pool",
	};
	return {
		startDate,
		endDate,
		totalIncome: totals.income.amount,
		totalExpenses: totals.expenses.amount,
		deficit,
		surplus,
		totalFlow,
		savingsRate: reportSavingsRate({ income: totals.income.amount, net }),
		...poolGraph(sources, uses, pool),
		groups: groups.map((group) => groupBreakdown(group, pool)),
		positiveInflowCategories: netInflows(leftOutExpenses, categoryById),
	};
}

/** The Positive Inflow Categories among the expense Categories left out. */
function netInflows(
	leftOut: Flows,
	categoryById: Map<string, LedgerCategoryMeta>,
): CashFlowPositiveInflow[] {
	const netExpense = new Map(
		[...leftOut].map(([id, { amount }]) => [id, amount]),
	);
	return positiveInflows(netExpense, categoryById).map((category) => ({
		...category,
		transactionCount: leftOut.get(category.categoryId)?.count ?? 0,
		drillDown: {
			role: "net_inflow",
			filters: { include: { categoryIds: [category.categoryId] } },
		},
	}));
}

function addFlow(flows: Flows, id: string | null, { amount, count }: Flow) {
	const flow = flows.get(id) ?? { amount: 0, count: 0 };
	flows.set(id, { amount: flow.amount + amount, count: flow.count + count });
}

/** Removes the flows that net to nothing or less, and returns them. */
function dropNonPositive(flows: Flows): Flows {
	const dropped = new Map([...flows].filter(([, { amount }]) => amount <= 0));
	for (const id of dropped.keys()) flows.delete(id);
	return dropped;
}

function sumFlows(flows: Flows): Flow {
	return [...flows.values()].reduce(
		(sum, { amount, count }) => ({
			amount: sum.amount + amount,
			count: sum.count + count,
		}),
		{ amount: 0, count: 0 },
	);
}

/** A flow's place on its side: largest first, then by name, and by ID. */
function byAmount(a: Band, b: Band): number {
	return (
		b.amount - a.amount ||
		a.label.localeCompare(b.label) ||
		(a.id < b.id ? -1 : 1)
	);
}

function incomeBand(
	id: string,
	label: string,
	{ amount, count }: Flow,
	filters: CashFlowDrillDownTarget["filters"],
): Band {
	return {
		id: `income:${id}`,
		label,
		amount,
		color: INCOME_COLOR,
		kind: "income",
		transactionCount: count,
		drillDown: { role: "income", filters },
	};
}

/** Forecast Mode income: each income Category, and Uncategorized Income. */
function incomeCategoryBands(
	income: Flows,
	categoryById: Map<string, LedgerCategoryMeta>,
): Band[] {
	return [...income]
		.map(([id, flow]) => {
			const category = id === null ? undefined : categoryById.get(id);
			return {
				...incomeBand(
					id ?? "uncategorized",
					incomeRowName({ source: "category", name: category?.name ?? null }),
					flow,
					{ include: { categoryIds: [id] } },
				),
				...(category && {
					sublabel: category.groupName,
					groupId: category.groupId,
				}),
			};
		})
		.sort(byAmount);
}

/** Zero-Based income (Ready to Assign): the top Payees, then Other Income. */
function payeeBands(income: Flows, payeeNames: Map<string, string>): Band[] {
	const ranked = [...income]
		.map(([id, flow]) => ({
			id,
			flow,
			band: incomeBand(
				id ?? "no-payee",
				incomeRowName({
					source: "payee",
					name: id === null ? null : (payeeNames.get(id) ?? null),
				}),
				flow,
				{ include: { payeeIds: [id] } },
			),
		}))
		.sort((a, b) => byAmount(a.band, b.band));
	if (ranked.length <= CASH_FLOW_TOP_PAYEES + 1) {
		return ranked.map(({ band }) => band);
	}
	const top = ranked.slice(0, CASH_FLOW_TOP_PAYEES);
	const rest = ranked.slice(CASH_FLOW_TOP_PAYEES);
	return [
		...top.map(({ band }) => band),
		{
			...incomeBand(
				"other",
				"Other Income",
				sumFlows(new Map(rest.map(({ id, flow }) => [id, flow]))),
				{ exclude: { payeeIds: top.map(({ id }) => id) } },
			),
			sublabel: `${rest.length} smaller sources`,
		},
	];
}

function loadPayeeNames(
	db: LedgerReadDb,
	budgetId: string,
): Map<string, string> {
	return new Map(
		db
			.select({ id: payee.id, name: payee.name })
			.from(payee)
			.where(eq(payee.budgetId, budgetId))
			.all()
			.map(({ id, name }) => [id, name]),
	);
}

/** Spending by Category or Category Group, with Uncategorized among them. */
function expenseUses(
	expenses: Flows,
	grouping: CashFlowGrouping,
	categoryById: Map<string, LedgerCategoryMeta>,
	groups: { id: string }[],
	loadFlexBuckets: () => Map<string, FlexBucket>,
): { uses: Uses; groups: GroupSpending[] } {
	const colorIndexes = new Map(groups.map(({ id }, index) => [id, index]));
	const groupColor = (groupId: string) =>
		reportSeriesColor(colorIndexes.get(groupId) ?? null);
	const uncategorized: Band[] = [];
	const spending: CategorySpending[] = [];
	for (const [id, flow] of expenses) {
		const category = id === null ? undefined : categoryById.get(id);
		if (category) spending.push({ category, flow });
		else {
			uncategorized.push({
				id: "expense:uncategorized",
				label: "Uncategorized",
				amount: flow.amount,
				color: reportSeriesColor(null),
				kind: "category",
				transactionCount: flow.count,
				drillDown: netSpending({ categoryIds: [id] }),
			});
		}
	}
	const byGroup = groupSpending(spending, groupColor);
	if (grouping === "flex_bucket") {
		const byBucket = flexBucketUses(spending, loadFlexBuckets(), groupColor);
		const bands = [...byBucket.bands, ...uncategorized];
		return {
			uses: { ...byBucket, bands, direct: bands },
			groups: byGroup,
		};
	}
	if (grouping === "group_to_category") {
		const buckets = [
			...byGroup.map(({ group }) => group),
			...uncategorized,
		].sort(byAmount);
		return {
			uses: {
				buckets,
				bucketLinks: byGroup.flatMap(({ group, categories }) =>
					categories.map((category) => bandLink(group, category, category)),
				),
				bands: byGroup.flatMap(({ categories }) => categories),
				direct: buckets,
			},
			groups: byGroup,
		};
	}
	const bands = [
		...(grouping === "category"
			? byGroup.flatMap(({ categories }) => categories)
			: byGroup.map(({ group }) => group)),
		...uncategorized,
	].sort(byAmount);
	return {
		uses: { buckets: [], bucketLinks: [], bands, direct: bands },
		groups: byGroup,
	};
}

/** One Category's net spending. */
interface CategorySpending {
	category: LedgerCategoryMeta;
	flow: Flow;
}

/** The Category Groups with spending, largest first, each with its Categories. */
function groupSpending(
	spending: CategorySpending[],
	groupColor: (groupId: string) => string,
): GroupSpending[] {
	return groupBands(spending, groupColor)
		.sort(byAmount)
		.map((group) => ({
			group,
			categories: spending
				.filter(({ category }) => category.groupId === group.groupId)
				.map(({ category, flow }) => categoryBand(category, flow, group.color))
				.sort(byAmount),
		}));
}

function categoryBand(
	category: LedgerCategoryMeta,
	flow: Flow,
	color: string,
): Band {
	return {
		id: `category:${category.id}`,
		label: category.name,
		sublabel: category.groupName,
		groupId: category.groupId,
		amount: flow.amount,
		color,
		kind: "category",
		transactionCount: flow.count,
		drillDown: netSpending({ categoryIds: [category.id] }),
	};
}

function groupBands(
	spending: CategorySpending[],
	groupColor: (groupId: string) => string,
): Band[] {
	const flows: Flows = new Map();
	const names = new Map<string, string>();
	for (const { category, flow } of spending) {
		addFlow(flows, category.groupId, flow);
		names.set(category.groupId, category.groupName);
	}
	return [...names].map(([groupId, label]) => {
		const { amount, count } = flows.get(groupId) ?? { amount: 0, count: 0 };
		return {
			id: `group:${groupId}`,
			label,
			groupId,
			amount,
			color: groupColor(groupId),
			kind: "group",
			transactionCount: count,
			drillDown: netSpending({ categoryGroupIds: [groupId] }),
		};
	});
}

/**
 * The Flex Buckets with spending, in their own order, and the Category Groups
 * they feed. A group is placed by where its money comes from, then by amount, so
 * that few ribbons cross.
 */
function flexBucketUses(
	spending: CategorySpending[],
	bucketByCategory: Map<string, FlexBucket>,
	groupColor: (groupId: string) => string,
): Omit<Uses, "direct"> {
	const parts = FLEX_BUCKETS.flatMap((bucket) => {
		const inBucket = spending.filter(
			({ category }) => bucketByCategory.get(category.id) === bucket,
		);
		if (inBucket.length === 0) return [];
		const total = sumFlows(
			new Map(inBucket.map(({ category, flow }) => [category.id, flow])),
		);
		const band: Band = {
			id: `bucket:${bucket}`,
			label: FLEX_BUCKET_LABELS[bucket],
			amount: total.amount,
			color: FLEX_BUCKET_COLORS[bucket],
			kind: "bucket",
			transactionCount: total.count,
			drillDown: netSpending({ flexBuckets: [bucket] }),
		};
		return { bucket, band, groups: groupBands(inBucket, groupColor) };
	});

	/** The mean place of the buckets behind a group, weighted by amount. */
	const place = ({ id, amount }: Band) =>
		parts.reduce(
			(sum, { groups }, index) =>
				sum + index * (groups.find((part) => part.id === id)?.amount ?? 0),
			0,
		) / amount;
	const bands = groupBands(spending, groupColor).sort(
		(a, b) => place(a) - place(b) || byAmount(a, b),
	);
	return {
		buckets: parts.map(({ band }) => band),
		bucketLinks: parts.flatMap(({ bucket, band, groups }) =>
			bands.flatMap((group) => {
				const part = groups.find(({ id }) => id === group.id);
				if (!part?.groupId) return [];
				return bandLink(band, group, {
					...part,
					drillDown: netSpending({
						flexBuckets: [bucket],
						categoryGroupIds: [part.groupId],
					}),
				});
			}),
		),
		bands,
	};
}

/** Only the Categories with net spending, as the bands count them. */
function netSpending(
	include: NonNullable<CashFlowDrillDownTarget["filters"]>["include"],
): CashFlowDrillDownTarget {
	return { role: "net_spending", filters: { include } };
}

/** A link that carries `flow`, which is all or part of the band at each end. */
function bandLink(
	source: Band,
	target: Band,
	flow: Pick<Band, "amount" | "color" | "transactionCount" | "drillDown">,
): CashFlowLink {
	return {
		id: `${source.id}->${target.id}`,
		sourceId: source.id,
		targetId: target.id,
		label: `${source.label} → ${target.label}`,
		amount: flow.amount,
		color: flow.color,
		transactionCount: flow.transactionCount,
		drillDown: flow.drillDown,
	};
}

/** A band's place in the drawing, its share taken of everything that flowed. */
function placeBand(band: Band, column: number, pool: Band): CashFlowNode {
	return { ...band, column, percentOfFlow: (band.amount / pool.amount) * 100 };
}

function groupBreakdown(
	{ group, categories }: GroupSpending,
	pool: Band,
): CashFlowGroupBreakdown {
	return {
		group: placeBand(group, 2, pool),
		categories: categories.map((category) => placeBand(category, 3, pool)),
		links: [
			bandLink(pool, group, group),
			...categories.map((category) => bandLink(group, category, category)),
		],
	};
}

/**
 * Links every source to the pool, and the pool to every bucket and to every use
 * that no bucket feeds. Links are in the order of the bands they join.
 */
function poolGraph(
	sources: Band[],
	{ buckets, bucketLinks, bands }: Uses,
	pool: Band,
): Pick<CashFlowReport, "nodes" | "links"> {
	if (pool.amount === 0) return { nodes: [], links: [] };
	const hasBuckets = buckets.length > 0;
	const fed = new Set(bucketLinks.map(({ targetId }) => targetId));
	const fromPool = [...buckets, ...bands.filter(({ id }) => !fed.has(id))];
	const node = (column: number) => (band: Band) =>
		placeBand(band, column, pool);
	return {
		nodes: [
			...sources.map(node(0)),
			node(1)(pool),
			...buckets.map(node(2)),
			...bands.map(node(hasBuckets ? 3 : 2)),
		],
		links: [
			...sources.map((source) => bandLink(source, pool, source)),
			...fromPool.map((use) => bandLink(pool, use, use)),
			...bucketLinks,
		],
	};
}
