import { LoanInterestService } from "./loan-interest-service";
import type { LedgerDb } from "./payee-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";

/**
 * Posts everything the Budget has due by today: **Scheduled Transactions**,
 * then **Loan Account** interest, whose balance counts a scheduled payment
 * dated on or before the due date.
 */
export function catchUpDuePostings(
	db: LedgerDb,
	budgetId: string,
	now = new Date(),
): void {
	new ScheduledTransactionService(db).catchUp(budgetId, now);
	new LoanInterestService(db).catchUp(budgetId, now);
}
