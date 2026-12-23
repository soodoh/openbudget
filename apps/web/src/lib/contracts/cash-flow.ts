import { z } from "zod";
import type { Minor } from "./common";
import type { ReportComparison } from "./report-comparison";
import type { ReportDrillDownTargetInput } from "./report-drill-down";
import type { ReportDateRange } from "./report-period";

/** What the outflow side of the Cash Flow Report shows a band for. */
export const CASH_FLOW_GROUPINGS = ["category_group", "category"] as const;
export type CashFlowGrouping = (typeof CASH_FLOW_GROUPINGS)[number];
export const DEFAULT_CASH_FLOW_GROUPING: CashFlowGrouping = "category_group";
export const CASH_FLOW_GROUPING_LABELS: Record<CashFlowGrouping, string> = {
	category_group: "Category Group",
	category: "Category",
};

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

/** What the period left out, by reason. The report's filters apply to them too. */
export interface CashFlowExcludedCounts {
	/** Other paired transfers. The two sides of one count once. */
	transfers: number;
	/** Transfers with a credit card, and Credit Card Payment Category lines. */
	creditCardPayments: number;
	/** Pending Transactions that are not yet in the ledger. */
	pending: number;
	hidden: number;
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
