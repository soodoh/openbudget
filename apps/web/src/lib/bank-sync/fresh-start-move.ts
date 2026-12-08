/**
 * Fresh Start's opt-in "Move bank connections to the new budget": each Bank
 * Connection of the source Budget moves whole (credentials, `syncState` and
 * schedule stay on the row) and its links follow the copied accounts, so only
 * the new Budget polls the bank.
 */
import { and, eq, gt, inArray, isNotNull, max } from "drizzle-orm";
import { bankAccountLink, bankConnection, transaction } from "@/db/schema";
import { discardPendingTransactions } from "@/lib/bank-sync/pending-transactions";
import { addDays, type Day } from "@/lib/contracts/common";
import type { DbExecutor } from "@/lib/services/payee-service";

export interface BankConnectionMove {
	sourceBudgetId: string;
	targetBudgetId: string;
	/** Source account id → its copy in the new Budget. */
	accountIds: ReadonlyMap<string, string>;
	/** The day the copied accounts' Starting Balances are dated. */
	startDate: Day;
}

/**
 * The copied account's Starting Balance already holds every row the source
 * account synced, so a moved link imports only rows after both the Fresh
 * Start's starting date and the latest synced row.
 */
function movedSyncStartDate(
	tx: DbExecutor,
	link: { accountId: string; syncStartDate: Day },
	startDate: Day,
): Day {
	const latest = tx
		.select({ date: max(transaction.date) })
		.from(transaction)
		.where(
			and(
				eq(transaction.accountId, link.accountId),
				isNotNull(transaction.externalTransactionId),
			),
		)
		.get()?.date;
	const candidates = [link.syncStartDate, startDate];
	if (latest) candidates.push(addDays(latest, 1));
	return candidates.sort().at(-1) as Day;
}

/**
 * True while a run holds the sync lease of one of the Budget's Bank
 * Connections. Fresh Start refuses to move connections then, so a sync never
 * writes rows fetched for the old Budget into the new one.
 */
export function isBankSyncRunning(
	tx: DbExecutor,
	budgetId: string,
	now: Date,
): boolean {
	return (
		tx
			.select({ id: bankConnection.id })
			.from(bankConnection)
			.where(
				and(
					eq(bankConnection.budgetId, budgetId),
					gt(bankConnection.lockedUntil, now),
				),
			)
			.get() !== undefined
	);
}

/**
 * Moves every Bank Connection of the source Budget to the target Budget and
 * points each link at the copied account. Links whose account was not copied
 * (a closed account) are dropped, and the connections' Pending Transactions
 * are removed: the old Budget's accounts no longer sync. Runs inside the
 * Fresh Start transaction.
 */
export function moveBankConnections(
	tx: DbExecutor,
	{ sourceBudgetId, targetBudgetId, accountIds, startDate }: BankConnectionMove,
): void {
	const connectionIds = tx
		.select({ id: bankConnection.id })
		.from(bankConnection)
		.where(eq(bankConnection.budgetId, sourceBudgetId))
		.all()
		.map(({ id }) => id);
	if (connectionIds.length === 0) return;

	tx.update(bankConnection)
		.set({ budgetId: targetBudgetId })
		.where(inArray(bankConnection.id, connectionIds))
		.run();
	discardPendingTransactions(tx, { bankConnectionIds: connectionIds });

	const links = tx
		.select()
		.from(bankAccountLink)
		.where(inArray(bankAccountLink.bankConnectionId, connectionIds))
		.all();
	for (const link of links) {
		const accountId = accountIds.get(link.accountId);
		if (!accountId) {
			tx.delete(bankAccountLink).where(eq(bankAccountLink.id, link.id)).run();
			continue;
		}
		tx.update(bankAccountLink)
			.set({
				accountId,
				syncStartDate: movedSyncStartDate(tx, link, startDate),
			})
			.where(eq(bankAccountLink.id, link.id))
			.run();
	}
}
