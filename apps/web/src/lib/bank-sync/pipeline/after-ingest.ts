import type { DbExecutor } from "@/lib/services/payee-service";
import { autoPairTransfers } from "./auto-pair-transfers";
import { addOutcomeCounts, type OutcomeCounts } from "./types";

/** What an after-ingest stage may read once a sync's rows are all applied. */
export interface AfterIngestContext {
	/** The sync's open write transaction (synchronous: never await). */
	tx: DbExecutor;
	budgetId: string;
	now: Date;
}

/**
 * Runs once per sync, after every linked account's posted rows went through
 * `POSTED_ROW_STAGES`, so it can look across accounts (and other Bank
 * Connections) of the Budget. `ingestedIds` are the rows this sync created as
 * new rows. Returns outcome counts to add to the sync's.
 */
export type AfterIngestStage = (
	ctx: AfterIngestContext,
	ingestedIds: readonly string[],
) => OutcomeCounts;

/** Ordered after-ingest stages, each in its own file in this folder. */
export const AFTER_INGEST_STAGES: readonly AfterIngestStage[] = [
	autoPairTransfers,
];

/** Runs every after-ingest stage and returns their merged outcome counts. */
export function runAfterIngestStages(
	ctx: AfterIngestContext,
	ingestedIds: readonly string[],
	stages: readonly AfterIngestStage[] = AFTER_INGEST_STAGES,
): OutcomeCounts {
	const counts: OutcomeCounts = {};
	for (const stage of stages) {
		addOutcomeCounts(counts, stage(ctx, ingestedIds));
	}
	return counts;
}
