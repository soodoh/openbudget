import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { budget, syncTombstone } from "@/db/schema";
import type { SyncEntityType } from "@/lib/contracts/common";
import type { LedgerDb } from "@/lib/services/payee-service";
import { ApiV1Error } from "./endpoint";

/**
 * The `?since_revision=<n>` query every Delta Sync collection takes. Spread
 * it into the endpoint's `query` schema.
 */
export const deltaSyncQuery = {
	since_revision: z
		.string()
		.regex(/^\d+$/, "Expected a non-negative integer")
		.transform(Number)
		.pipe(z.int())
		.optional()
		.describe(
			"Delta Sync cursor: a `revision` from an earlier response. Returns only rows changed after it, and the ids deleted after it in `deleted_ids`. Answers 410 `cursor_expired` once those deletes may have been pruned; then read in full again.",
		),
};

/** The 410 every Delta Sync collection can answer. */
export const DELTA_SYNC_ERRORS = {
	410: "`since_revision` is older than the deletes the server still remembers (`cursor_expired`); read the collection in full",
} as const;

/** Wraps a row schema in the `{ data, deleted_ids, revision }` Delta Sync envelope. */
export function deltaSyncEnvelope<T extends z.ZodType>(row: T) {
	return z.object({
		data: z
			.array(row)
			.describe(
				"Every row, or with `since_revision` the rows changed after it",
			),
		deleted_ids: z
			.array(z.string())
			.describe(
				"Ids of rows deleted after `since_revision`; always empty without it",
			),
		revision: z
			.int()
			.min(0)
			.describe(
				"The Budget's current revision: pass it as `since_revision` next time",
			),
	});
}

export interface DeltaSyncWindow {
	/** The Budget's revision now. */
	revision: number;
	/** Entities deleted after the cursor; empty without one. */
	deletedIds: string[];
}

/**
 * Reads the Budget's revision and, given a cursor, the ids of `entityType`
 * rows deleted after it. Throws `410 cursor_expired` when pruning has removed
 * tombstones the cursor still needs. Call it in the same synchronous step as
 * the row read, so `revision` covers exactly the rows returned.
 */
export function readDeltaSyncWindow(
	db: LedgerDb,
	budgetId: string,
	entityType: SyncEntityType,
	sinceRevision: number | undefined,
): DeltaSyncWindow {
	const state = db
		.select({
			revision: budget.revision,
			minRetainedRevision: budget.minRetainedRevision,
		})
		.from(budget)
		.where(eq(budget.id, budgetId))
		.get();
	if (!state) throw new ApiV1Error(404, "not_found", "Budget not found");
	if (sinceRevision === undefined) {
		return { revision: state.revision, deletedIds: [] };
	}
	if (sinceRevision < state.minRetainedRevision) {
		throw new ApiV1Error(
			410,
			"cursor_expired",
			"since_revision is older than the deletes this server still remembers; read the collection in full and keep its revision",
			undefined,
			{ min_retained_revision: state.minRetainedRevision },
		);
	}
	const deletedIds = db
		.select({ entityId: syncTombstone.entityId })
		.from(syncTombstone)
		.where(
			and(
				eq(syncTombstone.budgetId, budgetId),
				eq(syncTombstone.entityType, entityType),
				gt(syncTombstone.deletedRevision, sinceRevision),
			),
		)
		.orderBy(syncTombstone.deletedRevision, syncTombstone.entityId)
		.all()
		.map((row) => row.entityId);
	return { revision: state.revision, deletedIds };
}
