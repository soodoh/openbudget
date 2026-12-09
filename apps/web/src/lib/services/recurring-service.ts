import { and, asc, between, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionOccurrence,
	transaction,
} from "@/db/schema";
import { TRANSACTION_MATCH_WINDOW_DAYS } from "../bank-sync/transaction-match";
import {
	addDays,
	addMonths,
	type Day,
	dayDistance,
	lastDayOfMonth,
	type Month,
	type RecurringResolutionSource,
} from "../contracts/common";
import type {
	RecurringMonthDto,
	RecurringOccurrenceDto,
} from "../contracts/recurring";
import {
	expandOccurrencesInMonth,
	getTodayInTimezone,
} from "../planning/occurrences";
import { type DbExecutor, requireBudget } from "./payee-service";

/** A same-sign Payee row resolves an occurrence due at most this many days away. */
export const RECURRING_PAYEE_MATCH_WINDOW_DAYS = 7;
/** The widest resolution window across every tier. */
const RESOLUTION_WINDOW_DAYS = Math.max(
	RECURRING_PAYEE_MATCH_WINDOW_DAYS,
	TRANSACTION_MATCH_WINDOW_DAYS,
);

const transferAccount = alias(financialAccount, "recurring_transfer_account");

type ScheduleRow = ReturnType<typeof loadSchedules>[number];
type LedgerRow = ReturnType<typeof loadLedgerRows>[number];

interface Occurrence {
	schedule: ScheduleRow;
	dueDate: Day;
	/** Already posted: only a recorded occurrence can own a linked row. */
	recorded: boolean;
	resolution: { row: LedgerRow; via: RecurringResolutionSource } | null;
}

function loadSchedules(db: DbExecutor, budgetId: string) {
	return db
		.select({
			id: scheduledTransaction.id,
			accountId: scheduledTransaction.accountId,
			accountName: financialAccount.name,
			transferAccountName: transferAccount.name,
			frequency: scheduledTransaction.frequency,
			intervalDays: scheduledTransaction.intervalDays,
			nextDate: scheduledTransaction.nextDate,
			endDate: scheduledTransaction.endDate,
			anchorDay: scheduledTransaction.anchorDay,
			autoPost: scheduledTransaction.autoPost,
			status: scheduledTransaction.status,
			amount: scheduledTransaction.amount,
			payeeId: scheduledTransaction.payeeId,
			payeeName: payee.name,
			categoryName: category.name,
			memo: scheduledTransaction.memo,
		})
		.from(scheduledTransaction)
		.innerJoin(
			financialAccount,
			eq(financialAccount.id, scheduledTransaction.accountId),
		)
		.leftJoin(
			transferAccount,
			eq(transferAccount.id, scheduledTransaction.transferAccountId),
		)
		.leftJoin(payee, eq(payee.id, scheduledTransaction.payeeId))
		.leftJoin(category, eq(category.id, scheduledTransaction.categoryId))
		.where(eq(financialAccount.budgetId, budgetId))
		.orderBy(asc(scheduledTransaction.id))
		.all();
}

/** Occurrence dates already posted (recorded), whatever the schedule's status. */
function loadRecordedOccurrences(
	db: DbExecutor,
	scheduleIds: string[],
	from: Day,
	through: Day,
) {
	if (scheduleIds.length === 0) return [];
	return db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			dueDate: scheduledTransactionOccurrence.occurrenceDate,
		})
		.from(scheduledTransactionOccurrence)
		.where(
			and(
				inArray(
					scheduledTransactionOccurrence.scheduledTransactionId,
					scheduleIds,
				),
				between(scheduledTransactionOccurrence.occurrenceDate, from, through),
			),
		)
		.all();
}

const ledgerColumns = {
	id: transaction.id,
	accountId: transaction.accountId,
	date: transaction.date,
	amount: transaction.amount,
	payeeId: transaction.payeeId,
	cleared: transaction.cleared,
	reviewStatus: transaction.reviewStatus,
	scheduledTransactionId: transaction.scheduledTransactionId,
	matchState: transaction.matchState,
	entryKind: transaction.entryKind,
};

/**
 * Ledger rows that can resolve an occurrence: every row linked to one of the
 * schedules (its date may since have been edited), plus unlinked rows dated
 * near the occurrences. Pending Transactions live outside the ledger, so they
 * never resolve one.
 */
function loadLedgerRows(
	db: DbExecutor,
	budgetId: string,
	scheduleIds: string[],
	from: Day,
	through: Day,
) {
	const select = (where: SQL) =>
		db
			.select(ledgerColumns)
			.from(transaction)
			.innerJoin(
				financialAccount,
				eq(financialAccount.id, transaction.accountId),
			)
			.where(and(eq(financialAccount.budgetId, budgetId), where))
			.all();
	const linked =
		scheduleIds.length === 0
			? []
			: select(inArray(transaction.scheduledTransactionId, scheduleIds));
	const unlinked = select(
		and(
			isNull(transaction.scheduledTransactionId),
			between(transaction.date, from, through),
		) as SQL,
	);
	return [...linked, ...unlinked];
}

function displayName(schedule: ScheduleRow): string {
	return (
		schedule.payeeName ?? schedule.transferAccountName ?? schedule.accountName
	);
}

interface ResolutionTier {
	via: RecurringResolutionSource;
	accepts(occurrence: Occurrence, row: LedgerRow): boolean;
}

/**
 * Resolution order. Paused and Ended schedules only keep the rows linked to
 * them; only Active schedules look further.
 */
const RESOLUTION_TIERS: ResolutionTier[] = [
	{
		via: "schedule",
		accepts: ({ schedule, recorded }, row) =>
			recorded &&
			row.scheduledTransactionId === schedule.id &&
			row.accountId === schedule.accountId,
	},
	{
		// A bank row adopted by the user's own unlinked entry in the account.
		via: "transaction_match",
		accepts: ({ schedule, dueDate }, row) =>
			schedule.status === "active" &&
			row.scheduledTransactionId === null &&
			row.matchState === "matched" &&
			row.accountId === schedule.accountId &&
			row.amount === schedule.amount &&
			dayDistance(row.date, dueDate) <= TRANSACTION_MATCH_WINDOW_DAYS,
	},
	{
		via: "payee",
		accepts: ({ schedule, dueDate }, row) =>
			schedule.status === "active" &&
			schedule.payeeId !== null &&
			row.scheduledTransactionId === null &&
			row.entryKind === "normal" &&
			row.payeeId === schedule.payeeId &&
			Math.sign(row.amount) === Math.sign(schedule.amount) &&
			row.amount !== 0 &&
			dayDistance(row.date, dueDate) <= RECURRING_PAYEE_MATCH_WINDOW_DAYS,
	},
];

/**
 * Pairs still-unresolved occurrences with unclaimed rows the tier accepts,
 * best pair first: the expected amount, then the nearest date. Each row
 * resolves at most one occurrence.
 */
function resolveTier(
	occurrences: Occurrence[],
	rows: LedgerRow[],
	tier: ResolutionTier,
	claimed: Set<string>,
): void {
	const pairs: { occurrence: Occurrence; row: LedgerRow }[] = [];
	for (const occurrence of occurrences) {
		if (occurrence.resolution) continue;
		for (const row of rows) {
			if (!claimed.has(row.id) && tier.accepts(occurrence, row)) {
				pairs.push({ occurrence, row });
			}
		}
	}
	pairs.sort(
		(a, b) =>
			Number(a.row.amount !== a.occurrence.schedule.amount) -
				Number(b.row.amount !== b.occurrence.schedule.amount) ||
			dayDistance(a.row.date, a.occurrence.dueDate) -
				dayDistance(b.row.date, b.occurrence.dueDate) ||
			a.occurrence.dueDate.localeCompare(b.occurrence.dueDate) ||
			a.row.date.localeCompare(b.row.date) ||
			a.occurrence.schedule.id.localeCompare(b.occurrence.schedule.id) ||
			a.row.id.localeCompare(b.row.id),
	);
	for (const { occurrence, row } of pairs) {
		if (occurrence.resolution || claimed.has(row.id)) continue;
		occurrence.resolution = { row, via: tier.via };
		claimed.add(row.id);
	}
}

function neighbouringMonths(month: Month): Month[] {
	return [-1, 0, 1].flatMap((delta) => {
		try {
			return [addMonths(month, delta)];
		} catch {
			return [];
		}
	});
}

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
		const first = `${month}-01`;
		const last = lastDayOfMonth(month);
		// Occurrences just outside the month compete for the same rows, so a
		// row near a month boundary resolves the same occurrence in either view.
		const from = addDays(first, -RESOLUTION_WINDOW_DAYS);
		const through = addDays(last, RESOLUTION_WINDOW_DAYS);

		const schedules = loadSchedules(this.db, budgetId);
		const scheduleIds = schedules.map(({ id }) => id);
		const occurrences = new Map<string, Occurrence>();
		const add = (schedule: ScheduleRow, dueDate: Day, recorded: boolean) => {
			const key = `${schedule.id}|${dueDate}`;
			const existing = occurrences.get(key);
			if (existing) existing.recorded ||= recorded;
			else
				occurrences.set(key, { schedule, dueDate, recorded, resolution: null });
		};
		for (const schedule of schedules) {
			for (const nearMonth of neighbouringMonths(month)) {
				for (const dueDate of expandOccurrencesInMonth(schedule, nearMonth)) {
					if (dueDate >= from && dueDate <= through)
						add(schedule, dueDate, false);
				}
			}
		}
		const scheduleById = new Map(schedules.map((row) => [row.id, row]));
		for (const { scheduleId, dueDate } of loadRecordedOccurrences(
			this.db,
			scheduleIds,
			from,
			through,
		)) {
			const schedule = scheduleById.get(scheduleId);
			if (schedule) add(schedule, dueDate, true);
		}

		const rows = loadLedgerRows(
			this.db,
			budgetId,
			scheduleIds,
			addDays(from, -RESOLUTION_WINDOW_DAYS),
			addDays(through, RESOLUTION_WINDOW_DAYS),
		);
		const candidates = [...occurrences.values()];
		const claimed = new Set<string>();
		for (const tier of RESOLUTION_TIERS) {
			resolveTier(candidates, rows, tier, claimed);
		}

		return {
			month,
			today,
			occurrences: candidates
				.filter(
					({ schedule, dueDate, resolution }) =>
						dueDate >= first &&
						dueDate <= last &&
						// Paused and Ended schedules show only their linked history.
						(schedule.status === "active" || resolution?.via === "schedule"),
				)
				.sort(
					(a, b) =>
						a.dueDate.localeCompare(b.dueDate) ||
						displayName(a.schedule).localeCompare(displayName(b.schedule)) ||
						a.schedule.id.localeCompare(b.schedule.id),
				)
				.map((occurrence) => toDto(occurrence, today)),
		};
	}
}

function toDto(
	{ schedule, dueDate, resolution }: Occurrence,
	today: Day,
): RecurringOccurrenceDto {
	const row = resolution?.row;
	const confirmed = row
		? row.cleared || row.reviewStatus === "reviewed"
		: false;
	const delta = row && confirmed ? row.amount - schedule.amount : 0;
	return {
		scheduleId: schedule.id,
		dueDate,
		scheduleStatus: schedule.status,
		frequency: schedule.frequency,
		autoPost: schedule.autoPost,
		accountName: schedule.accountName,
		transferAccountName: schedule.transferAccountName,
		payeeName: schedule.payeeName,
		categoryName: schedule.categoryName,
		memo: schedule.memo,
		expectedAmount: schedule.amount,
		status: !row
			? dueDate < today
				? "missed"
				: "upcoming"
			: !confirmed
				? "upcoming"
				: delta === 0
					? "paid_as_expected"
					: "paid_amount_changed",
		// An unconfirmed row (such as an auto-post still in the Review Queue)
		// is never Paid, and never Missed either.
		awaitingConfirmation: row !== undefined && !confirmed,
		delta: delta === 0 ? null : delta,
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
