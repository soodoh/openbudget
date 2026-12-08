/**
 * Deletion tombstones: once the user deletes a synced (or matched) row, Bank
 * Sync never brings its provider id back into that account. Tombstones go
 * away with their account.
 */
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	bankAccountLink,
	bankConnection,
	syncedTransactionTombstone,
	transaction,
} from "@/db/schema";
import type { BankSyncProviderId } from "@/lib/contracts/common";
import { generateId } from "@/lib/id";
import type { DbExecutor } from "@/lib/services/payee-service";

export interface SyncedRowIdentity {
	accountId: string;
	provider: BankSyncProviderId;
	externalTransactionId: string;
}

const linkedConnection = alias(bankConnection, "linked_connection");

/**
 * Records a tombstone for every synced row among `transactionIds`; call it
 * in the deleting DB transaction before the rows go. The provider is the
 * row's Bank Connection, or the account's current link when that Bank
 * Connection was removed; a row with neither has nothing to suppress.
 */
export function writeSyncTombstones(
	db: DbExecutor,
	transactionIds: Iterable<string>,
): void {
	const ids = [...transactionIds];
	if (ids.length === 0) return;
	const synced = db
		.select({
			accountId: transaction.accountId,
			externalTransactionId: transaction.externalTransactionId,
			rowProvider: bankConnection.provider,
			linkProvider: linkedConnection.provider,
		})
		.from(transaction)
		.leftJoin(
			bankConnection,
			eq(bankConnection.id, transaction.bankConnectionId),
		)
		.leftJoin(
			bankAccountLink,
			eq(bankAccountLink.accountId, transaction.accountId),
		)
		.leftJoin(
			linkedConnection,
			eq(linkedConnection.id, bankAccountLink.bankConnectionId),
		)
		.where(
			and(
				inArray(transaction.id, ids),
				isNotNull(transaction.externalTransactionId),
			),
		)
		.all();
	const tombstones = synced.flatMap(
		({ accountId, externalTransactionId, rowProvider, linkProvider }) => {
			const provider = rowProvider ?? linkProvider;
			return provider && externalTransactionId
				? [{ id: generateId(), accountId, provider, externalTransactionId }]
				: [];
		},
	);
	if (tombstones.length === 0) return;
	db.insert(syncedTransactionTombstone)
		.values(tombstones)
		.onConflictDoNothing()
		.run();
}

/** True when the user deleted this provider row from this account. */
export function isTombstoned(db: DbExecutor, row: SyncedRowIdentity): boolean {
	return (
		db
			.select({ id: syncedTransactionTombstone.id })
			.from(syncedTransactionTombstone)
			.where(
				and(
					eq(syncedTransactionTombstone.accountId, row.accountId),
					eq(syncedTransactionTombstone.provider, row.provider),
					eq(
						syncedTransactionTombstone.externalTransactionId,
						row.externalTransactionId,
					),
				),
			)
			.get() !== undefined
	);
}
