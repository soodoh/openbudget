import { z } from "zod";
import {
	type Day,
	isValidMonth,
	type Minor,
	type Month,
	type RecurringOccurrenceStatus,
	type RecurringResolutionSource,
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
	if (transferAccountName) {
		return `Transfer ${expectedAmount > 0 ? "from" : "to"} ${transferAccountName}`;
	}
	return payeeName ?? "No Payee";
}

export interface RecurringMonthDto {
	month: Month;
	/** Today in the budget's timezone. */
	today: Day;
	/** Every occurrence due in `month`, in date order. */
	occurrences: RecurringOccurrenceDto[];
}
