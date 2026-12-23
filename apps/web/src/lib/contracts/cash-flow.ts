import { z } from "zod";
import type { BudgetMode, Minor } from "./common";
import type { PositiveInflowCategory } from "./planning";
import type { ReportComparison } from "./report-comparison";
import type { ReportDrillDownTargetInput } from "./report-drill-down";
import type { ReportDateRange } from "./report-period";

/**
 * What the outflow side of the Cash Flow Report shows a band for.
 * `group_to_category` splits each Category Group into its Categories, and
 * `flex_bucket` puts a column of Flex Buckets ahead of the Category Groups.
 */
export const CASH_FLOW_GROUPINGS = [
	"category_group",
	"category",
	"group_to_category",
	"flex_bucket",
] as const;
export type CashFlowGrouping = (typeof CASH_FLOW_GROUPINGS)[number];
export const DEFAULT_CASH_FLOW_GROUPING: CashFlowGrouping = "category_group";
export const CASH_FLOW_GROUPING_LABELS: Record<CashFlowGrouping, string> = {
	category_group: "Category Group",
	category: "Category",
	group_to_category: "Group → Category",
	flex_bucket: "Flex Bucket",
};

/** Why a Budget Mode can't use the grouping, or `null` when it can. */
export function cashFlowGroupingModeRefusal(
	grouping: CashFlowGrouping,
	mode: BudgetMode,
): string | null {
	return grouping === "flex_bucket" && mode !== "forecast"
		? "Flex Bucket grouping is only available in Forecast Mode"
		: null;
}

/** The groupings a Budget Mode offers. */
export function cashFlowGroupings(mode: BudgetMode): CashFlowGrouping[] {
	return CASH_FLOW_GROUPINGS.filter(
		(grouping) => cashFlowGroupingModeRefusal(grouping, mode) === null,
	);
}

/**
 * How many Payees Zero-Based income names before the rest become Other Income.
 * A lone Payee past it is named too, since Other Income would hide only its name.
 */
export const CASH_FLOW_TOP_PAYEES = 5;

/**
 * The ledger lines behind a node or link, as the report drill-down takes them.
 * It lists `transactionCount` of them. Their total is the amount, except that
 * Deficit's is negative and the Cash Pool's is income less expenses.
 */
export type CashFlowDrillDownTarget = ReportDrillDownTargetInput;

interface CashFlowBand {
	id: string;
	label: string;
	/** Always positive: a source or use that nets to nothing or less has no band. */
	amount: Minor;
	/** A CSS color, from the theme's tokens. */
	color: string;
	/** Effective ledger lines, so a split transaction counts each of its lines. */
	transactionCount: number;
	drillDown: CashFlowDrillDownTarget;
}

export interface CashFlowNode extends CashFlowBand {
	sublabel?: string;
	/** From the left, starting at 0. */
	column: number;
	kind:
		| "income"
		| "deficit"
		| "pool"
		| "group"
		| "category"
		| "bucket"
		| "savings";
	/** The amount's share of `totalFlow`, from 0 to 100. */
	percentOfFlow: number;
	/** The Category Group it is or belongs to, on either side. */
	groupId?: string;
}

export interface CashFlowLink extends CashFlowBand {
	sourceId: string;
	targetId: string;
}

/** One expense Category Group apart from the rest, as isolating it draws it. */
export interface CashFlowGroupBreakdown {
	/** In the third column. */
	group: CashFlowNode;
	/** Its Categories with net spending, largest first, in the fourth column. */
	categories: CashFlowNode[];
	/** From the Cash Pool to the group, and from the group to each Category. */
	links: CashFlowLink[];
}

/**
 * What the period left out, by reason. The report's filters apply to them too.
 * The two sides of a transfer count once, under one reason.
 */
export interface CashFlowExcludedCounts {
	/** Paired transfers that are no other reason's. */
	transfers: number;
	/** Transfers with a credit card, and Credit Card Payment Category lines. */
	creditCardPayments: number;
	/** Pending Transactions that are not yet in the ledger. */
	pending: number;
	/** Hidden transactions, and transfers with either Budget Account side hidden. */
	hidden: number;
	/**
	 * Spend from Goal purchases, unless they are included: effective ledger
	 * lines, so a split transaction counts each of its own.
	 */
	spendFromGoal: number;
	/** What those purchases come to; never negative. */
	spendFromGoalAmount: Minor;
}

export interface CashFlowPositiveInflow extends PositiveInflowCategory {
	/** Refunds and spending both, as `drillDown` lists them. */
	transactionCount: number;
	drillDown: CashFlowDrillDownTarget;
}

/**
 * Where money came from and went over a period. It always balances:
 * `totalIncome + deficit = totalExpenses + surplus = totalFlow`. A Category that
 * nets the wrong way for its side, such as an expense Category refunded more
 * than it spent, counts in none of them.
 */
export interface CashFlowReport extends ReportDateRange {
	/** Set when the report is empty only because Spend from Goal is left out. */
	spendFromGoalHidden?: true;
	/** Only when the request asked for one. */
	comparison?: ReportComparison<"income" | "expenses" | "net">;
	totalIncome: Minor;
	totalExpenses: Minor;
	/** How far expenses exceed income, or 0. */
	deficit: Minor;
	/** How far income exceeds expenses, or 0. */
	surplus: Minor;
	totalFlow: Minor;
	/** Net over income: negative in a deficit, and `null` without income. */
	savingsRate: number | null;
	/** By column, then in display order. Empty when nothing flowed. */
	nodes: CashFlowNode[];
	links: CashFlowLink[];
	/** Every expense Category Group with net spending, largest first. */
	groups: CashFlowGroupBreakdown[];
	/** Largest first. None of them is in a band or a total. */
	positiveInflowCategories: CashFlowPositiveInflow[];
	excludedCounts: CashFlowExcludedCounts;
}

const groupingInput = z.enum(CASH_FLOW_GROUPINGS);

/** Adds `grouping` to a request's parameters; the default is left out. */
export function setCashFlowGroupingParam(
	params: URLSearchParams,
	grouping: CashFlowGrouping,
): void {
	if (grouping !== DEFAULT_CASH_FLOW_GROUPING) params.set("grouping", grouping);
}

/** Reads `setCashFlowGroupingParam` back, or `null` when the value is unknown. */
export function parseCashFlowGroupingParam(
	params: URLSearchParams,
): CashFlowGrouping | null {
	return (
		groupingInput.safeParse(
			params.get("grouping") ?? DEFAULT_CASH_FLOW_GROUPING,
		).data ?? null
	);
}
