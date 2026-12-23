import { eq } from "drizzle-orm";
import { payee } from "@/db/schema";
import {
	CASH_FLOW_TOP_PAYEES,
	type CashFlowDrillDownTarget,
	type CashFlowGrouping,
	type CashFlowLink,
	type CashFlowNode,
	type CashFlowReport,
} from "@/lib/contracts/cash-flow";
import type { Minor } from "@/lib/contracts/common";
import { reportSavingsRate } from "@/lib/contracts/report-comparison";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import {
	incomeRowName,
	reportSeriesColor,
} from "@/lib/contracts/report-presentation";
import {
	type LedgerCategoryMeta,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadExpenseGroups,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

/** As in Income vs. Expense, and no Category Group's color. */
const INCOME_COLOR = "var(--primary)";
const DEFICIT_COLOR = "var(--destructive)";
const POOL_COLOR = "var(--muted-foreground)";
const SAVINGS_COLOR = "var(--series-6)";

/** The lines of one Payee, Category or Category Group, netted. */
interface Flow {
	amount: Minor;
	count: number;
}
/** Under a Payee, Category or Category Group ID; `null` is none. */
type Flows = Map<string | null, Flow>;

type Band = Omit<CashFlowNode, "column" | "percentOfFlow">;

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
	const leftOutCategoryIds = [
		...dropNonPositive(income),
		...dropNonPositive(expenses),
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
	const uses = expenseBands(
		expenses,
		grouping,
		categoryById,
		loadExpenseGroups(db, budgetId),
	);
	if (surplus > 0) {
		uses.push({
			...everyLine,
			id: "savings",
			label: "Net Savings",
			amount: surplus,
			color: SAVINGS_COLOR,
			kind: "savings",
		});
	}

	const totalFlow = totals.income.amount + deficit;
	return {
		startDate,
		endDate,
		totalIncome: totals.income.amount,
		totalExpenses: totals.expenses.amount,
		deficit,
		surplus,
		totalFlow,
		savingsRate: reportSavingsRate({ income: totals.income.amount, net }),
		...poolGraph(sources, uses, {
			...everyLine,
			id: "pool",
			label: "Cash Pool",
			amount: totalFlow,
			color: POOL_COLOR,
			kind: "pool",
		}),
	};
}

function addFlow(flows: Flows, id: string | null, { amount, count }: Flow) {
	const flow = flows.get(id) ?? { amount: 0, count: 0 };
	flows.set(id, { amount: flow.amount + amount, count: flow.count + count });
}

/** Removes the flows that net to nothing or less, and returns their IDs. */
function dropNonPositive(flows: Flows): (string | null)[] {
	const dropped = [...flows]
		.filter(([, { amount }]) => amount <= 0)
		.map(([id]) => id);
	for (const id of dropped) flows.delete(id);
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
function expenseBands(
	expenses: Flows,
	grouping: CashFlowGrouping,
	categoryById: Map<string, LedgerCategoryMeta>,
	groups: { id: string }[],
): Band[] {
	const colorIndexes = new Map(groups.map(({ id }, index) => [id, index]));
	const groupColor = (groupId: string) =>
		reportSeriesColor(colorIndexes.get(groupId) ?? null);
	const bands: Band[] = [];
	const byGroup = new Map<string, { name: string; flow: Flow }>();
	for (const [id, flow] of expenses) {
		const category = id === null ? undefined : categoryById.get(id);
		const { amount, count } = flow;
		if (!category) {
			bands.push({
				id: "expense:uncategorized",
				label: "Uncategorized",
				amount,
				color: reportSeriesColor(null),
				kind: "category",
				transactionCount: count,
				drillDown: netSpending({ categoryIds: [id] }),
			});
		} else if (grouping === "category") {
			bands.push({
				id: `category:${category.id}`,
				label: category.name,
				sublabel: category.groupName,
				groupId: category.groupId,
				amount,
				color: groupColor(category.groupId),
				kind: "category",
				transactionCount: count,
				drillDown: netSpending({ categoryIds: [id] }),
			});
		} else {
			const group = byGroup.get(category.groupId)?.flow;
			byGroup.set(category.groupId, {
				name: category.groupName,
				flow: {
					amount: amount + (group?.amount ?? 0),
					count: count + (group?.count ?? 0),
				},
			});
		}
	}
	for (const [groupId, { name, flow }] of byGroup) {
		bands.push({
			id: `group:${groupId}`,
			label: name,
			groupId,
			amount: flow.amount,
			color: groupColor(groupId),
			kind: "group",
			transactionCount: flow.count,
			drillDown: netSpending({ categoryGroupIds: [groupId] }),
		});
	}
	return bands.sort(byAmount);
}

/** Only the Categories with net spending, as the bands count them. */
function netSpending(
	include: NonNullable<CashFlowDrillDownTarget["filters"]>["include"],
): CashFlowDrillDownTarget {
	return { role: "net_spending", filters: { include } };
}

/** Links every source to the pool and the pool to every use. */
function poolGraph(
	sources: Band[],
	uses: Band[],
	pool: Band,
): Pick<CashFlowReport, "nodes" | "links"> {
	if (pool.amount === 0) return { nodes: [], links: [] };
	const node = (column: number) => (band: Band) => ({
		...band,
		column,
		percentOfFlow: (band.amount / pool.amount) * 100,
	});
	/** A link carries all of the band at its outer end. */
	const link = (source: Band, target: Band, outer: Band): CashFlowLink => ({
		id: `${source.id}->${target.id}`,
		sourceId: source.id,
		targetId: target.id,
		label: `${source.label} → ${target.label}`,
		amount: outer.amount,
		color: outer.color,
		transactionCount: outer.transactionCount,
		drillDown: outer.drillDown,
	});
	return {
		nodes: [...sources.map(node(0)), node(1)(pool), ...uses.map(node(2))],
		links: [
			...sources.map((source) => link(source, pool, source)),
			...uses.map((use) => link(pool, use, use)),
		],
	};
}
