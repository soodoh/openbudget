import type { BudgetMode, Minor } from "@/lib/contracts/common";
import type { PositiveInflowCategory } from "@/lib/contracts/planning";
import type { ReportDateRange } from "@/lib/contracts/report-period";
import { negateMinor } from "@/lib/currency";
import {
	type EffectiveLedgerLineItem,
	type LedgerCategoryMeta,
	type LedgerReadDb,
	loadBudgetLedgerContext,
	loadOnBudgetVisibleNormalLineItems,
} from "../ledger-line-items";
import { classifyReportLine, type LineRole } from "./classify-report-line";
import type { ReportFilter } from "./report-filter";

export type ReportLineRole = Exclude<LineRole, "excluded">;

/** A ledger line that a report counts, and the side it counts on. */
export interface ReportLine extends EffectiveLedgerLineItem {
	role: ReportLineRole;
}

/** Lines netted together. `amount` is positive in its own side's direction. */
export interface NetFlow {
	amount: Minor;
	count: number;
}
/** Under a Category ID; `null` is Uncategorized. */
export type NetFlows = ReadonlyMap<string | null, NetFlow>;

export interface ReportLines {
	mode: BudgetMode;
	categories: LedgerCategoryMeta[];
	categoryById: Map<string, LedgerCategoryMeta>;
	/** Every line the report counts, after its filters. */
	lines: readonly ReportLine[];
	/** The filtered lines that only Include Spend from Goal would add. */
	spendFromGoalLeftOut: readonly ReportLine[];
	/**
	 * One side netted by Category, split by whether totals count the Category: one
	 * that nets to zero or less for its side counts in none. It always nets the
	 * whole report, so a drill-down agrees with the figure it opens from.
	 */
	netByCategory(role: ReportLineRole): { counted: NetFlows; leftOut: NetFlows };
	/** Expense Categories refunded more than they spent, largest first. */
	positiveInflowCategories(): PositiveInflowCategory[];
}

/**
 * The lines that an income or spending report counts over an already-resolved
 * range. The filters apply to each line before it is classified, and lines are
 * classified before anything is netted.
 */
export function loadReportLines(
	db: LedgerReadDb,
	budgetId: string,
	{ startDate, endDate }: ReportDateRange,
	filter: ReportFilter,
): ReportLines {
	const context = loadBudgetLedgerContext(db, budgetId);
	const { mode, categoryById } = context;
	const lines: ReportLine[] = [];
	const spendFromGoalLeftOut: ReportLine[] = [];
	for (const line of loadOnBudgetVisibleNormalLineItems(
		db,
		budgetId,
		startDate,
		endDate,
	).filter(filter.matchesLine)) {
		const role = classifyReportLine(line, mode, categoryById, filter);
		if (role !== "excluded") {
			lines.push({ ...line, role });
			continue;
		}
		const roleIfIncluded = classifyReportLine(line, mode, categoryById, {
			includeSpendFromGoal: true,
		});
		if (roleIfIncluded !== "excluded") {
			spendFromGoalLeftOut.push({ ...line, role: roleIfIncluded });
		}
	}

	const netByCategory: ReportLines["netByCategory"] = (role) => {
		const flows = [...netLines(lines, role)];
		return {
			counted: new Map(flows.filter(([, { amount }]) => amount > 0)),
			leftOut: new Map(flows.filter(([, { amount }]) => amount <= 0)),
		};
	};
	return {
		...context,
		lines,
		spendFromGoalLeftOut,
		netByCategory,
		positiveInflowCategories: () =>
			positiveInflows(netByCategory("expense").leftOut, categoryById),
	};
}

function netLines(lines: readonly ReportLine[], role: ReportLineRole) {
	const flows = new Map<string | null, NetFlow>();
	for (const line of lines) {
		if (line.role !== role) continue;
		const { amount, count } = flows.get(line.categoryId) ?? {
			amount: 0,
			count: 0,
		};
		flows.set(line.categoryId, {
			amount: role === "income" ? amount + line.amount : amount - line.amount,
			count: count + 1,
		});
	}
	return flows;
}

/** Uncategorized is never one: an uncategorized inflow is income. */
function positiveInflows(
	leftOut: NetFlows,
	categoryById: Map<string, LedgerCategoryMeta>,
): PositiveInflowCategory[] {
	return [...leftOut]
		.flatMap(([categoryId, { amount }]) => {
			const category =
				categoryId === null ? undefined : categoryById.get(categoryId);
			if (!category || amount === 0) return [];
			return {
				categoryId: category.id,
				categoryName: category.name,
				groupName: category.groupName,
				amount: negateMinor(amount),
			};
		})
		.sort(
			(a, b) =>
				b.amount - a.amount || a.categoryName.localeCompare(b.categoryName),
		);
}
