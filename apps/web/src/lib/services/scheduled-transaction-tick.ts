import { budget } from "../../db/schema";
import { catchUpDuePostings } from "./due-postings";
import type { LedgerDb } from "./payee-service";

export function startScheduledTransactionTick(
	db: LedgerDb,
	intervalMs: number,
): () => void {
	const timer = setInterval(() => {
		const now = new Date();
		for (const { id } of db.select({ id: budget.id }).from(budget).all()) {
			try {
				catchUpDuePostings(db, id, now);
			} catch (error) {
				console.error(
					`Scheduled Transaction and loan interest catch-up failed for Budget ${id}`,
					error,
				);
			}
		}
	}, intervalMs);
	timer.unref();
	return () => clearInterval(timer);
}
