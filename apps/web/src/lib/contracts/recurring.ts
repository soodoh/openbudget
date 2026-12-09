import { z } from "zod";
import {
	type Day,
	isValidMonth,
	type Minor,
	type Month,
	type RecurringOccurrenceStatus,
	type RecurringResolutionSource,
	type ScheduleFrequency,
	type ScheduleStatus,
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
	frequency: ScheduleFrequency;
	autoPost: boolean;
	accountName: string;
	transferAccountName: string | null;
	payeeName: string | null;
	categoryName: string | null;
	memo: string | null;
	/** The schedule's amount, signed from its account's point of view. */
	expectedAmount: Minor;
	status: RecurringOccurrenceStatus;
	/** `upcoming` because the resolved row is not yet cleared or reviewed. */
	awaitingConfirmation: boolean;
	/** Paid amount minus expected amount; set only for `paid_amount_changed`. */
	delta: Minor | null;
	resolution: RecurringResolutionDto | null;
}

export interface RecurringMonthDto {
	month: Month;
	/** Today in the budget's timezone. */
	today: Day;
	/** Every occurrence due in `month`, in date order. */
	occurrences: RecurringOccurrenceDto[];
}
