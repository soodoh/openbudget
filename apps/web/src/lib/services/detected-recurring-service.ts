import { and, eq } from "drizzle-orm";
import { recurringDetectionDismissal } from "../../db/schema";
import type {
	BudgetRole,
	Day,
	DetectedRecurringFrequency,
} from "../contracts/common";
import type { ScheduledTransactionDto } from "../contracts/planning";
import type {
	DetectedRecurringCandidateDto,
	DismissDetectedRecurringInput,
	PromoteDetectedRecurringInput,
} from "../contracts/recurring";
import { generateId } from "../id";
import {
	advanceScheduledDate,
	getTodayInTimezone,
} from "../planning/occurrences";
import {
	type DbExecutor,
	type LedgerDb,
	requireBudget,
	requireWriteRole,
	ServiceError,
} from "./payee-service";
import { RecurringDetectionService } from "./recurring-detection-service";
import { ScheduledTransactionService } from "./scheduled-transaction-service";

/**
 * The first date on `frequency`'s cadence after both the candidate's latest
 * transaction and today, so a promoted schedule never auto-posts a charge
 * the ledger already holds or one that is already past.
 */
function firstScheduledDateAfter(
	latest: Day,
	today: Day,
	frequency: DetectedRecurringFrequency,
): Day {
	const anchorDay = Number(latest.slice(8));
	let date = latest;
	while (date <= today) {
		const next = advanceScheduledDate(date, frequency, null, anchorDay);
		if (next === null) {
			throw new ServiceError(422, "Cannot schedule the next occurrence");
		}
		date = next;
	}
	return date;
}

/**
 * The write side of the Detected Recurring tab (ADR-0006): promote a
 * candidate into a standard Scheduled Transaction, or dismiss its pattern for
 * good. Both act on the candidate local detection finds right now, so the
 * client never supplies the Payee, amount or account. Owners and Editors only.
 */
export class DetectedRecurringService {
	constructor(private readonly db: LedgerDb) {}

	/**
	 * Stores the pattern fingerprint so detection never proposes it again.
	 * Dismissing a pattern that is already dismissed does nothing.
	 */
	dismiss(
		budgetId: string,
		{ patternKey }: DismissDetectedRecurringInput,
		actorRole: BudgetRole,
		actorUserId: string,
		now = new Date(),
	): { patternKey: string } {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				requireBudget(tx, budgetId);
				const dismissed = tx
					.select({ id: recurringDetectionDismissal.id })
					.from(recurringDetectionDismissal)
					.where(
						and(
							eq(recurringDetectionDismissal.budgetId, budgetId),
							eq(recurringDetectionDismissal.patternKey, patternKey),
						),
					)
					.get();
				if (dismissed) return { patternKey };
				const candidate = findCandidate(tx, budgetId, patternKey, now);
				tx.insert(recurringDetectionDismissal)
					.values({
						id: generateId(),
						budgetId,
						payeeId: candidate.payeeId,
						patternKey,
						dismissedBy: actorUserId,
					})
					.onConflictDoNothing()
					.run();
				return { patternKey };
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Creates one Scheduled Transaction for the candidate's Payee, account,
	 * Category and latest amount, on the chosen frequency and `autoPost`. The
	 * pattern then drops out of detection because a schedule covers it.
	 */
	promote(
		budgetId: string,
		{ patternKey, frequency, autoPost }: PromoteDetectedRecurringInput,
		actorRole: BudgetRole,
		now = new Date(),
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		const { timezone } = requireBudget(this.db, budgetId);
		const candidate = findCandidate(this.db, budgetId, patternKey, now);
		const latest = candidate.history[candidate.history.length - 1];
		return new ScheduledTransactionService(this.db).create(
			budgetId,
			{
				accountId: candidate.accountId,
				frequency,
				nextDate: firstScheduledDateAfter(
					latest.date,
					getTodayInTimezone(timezone, now),
					frequency,
				),
				autoPost,
				amount: candidate.amount,
				payeeId: candidate.payeeId,
				categoryId: candidate.categoryId,
			},
			actorRole,
		);
	}
}

/** The candidate detection proposes for `patternKey` now, or a 404. */
function findCandidate(
	db: DbExecutor,
	budgetId: string,
	patternKey: string,
	now: Date,
): DetectedRecurringCandidateDto {
	const candidate = new RecurringDetectionService(db)
		.detect(budgetId, now)
		.find((found) => found.patternKey === patternKey);
	if (!candidate) {
		throw new ServiceError(404, "Detected Recurring pattern not found");
	}
	return candidate;
}
