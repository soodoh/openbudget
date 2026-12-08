import type { ProviderTransaction } from "@/lib/bank-sync/types";
import { adoptFileImportedRow } from "./adopt-file-imported-row";
import { ingestNewRow } from "./ingest-new-row";
import { keepReconciledRow } from "./keep-reconciled-row";
import { matchExistingTransaction } from "./match-existing-transaction";
import { recordPendingRows } from "./record-pending-rows";
import { resolvePendingTransaction } from "./resolve-pending-transaction";
import { skipAlreadySynced } from "./skip-already-synced";
import { skipBeforeReconciliationCutoff } from "./skip-before-reconciliation-cutoff";
import { skipBeforeSyncStartDate } from "./skip-before-sync-start-date";
import { skipTombstoned } from "./skip-tombstoned";
import type { PostedRowContext, PostedRowStage, StageOutcome } from "./types";

export type { PostedRowContext, PostedRowStage, StageOutcome } from "./types";

/**
 * The ordered per-row pipeline for posted rows of a `Transactions + Balance`
 * link. The first stage that settles a row stops the rest; `ingestNewRow`
 * always settles, so it stays last.
 *
 * To add a stage: put it in its own file in this folder and add one entry on
 * the line below its slot comment (keep the comment so parallel additions
 * stay in separate hunks).
 */
export const POSTED_ROW_STAGES: readonly PostedRowStage[] = [
	// slot: skip tombstoned externalTransactionId (#161)
	skipTombstoned,

	skipBeforeSyncStartDate,
	keepReconciledRow,
	skipAlreadySynced,

	// slot: cross-source CSV/OFX dedup (#161)
	adoptFileImportedRow,

	// slot: resolve the matching Pending Transaction (#159)
	resolvePendingTransaction,

	// slot: Transaction Match ±10 days (#158)
	matchExistingTransaction,

	// slot: 3-day pre-reconciliation cutoff, unmatched rows only (#162)
	skipBeforeReconciliationCutoff,

	ingestNewRow,
];

type Settled = Extract<StageOutcome, { done: true }>;

/** Runs one posted row through `stages` until one settles it. */
export function runPostedRowStages(
	ctx: PostedRowContext,
	row: ProviderTransaction,
	stages: readonly PostedRowStage[] = POSTED_ROW_STAGES,
): Settled {
	for (const stage of stages) {
		const result = stage(ctx, row);
		if (result.done) return result;
	}
	throw new Error("No posted-row stage settled the row");
}

/**
 * Applies one linked account's provider rows in date order and returns how
 * many rows ended in each outcome. `onSettled` sees each posted row's result.
 */
export function applyLinkedRows(
	ctx: PostedRowContext,
	rows: readonly ProviderTransaction[],
	onSettled?: (result: Settled) => void,
): Record<string, number> {
	const counts: Record<string, number> = {};
	const ordered = [...rows].sort(
		(a, b) =>
			a.date.localeCompare(b.date) ||
			a.externalTransactionId.localeCompare(b.externalTransactionId),
	);
	// Pending Transactions take their own path, first, so a posting in the
	// same sync can resolve them (#159).
	Object.assign(
		counts,
		recordPendingRows(
			ctx,
			ordered.filter((row) => row.pending),
		),
	);
	for (const row of ordered) {
		if (row.pending) continue;
		const settled = runPostedRowStages(ctx, row);
		onSettled?.(settled);
		const { outcome } = settled;
		counts[outcome] = (counts[outcome] ?? 0) + 1;
	}
	return counts;
}
