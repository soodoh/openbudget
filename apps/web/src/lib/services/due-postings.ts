import type { Day } from "../contracts/common";
import { budgetValuationDate } from "../market-data/budget-valuation-date";
import { LoanInterestService } from "./loan-interest-service";
import type { LedgerDb } from "./payee-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";

declare const caughtUp: unique symbol;

/**
 * Proof that this Budget's due postings were posted through `today`. Only
 * `catchUpDuePostings` makes one.
 */
export interface CaughtUpLedger {
	readonly budgetId: string;
	/** In the Budget's timezone. */
	readonly today: Day;
	readonly [caughtUp]: true;
}

/**
 * Posts everything the Budget has due by today: **Scheduled Transactions**,
 * then **Loan Account** interest, whose balance counts a scheduled payment
 * dated on or before the due date. Each posts in its own transaction, so a
 * failed interest posting keeps the scheduled ones, and opens none when nothing
 * is due. Inside a caller's transaction, both roll back with it.
 *
 * In-app reads get here through `requireCaughtUpBudget`. `/api/v1` GETs
 * deliberately don't: posting would write to the ledger and advance the
 * **Budget Revision** under a `read` token (ADR-0008). What they report as due
 * is posted by the server's scheduled tick or the next in-app load.
 */
export function catchUpDuePostings(
	db: LedgerDb,
	budgetId: string,
	now = new Date(),
): CaughtUpLedger {
	const scheduled = new ScheduledTransactionService(db);
	if (scheduled.hasDue(budgetId, now)) scheduled.catchUp(budgetId, now);
	const interest = new LoanInterestService(db);
	if (interest.hasDue(budgetId, now)) interest.catchUp(budgetId, now);
	return {
		budgetId,
		today: budgetValuationDate(db, budgetId, now),
	} as CaughtUpLedger;
}
