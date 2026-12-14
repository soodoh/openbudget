import type {
	Day,
	Month,
	RecurringOccurrenceStatus,
	RecurringResolutionSource,
} from "../contracts/common";
import {
	type RecurringMonthDto,
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
} from "../contracts/recurring";
import { getTodayInTimezone } from "../planning/occurrences";
import {
	loadBudgetSchedules,
	loadRecordedOccurrences,
	type OccurrenceLedgerRow,
	type OccurrenceState,
	type ResolvedOccurrence,
	resolveMonth,
} from "./occurrence-state";
import { type DbExecutor, requireBudget, ServiceError } from "./payee-service";

/**
 * The Recurring page's read model (ADR-0006): every Scheduled Transaction
 * occurrence due in a month, each with its confirmation-gated status. Never
 * writes: resolving an occurrence against the ledger only changes what is
 * displayed, never records an occurrence or moves `nextDate`.
 */
export class RecurringService {
	constructor(private readonly db: DbExecutor) {}

	getMonth(
		budgetId: string,
		month: Month,
		now = new Date(),
	): RecurringMonthDto {
		const { timezone } = requireBudget(this.db, budgetId);
		const today = getTodayInTimezone(timezone, now);
		return {
			month,
			today,
			occurrences: resolveMonth(this.db, budgetId, month)
				.filter(
					({ schedule, override, state }) =>
						// Paused and Ended schedules show only their linked history
						// and recorded Skips.
						schedule.status === "active" ||
						override === "skipped" ||
						state.kind === "posted" ||
						state.kind === "linked",
				)
				.map((occurrence) => toDto(occurrence, today))
				.sort(
					(a, b) =>
						a.dueDate.localeCompare(b.dueDate) ||
						recurringOccurrenceName(a).localeCompare(
							recurringOccurrenceName(b),
						) ||
						a.scheduleId.localeCompare(b.scheduleId),
				),
		};
	}

	/**
	 * Every occurrence of one schedule that a ledger row resolves explicitly:
	 * the rows it posted and the ones Linked to it, newest first, in any month.
	 * The schedule's status doesn't matter, so Paused and Ended schedules keep
	 * their history. A Skip, and an occurrence whose row was deleted or hidden,
	 * isn't history. Never writes.
	 */
	getScheduleHistory(
		budgetId: string,
		scheduleId: string,
		now = new Date(),
	): RecurringOccurrenceDto[] {
		const { timezone } = requireBudget(this.db, budgetId);
		const today = getTodayInTimezone(timezone, now);
		const schedule = loadBudgetSchedules(this.db, budgetId).find(
			({ id }) => id === scheduleId,
		);
		if (!schedule) throw new ServiceError(404, "Schedule not found");
		return loadRecordedOccurrences(this.db, [schedule])
			.resolutions(schedule.id)
			.map(({ date, state }) =>
				toDto(
					{
						schedule,
						dueDate: date,
						override: state.kind === "linked" ? "linked" : null,
						state,
					},
					today,
				),
			);
	}
}

function isConfirmed(row: OccurrenceLedgerRow): boolean {
	return row.cleared || row.reviewStatus === "reviewed";
}

/** How the Recurring page labels the row that resolves an occurrence. */
function resolutionOf(
	state: OccurrenceState,
): { row: OccurrenceLedgerRow; via: RecurringResolutionSource } | null {
	switch (state.kind) {
		case "posted":
			return { row: state.row, via: "schedule" };
		case "linked":
			return { row: state.row, via: "link" };
		case "auto":
			return { row: state.row, via: state.via };
		default:
			return null;
	}
}

function occurrenceStatus(
	row: OccurrenceLedgerRow | undefined,
	expectedAmount: number,
	dueDate: Day,
	today: Day,
	state: OccurrenceState,
): RecurringOccurrenceStatus {
	if (state.kind === "skipped") return "skipped";
	if (!row) return dueDate < today ? "missed" : "upcoming";
	// Only a linked row can be unconfirmed here (the other tiers take only
	// confirmed rows). It is an auto-post still in the Review Queue, or a post
	// flagged back into it: nothing records which, and either way the
	// occurrence was posted and only awaits confirmation. So it is never Paid,
	// and never Missed either: it is Due / Awaiting confirmation.
	if (!isConfirmed(row)) return "upcoming";
	return row.amount === expectedAmount
		? "paid_as_expected"
		: "paid_amount_changed";
}

function toDto(
	{ schedule, dueDate, override, state }: ResolvedOccurrence,
	today: Day,
): RecurringOccurrenceDto {
	const resolution = resolutionOf(state);
	const row = resolution?.row;
	const status = occurrenceStatus(row, schedule.amount, dueDate, today, state);
	return {
		scheduleId: schedule.id,
		dueDate,
		scheduleStatus: schedule.status,
		accountName: schedule.accountName,
		transferAccountName: schedule.transferAccountName,
		payeeName: schedule.payeeName,
		categoryName: schedule.categoryName,
		expectedAmount: schedule.amount,
		status,
		override,
		awaitingConfirmation: row !== undefined && !isConfirmed(row),
		delta:
			row && status === "paid_amount_changed"
				? row.amount - schedule.amount
				: null,
		resolution:
			resolution && row
				? {
						transactionId: row.id,
						accountId: row.accountId,
						date: row.date,
						amount: row.amount,
						via: resolution.via,
					}
				: null,
	};
}
