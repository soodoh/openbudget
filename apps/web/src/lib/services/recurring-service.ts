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
	type RecurringOccurrenceStatus,
	type RecurringResolutionSource,
} from "../contracts/common";
import {
	type RecurringMonthDto,
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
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
type LoadedLedgerRow = ReturnType<typeof loadLedgerRows>[number];
type LedgerRow = LoadedLedgerRow & {
	/** For a linked row: the recorded occurrence it was posted for. */
	postedFor: Day | null;
};

interface Occurrence {
	schedule: ScheduleRow;
	dueDate: Day;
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
			status: scheduledTransaction.status,
			amount: scheduledTransaction.amount,
			payeeId: scheduledTransaction.payeeId,
			payeeName: payee.name,
			categoryName: category.name,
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

/**
 * Every occurrence date already posted (recorded) for the schedules, whatever
 * their status, by schedule.
 */
function loadRecordedOccurrences(
	db: DbExecutor,
	scheduleIds: string[],
): Map<string, Day[]> {
	const bySchedule = new Map<string, Day[]>();
	if (scheduleIds.length === 0) return bySchedule;
	const rows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			date: scheduledTransactionOccurrence.occurrenceDate,
		})
		.from(scheduledTransactionOccurrence)
		.where(
			inArray(
				scheduledTransactionOccurrence.scheduledTransactionId,
				scheduleIds,
			),
		)
		.all();
	for (const { scheduleId, date } of rows) {
		bySchedule.set(scheduleId, [...(bySchedule.get(scheduleId) ?? []), date]);
	}
	return bySchedule;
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

function nearest(dates: Day[], date: Day): Day | undefined {
	return dates.reduce<Day | undefined>(
		(best, candidate) =>
			best === undefined ||
			dayDistance(candidate, date) < dayDistance(best, date) ||
			(dayDistance(candidate, date) === dayDistance(best, date) &&
				candidate < best)
				? candidate
				: best,
		undefined,
	);
}

/**
 * Ties each linked row in its schedule's account to the one recorded
 * occurrence it was posted for, independent of the viewed month: the
 * occurrence on its date, or else (its date was edited) the nearest one
 * without a row on its own date. So an old occurrence's row never pays a
 * later one.
 */
function withPostedFor(
	rows: LoadedLedgerRow[],
	schedules: Map<string, ScheduleRow>,
	recorded: Map<string, Day[]>,
): LedgerRow[] {
	const isLinked = (row: LoadedLedgerRow) =>
		row.scheduledTransactionId !== null &&
		schedules.get(row.scheduledTransactionId)?.accountId === row.accountId;
	const onOwnDate = new Set(
		rows
			.filter(isLinked)
			.map((row) => `${row.scheduledTransactionId}|${row.date}`),
	);
	return rows.map((row) => {
		if (!isLinked(row) || row.scheduledTransactionId === null) {
			return { ...row, postedFor: null };
		}
		const scheduleId = row.scheduledTransactionId;
		const dates = recorded.get(scheduleId) ?? [];
		if (dates.includes(row.date)) return { ...row, postedFor: row.date };
		const open = dates.filter(
			(date) => !onOwnDate.has(`${scheduleId}|${date}`),
		);
		return {
			...row,
			postedFor: nearest(open, row.date) ?? nearest(dates, row.date) ?? null,
		};
	});
}

function isConfirmed(row: LedgerRow): boolean {
	return row.cleared || row.reviewStatus === "reviewed";
}

interface ResolutionTier {
	via: RecurringResolutionSource;
	accepts(occurrence: Occurrence, row: LedgerRow): boolean;
}

/**
 * Resolution order. Paused and Ended schedules only keep the rows linked to
 * them; only Active schedules look further, and only at confirmed rows (an
 * unconfirmed one would not change the status anyway).
 */
const RESOLUTION_TIERS: ResolutionTier[] = [
	{
		via: "schedule",
		accepts: ({ schedule, dueDate }, row) =>
			row.scheduledTransactionId === schedule.id && row.postedFor === dueDate,
	},
	{
		// A bank row adopted by the user's own unlinked entry for the Payee.
		via: "transaction_match",
		accepts: ({ schedule, dueDate }, row) =>
			schedule.status === "active" &&
			isConfirmed(row) &&
			row.scheduledTransactionId === null &&
			row.matchState === "matched" &&
			row.entryKind === "normal" &&
			row.payeeId === schedule.payeeId &&
			row.accountId === schedule.accountId &&
			row.amount === schedule.amount &&
			dayDistance(row.date, dueDate) <= TRANSACTION_MATCH_WINDOW_DAYS,
	},
	{
		via: "payee",
		accepts: ({ schedule, dueDate }, row) =>
			schedule.status === "active" &&
			isConfirmed(row) &&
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
		const scheduleById = new Map(schedules.map((row) => [row.id, row]));
		const recorded = loadRecordedOccurrences(this.db, scheduleIds);
		const occurrences = new Map<string, Occurrence>();
		const add = (schedule: ScheduleRow, dueDate: Day) => {
			const key = `${schedule.id}|${dueDate}`;
			if (dueDate >= from && dueDate <= through && !occurrences.has(key)) {
				occurrences.set(key, { schedule, dueDate, resolution: null });
			}
		};
		for (const schedule of schedules) {
			for (const nearMonth of neighbouringMonths(month)) {
				for (const dueDate of expandOccurrencesInMonth(schedule, nearMonth)) {
					add(schedule, dueDate);
				}
			}
			for (const dueDate of recorded.get(schedule.id) ?? []) {
				add(schedule, dueDate);
			}
		}

		const rows = withPostedFor(
			loadLedgerRows(
				this.db,
				budgetId,
				scheduleIds,
				addDays(from, -RESOLUTION_WINDOW_DAYS),
				addDays(through, RESOLUTION_WINDOW_DAYS),
			),
			scheduleById,
			recorded,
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
}

function occurrenceStatus(
	row: LedgerRow | undefined,
	expectedAmount: number,
	dueDate: Day,
	today: Day,
): RecurringOccurrenceStatus {
	if (!row) return dueDate < today ? "missed" : "upcoming";
	// An unconfirmed linked row (an auto-post still in the Review Queue) is
	// never Paid, and never Missed either: it is Due / Awaiting confirmation.
	if (!isConfirmed(row)) return "upcoming";
	return row.amount === expectedAmount
		? "paid_as_expected"
		: "paid_amount_changed";
}

function toDto(
	{ schedule, dueDate, resolution }: Occurrence,
	today: Day,
): RecurringOccurrenceDto {
	const row = resolution?.row;
	const status = occurrenceStatus(row, schedule.amount, dueDate, today);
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
