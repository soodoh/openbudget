import { z } from "zod";
import {
	type Day,
	isValidMonth,
	type Minor,
	type ReviewStatus,
} from "./common";
import type { GoalLink } from "./goals";
import type { TagReference } from "./ledger";
import { reportFiltersInput } from "./report-filters";
import type { ReportDateRange } from "./report-period";

const month = z.string().refine(isValidMonth);
const filters = reportFiltersInput.prefault({});

/**
 * The figure a drill-down explains, within a report's period and filters. Each
 * field narrows it further. `role` is which side of a report the figure counts:
 *
 * - none is income less expenses.
 * - `expense` nets refunds against spending.
 * - `net_spending` is `expense` for only the Categories that Total Spending
 *   counts: those that spent more than they were refunded.
 * - `net_inflow` is `expense` signed the other way, for a Positive Inflow
 *   Category.
 * - `net_worth` is one Net Worth point: every ledger entry of the accounts it
 *   includes, dated in its month and no later than today, even if the period
 *   starts later in that month.
 *
 * Its own `filters` follow the same rules as the report's, and a line must match
 * both.
 */
export const reportDrillDownTargetInput = z.union([
	z.strictObject({ role: z.literal("net_worth"), month, filters }),
	z.strictObject({
		role: z
			.enum(["income", "expense", "net_spending", "net_inflow"])
			.optional(),
		month: month.optional(),
		filters,
	}),
]);
export type ReportDrillDownTarget = z.output<typeof reportDrillDownTargetInput>;
export type ReportDrillDownRole = NonNullable<ReportDrillDownTarget["role"]>;
/** A target as callers may write it, leaving out empty filter lists. */
export type ReportDrillDownTargetInput = z.input<
	typeof reportDrillDownTargetInput
>;

/** One effective ledger line: a transaction, or one line of a split one. */
export interface ReportDrillDownRow {
	/** The split line's ID, or the transaction's when it isn't split. */
	id: string;
	transactionId: string;
	splitId: string | null;
	date: Day;
	accountId: string;
	accountName: string;
	payeeName: string | null;
	isTransfer: boolean;
	categoryName: string | null;
	/** A split line without its own memo carries its parent's. */
	memo: string | null;
	/** Signed as in the Register: negative is an outflow. */
	amount: Minor;
	reviewStatus: ReviewStatus;
	/** The line's own Goal link, or null when it has none. */
	goalLink: (GoalLink & { goalName: string }) | null;
	/** A split line's Tags are its own and its parent's. */
	tags: TagReference[];
}

/** The dates are the report's, or for a Net Worth point those of its entries. */
export interface ReportDrillDown extends ReportDateRange {
	/** The whole target's total, signed as the report shows it. */
	total: Minor;
	/** How many rows the whole target has. */
	count: number;
	/** How many of them match the search. */
	matchCount: number;
	rows: ReportDrillDownRow[];
	nextCursor: string | null;
}

/** Adds the target, and which of its rows to list, to a request's parameters. */
export function setReportDrillDownParams(
	params: URLSearchParams,
	{
		target,
		search,
		cursor,
	}: {
		target: ReportDrillDownTargetInput;
		search: string;
		cursor: string | undefined;
	},
): void {
	params.set("target", JSON.stringify(target));
	if (search) params.set("search", search);
	if (cursor) params.set("cursor", cursor);
}

/** Reads `setReportDrillDownParams` back, or `null` when the target is malformed. */
export function parseReportDrillDownParams(params: URLSearchParams) {
	try {
		const target = reportDrillDownTargetInput.parse(
			JSON.parse(params.get("target") ?? ""),
		);
		return {
			target,
			search: params.get("search") ?? "",
			cursor: params.get("cursor"),
		};
	} catch {
		return null;
	}
}
