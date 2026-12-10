import { z } from "zod";
import {
	type Day,
	isValidMonth,
	type Minor,
	type Month,
	type RecurringOccurrenceStatus,
	type RecurringResolutionSource,
	type ScheduleStatus,
	scheduledTransactionName,
} from "./common";

export const recurringMonthParams = z.object({
	month: z.string().refine(isValidMonth, "Expected YYYY-MM"),
});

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

/** What a Scheduled Transaction occurrence is, for the Recurring type pills. */
export type RecurringType = "expense" | "income" | "transfer";

export const RECURRING_TYPE_FILTERS = [
	{ id: "all", label: "All" },
	{ id: "expense", label: "Bills / Expenses" },
	{ id: "income", label: "Income" },
	{ id: "transfer", label: "Transfers" },
] as const;
export type RecurringTypeFilter = (typeof RECURRING_TYPE_FILTERS)[number]["id"];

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
	/** The sum of the occurrences' expected amounts, signed. */
	net: Minor;
}

export function summarizeRecurringOccurrences(
	occurrences: RecurringOccurrenceDto[],
): RecurringSummary {
	const summary: RecurringSummary = { upcoming: 0, paid: 0, missed: 0, net: 0 };
	for (const { status, expectedAmount } of occurrences) {
		if (status === "upcoming") {
			summary.upcoming += 1;
		} else if (status === "missed") {
			summary.missed += 1;
		} else {
			summary.paid += 1;
		}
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
