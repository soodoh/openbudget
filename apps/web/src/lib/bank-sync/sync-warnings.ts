/**
 * Non-destructive Sync warnings: provider changes sync refused to apply,
 * kept on the account's link for the Bank Connection health card.
 */
import { eq } from "drizzle-orm";
import { bankAccountLink } from "@/db/schema";
import type { SyncWarning } from "@/lib/contracts/bank-sync";
import type { DbExecutor } from "@/lib/services/payee-service";

/** The most warnings a link keeps; older ones drop off. */
export const MAX_SYNC_WARNINGS = 50;

/** A warning before it is stamped with the sync's time. */
export type SyncWarningInput = SyncWarning extends infer W
	? W extends SyncWarning
		? Omit<W, "at">
		: never
	: never;

/**
 * Records `warning` on the link, replacing an earlier warning of the same
 * kind for the same row, so overlapping syncs never pile up duplicates.
 */
export function recordSyncWarning(
	tx: DbExecutor,
	linkId: string,
	warning: SyncWarningInput,
	now: Date,
): void {
	const link = tx
		.select({ syncWarnings: bankAccountLink.syncWarnings })
		.from(bankAccountLink)
		.where(eq(bankAccountLink.id, linkId))
		.get();
	if (!link) return;
	const recorded = { ...warning, at: now.toISOString() } as SyncWarning;
	const kept = link.syncWarnings.filter(
		(entry) =>
			entry.kind !== recorded.kind ||
			entry.transactionId !== recorded.transactionId,
	);
	tx.update(bankAccountLink)
		.set({ syncWarnings: [...kept, recorded].slice(-MAX_SYNC_WARNINGS) })
		.where(eq(bankAccountLink.id, linkId))
		.run();
}
