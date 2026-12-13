import { budget } from "../../db/schema";
import { LoanService } from "./loan-service";
import type { LedgerDb } from "./payee-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";

export function startScheduledTransactionTick(
	db: LedgerDb,
	intervalMs: number,
): () => void {
	const schedules = new ScheduledTransactionService(db);
	const loans = new LoanService(db);
	const timer = setInterval(() => {
		const now = new Date();
		for (const { id } of db.select({ id: budget.id }).from(budget).all()) {
			try {
				schedules.catchUp(id, now);
				loans.catchUpMonthlyInterest(id, now);
			} catch (error) {
				console.error(
					`Scheduled Transaction catch-up failed for Budget ${id}`,
					error,
				);
			}
		}
	}, intervalMs);
	timer.unref();
	return () => clearInterval(timer);
}
