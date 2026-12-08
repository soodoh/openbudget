import {
	latestReconciledDate,
	RECONCILIATION_CUTOFF_DAYS,
} from "@/lib/bank-sync/reconciliation";
import { addDays } from "@/lib/contracts/common";
import { CONTINUE, type PostedRowStage } from "./types";

/**
 * 3-day pre-reconciliation cutoff: a posted row no earlier stage matched is
 * skipped when it is dated more than 3 days before the account's latest
 * reconciliation date, so old rows never land behind a closed statement.
 * Runs after Transaction Match, so matches still resolve.
 */
export const skipBeforeReconciliationCutoff: PostedRowStage = (ctx, row) => {
	const reconciledThrough = latestReconciledDate(ctx.tx, ctx.account.id);
	if (!reconciledThrough) return CONTINUE;
	return row.date < addDays(reconciledThrough, -RECONCILIATION_CUTOFF_DAYS)
		? { done: true, outcome: "before_reconciliation_cutoff" }
		: CONTINUE;
};
