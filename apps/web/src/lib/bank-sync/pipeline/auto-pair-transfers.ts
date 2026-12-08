import { pairIngestedTransfers } from "@/lib/bank-sync/transfer-pairing";
import type { AfterIngestStage } from "./after-ingest";
import type { OutcomeCounts } from "./types";

/**
 * Transfer auto-pairing (±5 days): a newly ingested row and an opposite-sign
 * synced row of the same amount in another linked account of the Budget
 * become one transfer. Runs after Transaction Match and Transaction Rules, so
 * a matched row or a rule's Convert to Transfer is never re-paired.
 */
export const autoPairTransfers: AfterIngestStage = (ctx, ingestedIds) => {
	const counts: OutcomeCounts = {};
	const paired = pairIngestedTransfers(ctx.tx, ctx.budgetId, ingestedIds);
	if (paired > 0) counts.transfer_auto_paired = paired;
	return counts;
};
