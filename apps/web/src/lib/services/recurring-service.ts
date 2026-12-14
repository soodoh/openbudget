import { and, asc, between, eq, inArray } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	category,
	financialAccount,
	payee,
	scheduledTransaction,
	scheduledTransactionOccurrence,
	transaction,
} from "@/db/schema";
import {
	addDays,
	addMonths,
	type Day,
	dayDistance,
	lastDayOfMonth,
	type Month,
	monthFromDay,
	type RecurringOccurrenceOverride,
	type RecurringOccurrenceStatus,
	type RecurringResolutionSource,
	type ScheduledOccurrenceStatus,
} from "../contracts/common";
import {
	type RecurringMonthDto,
	type RecurringOccurrenceDto,
	recurringOccurrenceName,
} from "../contracts/recurring";
import {
	expandOccurrencesInMonth,
	getTodayInTimezone,
	isStaleOverride,
} from "../planning/occurrences";
import { type DbExecutor, requireBudget, ServiceError } from "./payee-service";
import { liveLinkedTransactionId } from "./scheduled-occurrence-overrides";

/**
 * An unlinked row (Transaction Match or Payee) resolves an occurrence due at
 * most this many days away.
 */
export const RECURRING_MATCH_WINDOW_DAYS = 7;

const transferAccount = alias(financialAccount, "recurring_transfer_account");

type ScheduleRow = ReturnType<typeof loadSchedules>[number];
type LoadedLedgerRow = ReturnType<typeof loadLedgerRows>[number];
type LedgerRow = LoadedLedgerRow & {
	/** For a linked row: the recorded occurrence it was posted for. */
	postedFor: Day | null;
};

/** Identifies one occurrence of a schedule. */
function occurrenceKey(scheduleId: string, dueDate: Day): string {
	return `${scheduleId}|${dueDate}`;
}

interface Occurrence {
	schedule: ScheduleRow;
	dueDate: Day;
	/**
	 * Skipped or Linked on the Recurring page. A Skip never resolves and is
	 * never Missed; a Link whose transaction is gone resolves automatically.
	 */
	override: RecurringOccurrenceOverride | null;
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

interface RecordedOccurrence {
	date: Day;
	status: ScheduledOccurrenceStatus;
	liveLinkedTransactionId: string | null;
}

/** Every recorded occurrence of the schedules, whatever their status, by schedule. */
function loadRecordedOccurrences(
	db: DbExecutor,
	scheduleIds: string[],
): Map<string, RecordedOccurrence[]> {
	const bySchedule = new Map<string, RecordedOccurrence[]>();
	if (scheduleIds.length === 0) return bySchedule;
	const rows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			date: scheduledTransactionOccurrence.occurrenceDate,
			status: scheduledTransactionOccurrence.status,
			liveLinkedTransactionId,
		})
		.from(scheduledTransactionOccurrence)
		.where(
			inArray(
				scheduledTransactionOccurrence.scheduledTransactionId,
				scheduleIds,
			),
		)
		.all();
	for (const { scheduleId, ...occurrence } of rows) {
		const list = bySchedule.get(scheduleId);
		if (list) list.push(occurrence);
		else bySchedule.set(scheduleId, [occurrence]);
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
 * Ledger rows that can resolve an occurrence: the visible rows dated from
 * `from` through `through`, linked or not. Hidden rows stay out, as they do
 * everywhere in the ledger, and Pending Transactions live outside it, so
 * neither resolves one. A linked row whose date was edited out of the range no
 * longer resolves its occurrence.
 */
function loadLedgerRows(
	db: DbExecutor,
	budgetId: string,
	from: Day,
	through: Day,
) {
	return db
		.select(ledgerColumns)
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(transaction.isHidden, false),
				between(transaction.date, from, through),
			),
		)
		.all();
}

/** The ledger rows with these ids, wherever they are dated. */
function loadLedgerRowsById(db: DbExecutor, budgetId: string, ids: string[]) {
	if (ids.length === 0) return [];
	return db
		.select(ledgerColumns)
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				inArray(transaction.id, ids),
			),
		)
		.all();
}

/** The visible ledger rows posted for the schedule, wherever they are dated. */
function loadScheduleLedgerRows(
	db: DbExecutor,
	budgetId: string,
	scheduleId: string,
) {
	return db
		.select(ledgerColumns)
		.from(transaction)
		.innerJoin(financialAccount, eq(financialAccount.id, transaction.accountId))
		.where(
			and(
				eq(financialAccount.budgetId, budgetId),
				eq(transaction.isHidden, false),
				eq(transaction.scheduledTransactionId, scheduleId),
			),
		)
		.all();
}

/**
 * Drops an Active schedule's overrides and orphaned `posted` rows due on or
 * after `nextDate` that are no longer occurrences of it (its cadence was
 * edited since), so they neither show nor hold a linked transaction. A
 * `posted` row whose ledger transaction still exists stays visible as history.
 */
function withoutStaleOverrides(
	db: DbExecutor,
	recorded: Map<string, RecordedOccurrence[]>,
	schedules: Map<string, ScheduleRow>,
): Map<string, RecordedOccurrence[]> {
	const stalePostedScheduleIds: string[] = [];
	for (const [scheduleId, list] of recorded) {
		const schedule = schedules.get(scheduleId);
		if (!schedule) continue;
		if (
			list.some(
				({ date, status }) =>
					status === "posted" && isStaleOverride(schedule, date),
			)
		) {
			stalePostedScheduleIds.push(scheduleId);
		}
	}
	const livePosted =
		stalePostedScheduleIds.length === 0
			? undefined
			: loadLivePostedOccurrenceDates(db, stalePostedScheduleIds);
	return new Map(
		[...recorded].map(([scheduleId, list]) => {
			const schedule = schedules.get(scheduleId);
			return [
				scheduleId,
				list.filter(({ date, status }) => {
					if (!schedule || !isStaleOverride(schedule, date)) return true;
					return (
						status === "posted" &&
						(livePosted?.get(scheduleId)?.has(date) ?? false)
					);
				}),
			];
		}),
	);
}

/**
 * The posted occurrence dates, per schedule id, that still have a live,
 * visible ledger row posted for them (even if the ledger row's date was
 * edited since). Schedules with none are absent.
 */
export function loadLivePostedOccurrenceDates(
	db: DbExecutor,
	scheduleIds: readonly string[],
): Map<string, Set<Day>> {
	const live = new Map<string, Set<Day>>();
	const ids = [...new Set(scheduleIds)];
	if (ids.length === 0) return live;
	const schedules = new Map(
		db
			.select({
				id: scheduledTransaction.id,
				accountId: scheduledTransaction.accountId,
			})
			.from(scheduledTransaction)
			.where(inArray(scheduledTransaction.id, ids))
			.all()
			.map((row) => [row.id, row]),
	);
	if (schedules.size === 0) return live;
	const postedRows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			date: scheduledTransactionOccurrence.occurrenceDate,
		})
		.from(scheduledTransactionOccurrence)
		.where(
			and(
				inArray(scheduledTransactionOccurrence.scheduledTransactionId, ids),
				eq(scheduledTransactionOccurrence.status, "posted"),
			),
		)
		.all();
	if (postedRows.length === 0) return live;
	const posted = new Map<string, Day[]>();
	for (const { scheduleId, date } of postedRows) {
		const list = posted.get(scheduleId);
		if (list) list.push(date as Day);
		else posted.set(scheduleId, [date as Day]);
	}
	const rows = db
		.select(ledgerColumns)
		.from(transaction)
		.where(
			and(
				inArray(transaction.scheduledTransactionId, [...posted.keys()]),
				eq(transaction.isHidden, false),
			),
		)
		.all();
	for (const row of withPostedFor(rows, schedules, posted)) {
		if (row.scheduledTransactionId === null || row.postedFor === null) continue;
		const dates = live.get(row.scheduledTransactionId) ?? new Set<Day>();
		dates.add(row.postedFor);
		live.set(row.scheduledTransactionId, dates);
	}
	return live;
}

/**
 * Whether the occurrence's own posted ledger row still resolves it: the row
 * the schedule posted for it, even if its date was edited since.
 */
export function hasPostedLedgerRow(
	db: DbExecutor,
	schedule: { id: string; accountId: string },
	occurrenceDate: Day,
): boolean {
	return (
		loadLivePostedOccurrenceDates(db, [schedule.id])
			.get(schedule.id)
			?.has(occurrenceDate) ?? false
	);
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
 * occurrence on its date or, for rows whose date was edited, one without a row
 * on its own date. A schedule's edited rows share those occurrences out
 * together, nearest dates first, so two of them never take the same one while
 * another stays free. So an old occurrence's row never pays a later one. Only
 * rows near the viewed month are loaded, so a recorded occurrence far outside
 * it counts as without a row on its own date.
 */
function withPostedFor(
	rows: LoadedLedgerRow[],
	schedules: Map<string, Pick<ScheduleRow, "accountId">>,
	recorded: Map<string, Day[]>,
): LedgerRow[] {
	const isLinked = (row: LoadedLedgerRow) =>
		row.scheduledTransactionId !== null &&
		schedules.get(row.scheduledTransactionId)?.accountId === row.accountId;
	const onOwnDate = new Set(
		rows
			.filter(isLinked)
			.map((row) => occurrenceKey(row.scheduledTransactionId ?? "", row.date)),
	);
	const postedFor = new Map<string, Day | null>();
	const edited = new Map<string, LoadedLedgerRow[]>();
	for (const row of rows) {
		const scheduleId = row.scheduledTransactionId;
		if (!isLinked(row) || scheduleId === null) continue;
		if (recorded.get(scheduleId)?.includes(row.date)) {
			postedFor.set(row.id, row.date);
		} else {
			edited.set(scheduleId, [...(edited.get(scheduleId) ?? []), row]);
		}
	}
	for (const [scheduleId, scheduleRows] of edited) {
		scheduleRows.sort(
			(a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
		);
		const dates = recorded.get(scheduleId) ?? [];
		const open = dates.filter(
			(date) => !onOwnDate.has(occurrenceKey(scheduleId, date)),
		);
		const assignment = minCostMaximumMatching(
			scheduleRows.map(() => open.map((_, index) => index)),
			scheduleRows.map((row) =>
				open.map((date) => dayDistance(date, row.date)),
			),
			open.length,
		);
		scheduleRows.forEach((row, index) => {
			const openIndex = assignment[index];
			postedFor.set(
				row.id,
				openIndex === null
					? (nearest(dates, row.date) ?? null)
					: open[openIndex],
			);
		});
	}
	return rows.map((row) => ({
		...row,
		postedFor: postedFor.get(row.id) ?? null,
	}));
}

function isConfirmed(row: LedgerRow): boolean {
	return row.cleared || row.reviewStatus === "reviewed";
}

/** What the unlinked tiers (Transaction Match, Payee) ask of every row. */
function isUnlinkedCandidate(schedule: ScheduleRow, row: LedgerRow): boolean {
	return (
		schedule.status === "active" &&
		schedule.payeeId !== null &&
		row.payeeId === schedule.payeeId &&
		row.scheduledTransactionId === null &&
		row.entryKind === "normal" &&
		isConfirmed(row)
	);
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
			isUnlinkedCandidate(schedule, row) &&
			row.matchState === "matched" &&
			row.accountId === schedule.accountId &&
			row.amount === schedule.amount &&
			dayDistance(row.date, dueDate) <= RECURRING_MATCH_WINDOW_DAYS,
	},
	{
		via: "payee",
		accepts: ({ schedule, dueDate }, row) =>
			isUnlinkedCandidate(schedule, row) &&
			Math.sign(row.amount) === Math.sign(schedule.amount) &&
			row.amount !== 0 &&
			dayDistance(row.date, dueDate) <= RECURRING_MATCH_WINDOW_DAYS,
	},
];

/**
 * Pairs still-unresolved occurrences with unclaimed rows the tier accepts.
 * Each row resolves at most one occurrence. `reachable` holds every occurrence
 * a loaded row could reach, including those too far from the month to compete.
 *
 * Between schedules, an exact amount wins: a row with the expected amount of
 * any reachable occurrence of one schedule never pays another schedule's
 * occurrence as an amount change. Within those pairs, resolves as many occurrences as possible,
 * then prefers rows with the expected amount, then the nearest dates: a nearer
 * row never leaves another of its schedule's occurrences unresolved when a
 * different pairing would resolve both.
 */
function resolveTier(
	occurrences: Occurrence[],
	reachable: Occurrence[],
	rows: LedgerRow[],
	tier: ResolutionTier,
	claimed: Set<string>,
): void {
	const open = occurrences.filter(
		({ resolution, override }) => !resolution && override !== "skipped",
	);
	const free = rows.filter(({ id }) => !claimed.has(id));
	const isExact = (occurrence: Occurrence, row: LedgerRow) =>
		row.amount === occurrence.schedule.amount && tier.accepts(occurrence, row);
	// The schedules each row pays exactly, whether or not that occurrence is
	// still open, or even competes in this view.
	const exactFor = free.map(
		(row) =>
			new Set(
				reachable
					.filter((occurrence) => isExact(occurrence, row))
					.map(({ schedule }) => schedule.id),
			),
	);
	const pairs = (occurrence: Occurrence, row: LedgerRow, index: number) =>
		tier.accepts(occurrence, row) &&
		(row.amount === occurrence.schedule.amount ||
			[...exactFor[index]].every((id) => id === occurrence.schedule.id));
	const edges = open.map((occurrence) =>
		free.flatMap((row, index) =>
			pairs(occurrence, row, index) ? [{ index, occurrence, row }] : [],
		),
	);
	const distances = edges
		.flat()
		.map(({ occurrence, row }) => dayDistance(row.date, occurrence.dueDate));
	// Any amount mismatch costs more than every date distance together.
	const mismatch =
		1 + Math.max(0, ...distances) * Math.min(open.length, free.length);
	const cost = edges.map((list) =>
		list.map(
			({ occurrence, row }) =>
				(row.amount === occurrence.schedule.amount ? 0 : mismatch) +
				dayDistance(row.date, occurrence.dueDate),
		),
	);
	const assignment = minCostMaximumMatching(
		edges.map((list) => list.map(({ index }) => index)),
		cost,
		free.length,
	);
	assignment.forEach((rowIndex, occurrenceIndex) => {
		if (rowIndex === null) return;
		const row = free[rowIndex];
		open[occurrenceIndex].resolution = { row, via: tier.via };
		claimed.add(row.id);
	});
}

/**
 * Among the matchings of left nodes to right nodes with the most pairs, one
 * with the least total cost (successive shortest augmenting paths). `adjacent`
 * lists each left node's right nodes, and `cost` their costs. Returns each left
 * node's right node, or null. Ties resolve by input order.
 */
function minCostMaximumMatching(
	adjacent: number[][],
	cost: number[][],
	rightCount: number,
): (number | null)[] {
	const leftOf: (number | null)[] = Array(rightCount).fill(null);
	const rightOf: (number | null)[] = adjacent.map(() => null);
	const edgeCost = (left: number, right: number) =>
		cost[left][adjacent[left].indexOf(right)];
	for (;;) {
		// Bellman-Ford from every unmatched left node over the residual graph:
		// unmatched edges forward at their cost, matched ones back at minus it.
		const leftDistance = rightOf.map((right) =>
			right === null ? 0 : Number.POSITIVE_INFINITY,
		);
		const rightDistance: number[] = Array(rightCount).fill(
			Number.POSITIVE_INFINITY,
		);
		const via: (number | null)[] = Array(rightCount).fill(null);
		for (let changed = true; changed; ) {
			changed = false;
			adjacent.forEach((rights, left) => {
				if (leftDistance[left] === Number.POSITIVE_INFINITY) return;
				rights.forEach((right, index) => {
					if (rightOf[left] === right) return;
					const distance = leftDistance[left] + cost[left][index];
					if (distance < rightDistance[right]) {
						rightDistance[right] = distance;
						via[right] = left;
						changed = true;
					}
				});
			});
			leftOf.forEach((left, right) => {
				if (left === null) return;
				const distance = rightDistance[right] - edgeCost(left, right);
				if (distance < leftDistance[left]) {
					leftDistance[left] = distance;
					changed = true;
				}
			});
		}
		let end: number | null = null;
		for (let right = 0; right < rightCount; right++) {
			if (
				leftOf[right] === null &&
				rightDistance[right] < Number.POSITIVE_INFINITY &&
				(end === null || rightDistance[right] < rightDistance[end])
			) {
				end = right;
			}
		}
		if (end === null) return rightOf;
		// Augment: flip every edge on the path back to an unmatched left node.
		for (let right: number | null = end; right !== null; ) {
			const left = via[right] as number;
			const previous = rightOf[left];
			rightOf[left] = right;
			leftOf[right] = left;
			right = previous;
		}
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

function resolveMonthOccurrences(
	db: DbExecutor,
	budgetId: string,
	month: Month,
): Occurrence[] {
	const first = `${month}-01`;
	const last = lastDayOfMonth(month);
	// Occurrences just outside the month compete for the same rows, so a
	// row near a month boundary resolves the same occurrence in either view.
	const from = addDays(first, -RECURRING_MATCH_WINDOW_DAYS);
	const through = addDays(last, RECURRING_MATCH_WINDOW_DAYS);
	// The rows those occurrences can reach, and every occurrence those rows
	// can reach: the exact-amount rule must see an occurrence a row pays
	// exactly even when it is too far from the month to compete.
	const rowsFrom = addDays(from, -RECURRING_MATCH_WINDOW_DAYS);
	const rowsThrough = addDays(through, RECURRING_MATCH_WINDOW_DAYS);
	const reachFrom = addDays(rowsFrom, -RECURRING_MATCH_WINDOW_DAYS);
	const reachThrough = addDays(rowsThrough, RECURRING_MATCH_WINDOW_DAYS);
	// (Four weeks either side, so the neighbouring months below cover it.)

	const schedules = loadSchedules(db, budgetId);
	const scheduleIds = schedules.map(({ id }) => id);
	const scheduleById = new Map(schedules.map((row) => [row.id, row]));
	const recorded = withoutStaleOverrides(
		db,
		loadRecordedOccurrences(db, scheduleIds),
		scheduleById,
	);
	const posted = new Map(
		[...recorded].map(([scheduleId, list]) => [
			scheduleId,
			list.filter(({ status }) => status === "posted").map(({ date }) => date),
		]),
	);
	const occurrences = new Map<string, Occurrence>();
	const reachable = new Map<string, Occurrence>();
	const add = (schedule: ScheduleRow, dueDate: Day) => {
		const key = occurrenceKey(schedule.id, dueDate);
		if (dueDate < reachFrom || dueDate > reachThrough || reachable.has(key)) {
			return;
		}
		const occurrence: Occurrence = {
			schedule,
			dueDate,
			override: null,
			resolution: null,
		};
		reachable.set(key, occurrence);
		if (dueDate >= from && dueDate <= through) {
			occurrences.set(key, occurrence);
		}
	};
	for (const schedule of schedules) {
		for (const nearMonth of neighbouringMonths(month)) {
			for (const dueDate of expandOccurrencesInMonth(schedule, nearMonth)) {
				add(schedule, dueDate);
			}
		}
		for (const { date } of recorded.get(schedule.id) ?? []) {
			add(schedule, date);
		}
	}

	// Skips and Links recorded on the Recurring page apply before any
	// automatic matching, and a linked row resolves nothing else. A Link
	// whose transaction was deleted (or hidden) resolves automatically again.
	const links = [...recorded].flatMap(([scheduleId, list]) =>
		list.flatMap(({ date, liveLinkedTransactionId }) =>
			liveLinkedTransactionId !== null
				? [{ scheduleId, date, transactionId: liveLinkedTransactionId }]
				: [],
		),
	);
	const linkedRows = new Map(
		loadLedgerRowsById(
			db,
			budgetId,
			links.map(({ transactionId }) => transactionId),
		).map((row) => [row.id, { ...row, postedFor: null }]),
	);
	const claimed = new Set(links.map(({ transactionId }) => transactionId));
	for (const { scheduleId, date, transactionId } of links) {
		const occurrence = reachable.get(occurrenceKey(scheduleId, date));
		const row = linkedRows.get(transactionId);
		if (occurrence && row) occurrence.resolution = { row, via: "link" };
	}
	for (const [scheduleId, list] of recorded) {
		for (const { date, status } of list) {
			const occurrence = reachable.get(occurrenceKey(scheduleId, date));
			if (occurrence && status !== "posted") occurrence.override = status;
		}
	}
	const competing = [...reachable.values()].filter(
		({ override, resolution }) =>
			override !== "skipped" && resolution?.via !== "link",
	);

	const rows = withPostedFor(
		loadLedgerRows(db, budgetId, rowsFrom, rowsThrough),
		scheduleById,
		posted,
	);
	// A stable order, so equally good pairings always resolve the same way.
	const candidates = [...occurrences.values()].sort(
		(a, b) =>
			a.dueDate.localeCompare(b.dueDate) ||
			a.schedule.id.localeCompare(b.schedule.id),
	);
	rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
	for (const tier of RESOLUTION_TIERS) {
		resolveTier(candidates, competing, rows, tier, claimed);
	}
	return candidates;
}

/**
 * How the Recurring resolution engine resolves `(scheduleId, occurrenceDate)`,
 * or `null` when no ledger row currently resolves it. Shares `getMonth`'s
 * global matching so user overrides, posted schedule rows, Transaction Matches,
 * and ±7-day Payee rows compete identically across schedules and occurrences.
 */
export function resolveOccurrenceSource(
	db: DbExecutor,
	budgetId: string,
	scheduleId: string,
	occurrenceDate: Day,
): RecurringResolutionSource | null {
	return (
		resolveMonthOccurrences(db, budgetId, monthFromDay(occurrenceDate)).find(
			({ schedule, dueDate }) =>
				schedule.id === scheduleId && dueDate === occurrenceDate,
		)?.resolution?.via ?? null
	);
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
		return {
			month,
			today,
			occurrences: resolveMonthOccurrences(this.db, budgetId, month)
				.filter(
					({ schedule, dueDate, override, resolution }) =>
						dueDate >= first &&
						dueDate <= last &&
						// Paused and Ended schedules show only their linked history
						// and recorded Skips.
						(schedule.status === "active" ||
							override === "skipped" ||
							resolution?.via === "schedule" ||
							resolution?.via === "link"),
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
		const schedule = loadSchedules(this.db, budgetId).find(
			({ id }) => id === scheduleId,
		);
		if (!schedule) throw new ServiceError(404, "Schedule not found");
		const scheduleById = new Map([[schedule.id, schedule]]);
		const recorded =
			withoutStaleOverrides(
				this.db,
				loadRecordedOccurrences(this.db, [schedule.id]),
				scheduleById,
			).get(schedule.id) ?? [];

		const history = new Map<Day, Occurrence>();
		const linkedIds = recorded.flatMap(({ liveLinkedTransactionId }) =>
			liveLinkedTransactionId !== null ? [liveLinkedTransactionId] : [],
		);
		const linkedRows = new Map(
			loadLedgerRowsById(this.db, budgetId, linkedIds).map((row) => [
				row.id,
				{ ...row, postedFor: null },
			]),
		);
		// A Link wins over automatic resolution, as on the month view.
		for (const { date, liveLinkedTransactionId } of recorded) {
			const row =
				liveLinkedTransactionId !== null
					? linkedRows.get(liveLinkedTransactionId)
					: undefined;
			if (row) {
				history.set(date, {
					schedule,
					dueDate: date,
					override: "linked",
					resolution: { row, via: "link" },
				});
			}
		}
		const posted = recorded
			.filter(({ status }) => status === "posted")
			.map(({ date }) => date);
		const postedRows = withPostedFor(
			loadScheduleLedgerRows(this.db, budgetId, schedule.id),
			scheduleById,
			new Map([[schedule.id, posted]]),
		);
		// Prefer the row still on its occurrence's own date when two share one.
		postedRows.sort(
			(a, b) =>
				Number(b.date === b.postedFor) - Number(a.date === a.postedFor) ||
				a.date.localeCompare(b.date) ||
				a.id.localeCompare(b.id),
		);
		for (const row of postedRows) {
			if (row.postedFor === null || history.has(row.postedFor)) continue;
			history.set(row.postedFor, {
				schedule,
				dueDate: row.postedFor,
				override: null,
				resolution: { row, via: "schedule" },
			});
		}
		return [...history.values()]
			.sort((a, b) => b.dueDate.localeCompare(a.dueDate))
			.map((occurrence) => toDto(occurrence, today));
	}
}

function occurrenceStatus(
	row: LedgerRow | undefined,
	expectedAmount: number,
	dueDate: Day,
	today: Day,
	override: RecurringOccurrenceOverride | null,
): RecurringOccurrenceStatus {
	if (override === "skipped") return "skipped";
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
	{ schedule, dueDate, override, resolution }: Occurrence,
	today: Day,
): RecurringOccurrenceDto {
	const row = resolution?.row;
	const status = occurrenceStatus(
		row,
		schedule.amount,
		dueDate,
		today,
		override,
	);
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
