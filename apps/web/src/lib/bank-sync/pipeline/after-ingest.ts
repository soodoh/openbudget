import type { DbExecutor } from "@/lib/services/payee-service";
import { autoPairTransfers } from "./auto-pair-transfers";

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
) => Record<string, number>;

/**
 * Ordered after-ingest stages. To add one, put it in its own file in this
 * folder and add one entry on the line below its slot comment.
 */
export const AFTER_INGEST_STAGES: readonly AfterIngestStage[] = [
	// slot: transfer auto-pairing ±5 days (#160)
	autoPairTransfers,
];

/** Runs every after-ingest stage and returns their merged outcome counts. */
export function runAfterIngestStages(
	ctx: AfterIngestContext,
	ingestedIds: readonly string[],
	stages: readonly AfterIngestStage[] = AFTER_INGEST_STAGES,
): Record<string, number> {
	const counts: Record<string, number> = {};
	for (const stage of stages) {
		for (const [key, count] of Object.entries(stage(ctx, ingestedIds))) {
			counts[key] = (counts[key] ?? 0) + count;
		}
	}
	return counts;
}
