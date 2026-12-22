import type { BudgetMode } from "@/lib/contracts/common";
import type {
	EffectiveLedgerLineItem,
	LedgerCategoryMeta,
} from "../ledger-line-items";

export type LineRole = "income" | "expense" | "excluded";

/**
 * The one place a ledger line is classified as income, expense or excluded
 * (ADR-0002). Every report and Forecast Actual use it. An inflow to an expense
 * Category stays `expense`, so it nets against spending as a refund.
 */
export function classifyReportLine(
	line: EffectiveLedgerLineItem,
	mode: BudgetMode,
	categoryById: Map<string, LedgerCategoryMeta>,
): LineRole {
	// Uncategorized cross-boundary transfers (Budget <-> Tracking) are excluded by default
	if (line.isCrossBoundaryTransfer && line.categoryId === null) {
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
