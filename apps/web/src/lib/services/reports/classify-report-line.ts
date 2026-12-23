import type { BudgetMode } from "@/lib/contracts/common";
import { isSpendFromGoal } from "@/lib/contracts/goals";
import type {
	EffectiveLedgerLineItem,
	LedgerCategoryMeta,
} from "../ledger-line-items";

export type LineRole = "income" | "expense" | "excluded";

export interface ClassifyReportLineOptions {
	/**
	 * Counts **Spend from Goal** purchases as spending. Without it they are
	 * excluded in **Forecast Mode**, so a Goal-funded purchase never inflates
	 * **Actual**. **Zero-Based Mode** has no Goals, so it changes nothing there.
	 */
	includeSpendFromGoal: boolean;
}

/**
 * The one place a ledger line is classified as income, expense or excluded
 * (ADR-0002). Reports reach it through `report-lines.ts`, and Forecast Actual
 * calls it directly. An inflow to an expense Category stays `expense`, so it nets
 * against spending as a refund.
 */
export function classifyReportLine(
	line: EffectiveLedgerLineItem,
	mode: BudgetMode,
	categoryById: Map<string, LedgerCategoryMeta>,
	{ includeSpendFromGoal }: ClassifyReportLineOptions,
): LineRole {
	if (mode === "forecast" && !includeSpendFromGoal && isSpendFromGoal(line)) {
		return "excluded";
	}
	// Uncategorized cross-boundary transfers (Budget <-> Tracking) are excluded by default
	if (line.isTransfer && line.categoryId === null) {
		return "excluded";
	}
	if (line.categoryId === null) {
		if (line.amount > 0) return "income";
		if (line.amount < 0) return "expense";
		return "excluded";
	}
	const groupKind = categoryById.get(line.categoryId)?.groupKind ?? "expense";
	if (groupKind === "cc_payment") {
		return "excluded";
	}
	if (groupKind === "income") {
		return mode === "forecast" ? "income" : "excluded";
	}
	return "expense";
}
