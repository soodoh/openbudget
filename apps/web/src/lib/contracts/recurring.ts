import { z } from "zod";
import {
	type Day,
	DETECTED_RECURRING_FREQUENCIES,
	type DetectedRecurringFrequency,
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

/**
 * Why a transaction can never be the target of an Occurrence Link, or null.
 * The Link action and Migration Import both apply it, so a restored backup
 * holds only Links the app could have made. It covers the two rules about the
 * transaction's relation to schedules; the Link action's other rules (Payee,
 * visibility, entry kind) are its own.
 */
export function occurrenceLinkProblem(transaction: {
	/** It was posted from a Scheduled Transaction. */
	postedFromSchedule: boolean;
	/**
	 * Another occurrence's Link holds it. The Link action ignores a stale Link
	 * (it holds nothing); an import counts any other linked occurrence. The two
	 * agree on stored data because `overrideOccurrence` deletes every other Link
	 * on a transaction, stale ones included, so the app never stores two Links
	 * to one transaction. Don't align one side to the other.
	 */
	heldByAnotherLink: boolean;
}): string | null {
	if (transaction.postedFromSchedule)
		return "An Occurrence Link needs a transaction that was not posted from a Scheduled Transaction";
	if (transaction.heldByAnotherLink)
		return "An Occurrence Link needs a transaction that is not held by another occurrence's Link";
	return null;
}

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
	/**
	 * The schedule's account, transfer destination or a split's transfer
	 * destination is closed, so none of its occurrences can be posted.
	 */
	cannotPost: boolean;
	/**
	 * The schedule or a split line transfers between a Budget Account and a
	 * Tracking Account without a Category the Budget Mode requires, so none of
	 * its occurrences can be posted until it has one.
	 */
	needsCategory: boolean;
	/** The schedule's amount, signed from its account's point of view. */
	expectedAmount: Minor;
	status: RecurringOccurrenceStatus;
	/**
	 * The Skip or Link recorded for this occurrence, if any. A Link whose
	 * transaction was deleted or hidden stays `linked` while the occurrence
	 * resolves automatically, so it can still be unlinked.
	 */
	override: RecurringOccurrenceOverride | null;
	/** `upcoming` because the resolved row is not yet cleared or reviewed. */
	awaitingConfirmation: boolean;
	/** Paid amount minus expected amount; set only for `paid_amount_changed`. */
	delta: Minor | null;
	resolution: RecurringResolutionDto | null;
}

type EnterableOccurrence = Pick<
	RecurringOccurrenceDto,
	| "scheduleStatus"
	| "status"
	| "override"
	| "resolution"
	| "cannotPost"
	| "needsCategory"
>;

/**
 * An Active schedule's occurrence, past or future, that nothing yet resolves,
 * that has no Skip or Link override and that posts to no closed account.
 */
function isOpenToEnter(occurrence: EnterableOccurrence): boolean {
	return (
		occurrence.scheduleStatus === "active" &&
		occurrence.status !== "skipped" &&
		occurrence.override === null &&
		occurrence.resolution === null &&
		!occurrence.cannotPost
	);
}

/** Whether an Editor can Enter Now. */
export function canEnterOccurrence(occurrence: EnterableOccurrence): boolean {
	return isOpenToEnter(occurrence) && !occurrence.needsCategory;
}

/** Why Enter Now is withheld from a schedule that lacks a required Category. */
export const SCHEDULE_NEEDS_CATEGORY_REASON =
	"Add a Category to this schedule to Enter Now";

/** Whether a missing Category is all that withholds Enter Now. */
export function isWithheldForCategory(
	occurrence: EnterableOccurrence,
): boolean {
	return isOpenToEnter(occurrence) && occurrence.needsCategory;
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

/** One ledger transaction of a Detected Recurring candidate's history. */
export interface DetectedRecurringTransactionDto {
	transactionId: string;
	date: Day;
	amount: Minor;
}

/**
 * A recurring pattern found in the ledger by local cadence detection that no
 * Scheduled Transaction covers yet. The account and Category are those of its
 * latest transaction.
 */
export interface DetectedRecurringCandidateDto {
	/**
	 * The pattern's fingerprint: normalised Payee name, cadence, and amount
	 * bucket (the exact amount, or `-*` / `+*` for a Payee's stream of varying
	 * amounts), as a JSON array. Stable while the pattern continues.
	 */
	patternKey: string;
	payeeId: string;
	payeeName: string;
	frequency: DetectedRecurringFrequency;
	/** The latest transaction's amount: the suggested scheduled amount. */
	amount: Minor;
	minAmount: Minor;
	maxAmount: Minor;
	/** Off when the amounts vary more than narrowly (such as a utility bill). */
	suggestedAutoPost: boolean;
	accountId: string;
	accountName: string;
	categoryId: string | null;
	categoryName: string | null;
	/** The transactions that form the pattern, oldest first. */
	history: DetectedRecurringTransactionDto[];
}

/** Dismiss a Detected Recurring candidate, by its pattern fingerprint. */
export const dismissDetectedRecurringInput = z.object({
	patternKey: z.string().min(1),
});
export type DismissDetectedRecurringInput = z.infer<
	typeof dismissDetectedRecurringInput
>;

/**
 * Add a Detected Recurring candidate to Recurring: the schedule takes its
 * Payee, amount, account and Category from the candidate, and the chosen
 * `frequency` and `autoPost` (the UI prefills the suggestions).
 */
export const promoteDetectedRecurringInput = z.object({
	patternKey: z.string().min(1),
	frequency: z.enum(DETECTED_RECURRING_FREQUENCIES),
	autoPost: z.boolean(),
});
export type PromoteDetectedRecurringInput = z.infer<
	typeof promoteDetectedRecurringInput
>;

export interface RecurringMonthDto {
	month: Month;
	/** Today in the budget's timezone. */
	today: Day;
	/** Every occurrence due in `month`, in date order. */
	occurrences: RecurringOccurrenceDto[];
}
