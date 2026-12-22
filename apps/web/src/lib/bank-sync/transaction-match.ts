/**
 * Transaction Match: a posted bank row pairs with the user's own uncleared
 * entry instead of becoming a second row, and one-click Unmatch undoes it.
 *
 * `findMatchCandidate` is the one candidate query Bank Sync stages share
 * (±10 days here; Pending Transactions narrow it to Entered-Now rows first,
 * transfer legs are ordinary candidates, the reconciliation cutoff runs
 * after it).
 */
import { and, asc, eq, isNull, type SQL, sql } from "drizzle-orm";
import { financialAccount, transaction } from "@/db/schema";
import type { ProviderTransaction } from "@/lib/bank-sync/types";
import type {
	TransactionMatchSnapshot,
	UnmatchTransactionResult,
} from "@/lib/contracts/bank-sync";
import { addDays, type BudgetRole, type Day } from "@/lib/contracts/common";
import {
	type DbExecutor,
	type LedgerDb,
	requireWriteRole,
	ServiceError,
} from "@/lib/services/payee-service";
import { ingestPostedRow } from "@/lib/services/posted-row-ingestion";
import {
	attributedReviewerId,
	eligibleReviewerId,
	loadReviewPolicy,
} from "@/lib/services/review-policy";
import { loadBudgetRuleSet } from "@/lib/services/rule-engine-service";

/** A posted row matches an entry dated at most this many days away. */
export const TRANSACTION_MATCH_WINDOW_DAYS = 10;

export interface MatchCandidateQuery {
	accountId: string;
	/** Exact amount in minor units (sign included). */
	amount: number;
	/** The posted row's date; the closest candidate wins. */
	date: Day;
	/** Inclusive: a candidate `windowDays` away matches, one more does not. */
	windowDays: number;
	/** Narrows the candidates further (e.g. only Entered-Now rows). */
	where?: SQL;
}

export interface MatchCandidate {
	id: string;
	date: Day;
}

/**
 * The entry a posted row should adopt, or null. Candidates are the user's
 * own rows in the account: a normal entry (manual, auto-posted Scheduled
 * Transaction, or a transfer leg) that is uncleared, unreconciled, never
 * imported, not already paired, with the exact amount and dated within
 * `windowDays`. The closest date wins; ties go to the earlier date, then the
 * earlier entry.
 */
export function findMatchCandidate(
	tx: DbExecutor,
	query: MatchCandidateQuery,
): MatchCandidate | null {
	const distance = sql`abs(julianday(${transaction.date}) - julianday(${query.date}))`;
	return (
		tx
			.select({ id: transaction.id, date: transaction.date })
			.from(transaction)
			.where(
				and(
					eq(transaction.accountId, query.accountId),
					eq(transaction.amount, query.amount),
					eq(transaction.entryKind, "normal"),
					eq(transaction.cleared, false),
					eq(transaction.reconciled, false),
					isNull(transaction.importId),
					isNull(transaction.externalTransactionId),
					eq(transaction.matchState, "none"),
					sql`${transaction.date} between ${addDays(query.date, -query.windowDays)} and ${addDays(query.date, query.windowDays)}`,
					query.where,
				),
			)
			.orderBy(
				asc(distance),
				asc(transaction.date),
				asc(transaction.createdAt),
				asc(transaction.id),
			)
			.get() ?? null
	);
}

/**
 * Pairs `row` with the entry `transactionId`: the entry becomes cleared,
 * carries the provider ids and Original Statement, and lands in the Review
 * Queue. Payee, Category, Splits, Tags and Memo stay the user's. What the
 * match overwrote is kept for Unmatch.
 */
export function applyMatch(
	tx: DbExecutor,
	transactionId: string,
	row: ProviderTransaction,
	bankConnectionId: string,
): void {
	const entry = tx
		.select({
			cleared: transaction.cleared,
			originalStatement: transaction.originalStatement,
			reviewStatus: transaction.reviewStatus,
			reviewerId: transaction.reviewerId,
			attributedUserId: transaction.attributedUserId,
			budgetId: financialAccount.budgetId,
		})
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(eq(transaction.id, transactionId))
		.get();
	if (!entry) throw new Error(`Match candidate ${transactionId} not found`);
	// A Transaction Match is an imported row, so autoFlagImported decides
	// whether it lands in the Review Queue; off keeps the user's own status.
	const policy = loadReviewPolicy(tx, entry.budgetId);
	const matchedReview = policy.autoFlagImported
		? {
				reviewStatus: "needs_review" as const,
				reviewerId:
					eligibleReviewerId(tx, entry.budgetId, entry.reviewerId) ??
					(policy.autoAssignReviewerFromAttribution
						? attributedReviewerId(tx, entry.budgetId, entry.attributedUserId)
						: null),
			}
		: {};
	const snapshot: TransactionMatchSnapshot = {
		previous: {
			cleared: entry.cleared,
			originalStatement: entry.originalStatement,
			reviewStatus: entry.reviewStatus,
			reviewerId: entry.reviewerId,
		},
		imported: {
			externalTransactionId: row.externalTransactionId,
			date: row.date,
			amount: row.amount,
			originalStatement: row.originalStatement,
			payeeName: row.payeeName,
			memo: row.memo,
		},
	};
	tx.update(transaction)
		.set({
			cleared: true,
			originalStatement: row.originalStatement,
			...matchedReview,
			bankConnectionId,
			externalTransactionId: row.externalTransactionId,
			matchState: "matched",
			matchedPreviousSnapshot: snapshot,
			updatedAt: new Date(),
		})
		.where(eq(transaction.id, transactionId))
		.run();
}

/**
 * Owner or Editor. Undoes a Transaction Match: the user's entry goes back to
 * how it was before the match, and the import becomes its own cleared Needs
 * Review row through Transaction Rules. That row keeps the provider id, so
 * later syncs recognize it and never match or import it again.
 */
export function unmatchTransaction(
	db: LedgerDb,
	budgetId: string,
	transactionId: string,
	actorRole: BudgetRole,
): UnmatchTransactionResult {
	requireWriteRole(actorRole, "Viewers cannot unmatch transactions");
	return db.transaction(
		(tx) => {
			const entry = tx
				.select({
					accountId: transaction.accountId,
					bankConnectionId: transaction.bankConnectionId,
					matchState: transaction.matchState,
					reconciled: transaction.reconciled,
					reviewerId: transaction.reviewerId,
					snapshot: transaction.matchedPreviousSnapshot,
				})
				.from(transaction)
				.innerJoin(
					financialAccount,
					eq(financialAccount.id, transaction.accountId),
				)
				.where(
					and(
						eq(transaction.id, transactionId),
						eq(financialAccount.budgetId, budgetId),
					),
				)
				.get();
			if (!entry) throw new ServiceError(404, "Transaction not found");
			if (entry.matchState !== "matched" || !entry.snapshot) {
				throw new ServiceError(409, "This transaction is not matched");
			}
			if (entry.reconciled) {
				throw new ServiceError(
					409,
					"Reconciled transactions cannot be unmatched",
				);
			}
			const { previous, imported } = entry.snapshot;
			// A Reviewed entry gets back the reviewer it recorded. An open one
			// can't go back to someone who is no longer an Owner or Editor; a
			// match that recorded no Reviewer falls back to the row's current one.
			const reviewerId =
				previous.reviewStatus === "reviewed"
					? (previous.reviewerId ?? null)
					: eligibleReviewerId(
							tx,
							budgetId,
							previous.reviewerId === undefined
								? entry.reviewerId
								: previous.reviewerId,
						);
			// Release the provider id first: it is unique per account.
			tx.update(transaction)
				.set({
					...previous,
					reviewerId,
					bankConnectionId: null,
					externalTransactionId: null,
					matchState: "none",
					matchedPreviousSnapshot: null,
					updatedAt: new Date(),
				})
				.where(eq(transaction.id, transactionId))
				.run();
			const importedId = ingestPostedRow(
				tx,
				loadBudgetRuleSet(tx, budgetId),
				{ id: entry.accountId, budgetId },
				{
					date: imported.date,
					amount: imported.amount,
					originalStatement: imported.originalStatement,
					payeeName: imported.payeeName,
					memo: imported.memo,
					externalId: imported.externalTransactionId,
				},
				{ cleared: true, bankConnectionId: entry.bankConnectionId },
			);
			return { restoredId: transactionId, importedId };
		},
		{ behavior: "immediate" },
	);
}
