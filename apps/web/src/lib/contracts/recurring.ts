import { z } from "zod";
import {
	type Day,
	isValidMonth,
	type Minor,
	type Month,
	type RecurringOccurrenceOverride,
	type RecurringOccurrenceStatus,
	type RecurringResolutionSource,
	type RecurringType,
	type RecurringTypeFilter,
	type ReviewStatus,
	type ScheduleStatus,
	scheduledTransactionName,
} from "./common";
import { scheduledOccurrenceInput } from "./planning";

export const recurringMonthParams = z.object({
	month: z.string().refine(isValidMonth, "Expected YYYY-MM"),
});

/** Link an existing ledger transaction to one occurrence of a schedule. */
export const linkScheduledOccurrenceInput = scheduledOccurrenceInput.extend({
	transactionId: z.string().min(1),
});
export type LinkScheduledOccurrenceInput = z.infer<
	typeof linkScheduledOccurrenceInput
>;

/** A ledger transaction the user may Link to an occurrence. */
export interface RecurringLinkCandidateDto {
	transactionId: string;
	accountId: string;
	accountName: string;
	date: Day;
	amount: Minor;
	memo: string | null;
	cleared: boolean;
	reviewStatus: ReviewStatus;
}

/** The ledger row an occurrence resolved to. */
export interface RecurringResolutionDto {
	transactionId: string;
	accountId: string;
	date: Day;
	amount: Minor;
	via: RecurringResolutionSource;
}

/** One Scheduled Transaction occurrence on the Recurring page. */
export interface RecurringOccurrenceDto {
	scheduleId: string;
	dueDate: Day;
	scheduleStatus: ScheduleStatus;
	accountName: string;
	transferAccountName: string | null;
	payeeName: string | null;
	categoryName: string | null;
	/** The schedule's amount, signed from its account's point of view. */
	expectedAmount: Minor;
	status: RecurringOccurrenceStatus;
	/**
	 * The Skip or Link recorded for this occurrence, if any. A Link whose
	 * transaction was deleted stays `linked` while the occurrence resolves
	 * automatically, so it can still be unlinked.
	 */
	override: RecurringOccurrenceOverride | null;
	/** `upcoming` because the resolved row is not yet cleared or reviewed. */
	awaitingConfirmation: boolean;
	/** Paid amount minus expected amount; set only for `paid_amount_changed`. */
	delta: Minor | null;
	resolution: RecurringResolutionDto | null;
}

/** How an occurrence is named in the List: its Payee, or the transfer. */
export function recurringOccurrenceName({
	payeeName,
	transferAccountName,
	expectedAmount,
}: Pick<
	RecurringOccurrenceDto,
	"payeeName" | "transferAccountName" | "expectedAmount"
>): string {
	return scheduledTransactionName({
		transferAccountName,
		payeeName,
		amount: expectedAmount,
	});
}

/**
 * Transfer schedules are Transfers; of the rest, outflows are Bills / Expenses
 * and inflows (including a zero amount) are Income.
 */
export function recurringOccurrenceType({
	transferAccountName,
	expectedAmount,
}: Pick<
	RecurringOccurrenceDto,
	"transferAccountName" | "expectedAmount"
>): RecurringType {
	if (transferAccountName) {
		return "transfer";
	}
	return expectedAmount < 0 ? "expense" : "income";
}

export function filterRecurringOccurrences(
	occurrences: RecurringOccurrenceDto[],
	filter: RecurringTypeFilter,
): RecurringOccurrenceDto[] {
	return filter === "all"
		? occurrences
		: occurrences.filter((o) => recurringOccurrenceType(o) === filter);
}

export interface RecurringSummary {
	/** Upcoming / Due, including Due / Awaiting confirmation. */
	upcoming: number;
	/** Paid as expected and Paid (amount changed). */
	paid: number;
	missed: number;
	/** The sum of the occurrences' expected amounts, signed; Skipped excluded. */
	net: Minor;
}

/**
 * Both Paid states count as Paid; Due / Awaiting confirmation as Upcoming.
 * A Skipped occurrence won't happen, so it counts in no bucket and not in net.
 */
const SUMMARY_BUCKET: Record<
	RecurringOccurrenceStatus,
	"upcoming" | "paid" | "missed" | null
> = {
	paid_as_expected: "paid",
	paid_amount_changed: "paid",
	upcoming: "upcoming",
	missed: "missed",
	skipped: null,
};

export function summarizeRecurringOccurrences(
	occurrences: RecurringOccurrenceDto[],
): RecurringSummary {
	const summary: RecurringSummary = { upcoming: 0, paid: 0, missed: 0, net: 0 };
	for (const { status, expectedAmount } of occurrences) {
		const bucket = SUMMARY_BUCKET[status];
		if (bucket === null) {
			continue;
		}
		summary[bucket] += 1;
		summary.net += expectedAmount;
	}
	return summary;
}

export interface RecurringMonthDto {
	month: Month;
	/** Today in the budget's timezone. */
	today: Day;
	/** Every occurrence due in `month`, in date order. */
	occurrences: RecurringOccurrenceDto[];
}
