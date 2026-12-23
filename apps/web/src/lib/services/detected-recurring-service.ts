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
import {
	RecurringDetectionService,
	scheduleFitsCadence,
} from "./recurring-detection-service";
import {
	dayOfMonth,
	ScheduledTransactionService,
} from "./scheduled-transaction-service";

/**
 * The first date on `frequency`'s cadence strictly after both the
 * candidate's latest transaction and today, stepping from the latest
 * transaction's day of month (`anchorDay`). A promoted schedule so never
 * auto-posts a charge the ledger already holds or one already due today or
 * past: a charge still late within the cadence's tolerance is not entered
 * for it, and the first occurrence is the next period.
 */
function firstScheduledDateAfter(
	latest: Day,
	today: Day,
	frequency: DetectedRecurringFrequency,
	anchorDay: number,
): Day {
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
 * candidate (the **Add to Recurring** action) into a standard Scheduled Transaction, or dismiss its pattern for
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
				insertDismissal(tx, budgetId, candidate, actorUserId);
				return { patternKey };
			},
			{ behavior: "immediate" },
		);
	}

	/**
	 * Add to Recurring: creates one Scheduled Transaction for the candidate's
	 * Payee, account, Category and latest amount, on the chosen frequency and
	 * `autoPost`. The pattern then drops out of detection because a schedule
	 * covers it. A schedule on another frequency than the detected one doesn't
	 * cover it, so that also dismisses the pattern. The candidate check and the
	 * writes share one transaction, so two promotes (or a dismiss) of one
	 * pattern cannot both succeed.
	 */
	promote(
		budgetId: string,
		{ patternKey, frequency, autoPost }: PromoteDetectedRecurringInput,
		actorRole: BudgetRole,
		actorUserId: string,
		now = new Date(),
	): ScheduledTransactionDto {
		requireWriteRole(actorRole);
		return this.db.transaction(
			(tx) => {
				const { timezone } = requireBudget(tx, budgetId);
				const candidate = findCandidate(tx, budgetId, patternKey, now);
				const schedule = { frequency, intervalDays: null };
				if (!scheduleFitsCadence(schedule, candidate.frequency)) {
					insertDismissal(tx, budgetId, candidate, actorUserId);
				}
				const latest = candidate.history[candidate.history.length - 1];
				// The detected day of month, kept even where a short month clamps
				// the first date (a charge on the 31st stays on the 31st).
				const anchorDay = dayOfMonth(latest.date);
				return new ScheduledTransactionService(this.db).createWithin(
					tx,
					budgetId,
					{
						accountId: candidate.accountId,
						frequency,
						nextDate: firstScheduledDateAfter(
							latest.date,
							getTodayInTimezone(timezone, now),
							frequency,
							anchorDay,
						),
						autoPost,
						amount: candidate.amount,
						payeeId: candidate.payeeId,
						categoryId: candidate.categoryId,
					},
					actorRole,
					anchorDay,
				);
			},
			{ behavior: "immediate" },
		);
	}
}

/** Stores a candidate's fingerprint so detection leaves it out for good. */
function insertDismissal(
	db: DbExecutor,
	budgetId: string,
	{ payeeId, patternKey }: DetectedRecurringCandidateDto,
	actorUserId: string,
): void {
	db.insert(recurringDetectionDismissal)
		.values({
			id: generateId(),
			budgetId,
			payeeId,
			patternKey,
			dismissedBy: actorUserId,
		})
		.onConflictDoNothing()
		.run();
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
