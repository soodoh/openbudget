/**
 * Pending Transactions: unsettled authorizations a Bank Connection reports.
 * They live in `pending_transaction`, never in the ledger, so balances, Ready
 * to Assign, Actual and Reports exclude them without any filter. The Register
 * lists them in its Pending section; Enter Now promotes one into the ledger.
 */
import {
	and,
	asc,
	desc,
	eq,
	gt,
	inArray,
	lte,
	notExists,
	type SQL,
} from "drizzle-orm";
import { financialAccount, pendingTransaction, transaction } from "@/db/schema";
import type { PendingTransactionDto } from "@/lib/contracts/bank-sync";
import type { BudgetRole } from "@/lib/contracts/common";
import type { TransactionDto } from "@/lib/contracts/ledger";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import { createTransactionEntry } from "@/lib/services/transaction-service";

/** A pending row the bank stops reporting is removed after this many days. */
export const PENDING_TRANSACTION_TTL_DAYS = 14;

/** True for a pending row no ledger row was promoted from yet. */
const notEnteredYet = (db: DbExecutor) =>
	notExists(
		db
			.select({ id: transaction.id })
			.from(transaction)
			.where(eq(transaction.matchedFromPendingId, pendingTransaction.id)),
	);

/**
 * Removes every Pending Transaction past its expiry, whether or not its
 * account still syncs. The scheduler and the cron trigger run it each time.
 */
export function removeExpiredPendingTransactions(
	db: DbExecutor,
	now: Date,
): number {
	return db
		.delete(pendingTransaction)
		.where(lte(pendingTransaction.expiresAt, now))
		.returning({ id: pendingTransaction.id })
		.all().length;
}

/**
 * Removes the Pending Transactions of an account, or of Bank Connections,
 * that no longer sync them: the account was closed or switched to Balance
 * Only, or the connections moved to another Budget. Entered-Now rows stay.
 */
export function discardPendingTransactions(
	tx: DbExecutor,
	scope: { accountId: string } | { bankConnectionIds: readonly string[] },
): void {
	tx.delete(pendingTransaction)
		.where(
			"accountId" in scope
				? eq(pendingTransaction.accountId, scope.accountId)
				: inArray(pendingTransaction.bankConnectionId, [
						...scope.bankConnectionIds,
					]),
		)
		.run();
}

/**
 * The Budget's Pending Transactions, newest first. A row entered with Enter
 * Now is in the ledger instead, and an expired row is gone, so both are left
 * out.
 */
export function listPendingTransactions(
	db: DbExecutor,
	budgetId: string,
	{ accountId, now = new Date() }: { accountId?: string; now?: Date } = {},
): PendingTransactionDto[] {
	const filters: (SQL | undefined)[] = [
		eq(financialAccount.budgetId, budgetId),
		accountId ? eq(pendingTransaction.accountId, accountId) : undefined,
		gt(pendingTransaction.expiresAt, now),
		notEnteredYet(db),
	];
	return db
		.select({ row: pendingTransaction, accountName: financialAccount.name })
		.from(pendingTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, pendingTransaction.accountId),
		)
		.where(and(...filters))
		.orderBy(
			desc(pendingTransaction.date),
			asc(pendingTransaction.firstSeenAt),
			asc(pendingTransaction.id),
		)
		.all()
		.map(({ row, accountName }) => ({
			id: row.id,
			accountId: row.accountId,
			accountName,
			date: row.date,
			amount: row.amount,
			originalStatement: row.originalStatement,
			payeeName: row.payeeName,
			firstSeenAt: row.firstSeenAt.toISOString(),
			expiresAt: row.expiresAt.toISOString(),
		}));
}

/**
 * Owner or Editor. Enter Now: promotes a Pending Transaction into a normal
 * uncleared transaction the user can categorize, saved like a register entry.
 * The pending row stays (hidden from the Pending section) until its posting
 * arrives, and that posting matches the promoted row before any other
 * Transaction Match candidate.
 */
export function enterPendingTransaction(
	db: LedgerDb,
	budgetId: string,
	pendingId: string,
	actorRole: BudgetRole,
	{ now = new Date() }: { now?: Date } = {},
): TransactionDto {
	requireWriteRole(actorRole, "Viewers cannot enter Pending Transactions");
	return db.transaction(
		(tx) => {
			const pending = tx
				.select({ row: pendingTransaction })
				.from(pendingTransaction)
				.innerJoin(
					financialAccount,
					eq(financialAccount.id, pendingTransaction.accountId),
				)
				.where(
					and(
						eq(pendingTransaction.id, pendingId),
						eq(financialAccount.budgetId, budgetId),
					),
				)
				.get()?.row;
			if (!pending)
				throw new ServiceError(404, "Pending transaction not found");
			if (pending.expiresAt <= now) {
				throw new ServiceError(409, "This pending transaction expired");
			}
			const alreadyEntered = tx
				.select({ id: transaction.id })
				.from(transaction)
				.where(eq(transaction.matchedFromPendingId, pending.id))
				.get();
			if (alreadyEntered) {
				throw new ServiceError(
					409,
					"This pending transaction was already entered",
				);
			}
			const created = createTransactionEntry(tx, budgetId, {
				accountId: pending.accountId,
				date: pending.date,
				amount: pending.amount,
				...(pending.payeeName ? { payeeName: pending.payeeName } : {}),
				originalStatement: pending.originalStatement,
				cleared: false,
			});
			tx.update(transaction)
				.set({ matchedFromPendingId: pending.id })
				.where(eq(transaction.id, created.id))
				.run();
			return { ...created, matchedFromPendingId: pending.id };
		},
		{ behavior: "immediate" },
	);
}
