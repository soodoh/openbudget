/**
 * Occurrence State: the one place that answers *what state is occurrence
 * (schedule, date) in?* This module holds the recorded tier: what the
 * schedule's recorded occurrences (posted, Skip, Link) and their ledger rows
 * say, without Transaction Match or Payee matching.
 */
import { and, asc, eq, gt, inArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";
import {
	scheduledTransaction,
	scheduledTransactionOccurrence,
	transaction,
} from "@/db/schema";
import {
	type Day,
	dayDistance,
	type RecurringResolutionSource,
	type ScheduledOccurrenceStatus,
	type ScheduleFrequency,
	type ScheduleStatus,
} from "../contracts/common";
import { isStaleOverride, isUpcomingOccurrence } from "../planning/occurrences";
import type { DbExecutor } from "./payee-service";

const linkedTransaction = alias(transaction, "linked_transaction");

/** Schedule fields occurrence state depends on (cadence, stale rule, matching). */
export type OccurrenceSchedule = {
	id: string;
	accountId: string;
	status: ScheduleStatus;
	frequency: ScheduleFrequency;
	intervalDays: number | null;
	nextDate: Day;
	endDate: Day | null;
	anchorDay: number | null;
	amount: number;
	payeeId: string | null;
};

/** The ledger columns an occurrence's resolving row is read with. */
export const ledgerColumns = {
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

/** A ledger row that resolves an occurrence. */
export type OccurrenceLedgerRow = Pick<
	typeof transaction.$inferSelect,
	keyof typeof ledgerColumns
>;

export type RecordedOccurrenceState =
	/** Not on the schedule's cadence, or a stale record (`isStaleOverride`). */
	| { kind: "off_schedule" }
	/** Unresolved, including an orphaned post and a Link to a hidden or deleted row. */
	| { kind: "open" }
	/** Posted: the live, visible row the schedule posted for it, even if re-dated. */
	| { kind: "posted"; row: OccurrenceLedgerRow }
	| { kind: "skipped" }
	/** Linked to a live, visible row (`liveLink`). */
	| { kind: "linked"; row: OccurrenceLedgerRow };

export type OccurrenceState =
	| RecordedOccurrenceState
	| {
			kind: "auto";
			via: Extract<RecurringResolutionSource, "transaction_match" | "payee">;
			row: OccurrenceLedgerRow;
	  };

/** A recorded state that a ledger row resolves: `posted` or `linked`. */
export type RecordedResolution = Extract<
	RecordedOccurrenceState,
	{ row: unknown }
>;

/**
 * The recorded tier of a batch of schedules' occurrences.
 *
 * Invariants:
 * 1. Precedence: a stale record (`isStaleOverride`) is `off_schedule`, except
 *    that a stale `posted` record whose ledger row is still live stays
 *    `posted` (history). A date with no record that is not an upcoming
 *    occurrence is also `off_schedule`; a record counts as an occurrence on
 *    its own only before `nextDate`. Then `posted` (live row), `linked`
 *    (live Link), `skipped`, and otherwise `open`.
 * 2. Hidden or deleted ledger rows never resolve anything: an orphaned
 *    `posted` record and a Link to a hidden or deleted row are `open`.
 * 3. Posted rows pair against all of the schedule's visible rows, whatever
 *    their date, so an earlier re-dated row never pays a later occurrence.
 * 4. Loaded with `after`, it answers only for dates after it: `stateOf`
 *    throws `RangeError` for an earlier date, and `resolvedDates` and
 *    `resolutions` leave earlier dates out.
 * 5. It is a snapshot of the transaction it was loaded in. Load it again
 *    after writing a schedule's occurrences, its ledger rows, or `nextDate`.
 *
 * Every method throws for a schedule it was not loaded with.
 */
export interface RecordedOccurrences {
	stateOf(scheduleId: string, date: Day): RecordedOccurrenceState;
	/** Dates in state `posted`, `skipped` or `linked`. */
	resolvedDates(scheduleId: string): ReadonlySet<Day>;
	/** `posted` and `linked` states, newest first, in any month (schedule history). */
	resolutions(scheduleId: string): { date: Day; state: RecordedResolution }[];
}

/** Identifies one occurrence of a schedule. */
function occurrenceKey(scheduleId: string, dueDate: string): string {
	return `${scheduleId}|${dueDate}`;
}

export interface PostedLedgerRowCandidate {
	id: string;
	accountId: string;
	date: string;
	scheduledTransactionId: string | null;
}

interface RecordedPostedOccurrence {
	scheduleId: string;
	accountId: string;
	date: Day;
}

/**
 * A Link whose transaction still exists and is not hidden pays its occurrence.
 */
export const liveLink = sql<boolean>`(${and(
	eq(scheduledTransactionOccurrence.status, "linked"),
	sql`exists (select 1 from ${transaction} as ${sql.identifier("linked_transaction")} where ${and(
		eq(
			linkedTransaction.id,
			scheduledTransactionOccurrence.linkedTransactionId,
		),
		eq(linkedTransaction.isHidden, false),
	)})`,
)})`.mapWith(Boolean);

/**
 * The linked transaction id when the occurrence has a `liveLink`, or null.
 * The Recurring read model selects this so it shares the same visibility rule
 * as `resolvedByOverride`.
 */
export const liveLinkedTransactionId = sql<
	string | null
>`case when ${liveLink} then ${scheduledTransactionOccurrence.linkedTransactionId} else null end`;

/**
 * A Skip, or a Link whose transaction still exists and is not hidden, resolves
 * its occurrence. A Link whose transaction was deleted or hidden reverts to
 * automatic resolution. `nextDate` advancement, auto-post catch-up, and the
 * scheduled projections share this rule so they cannot drift.
 */
export const resolvedByOverride = or(
	eq(scheduledTransactionOccurrence.status, "skipped"),
	liveLink,
);

/**
 * An occurrence already recorded as posted, or resolved by an override. A
 * posted one can lie on or after `nextDate` once an undo moves `nextDate` back
 * before it or it is entered early; while its posted ledger row still exists,
 * it must neither be posted again nor projected.
 */
const resolvedOccurrence = or(
	eq(scheduledTransactionOccurrence.status, "posted"),
	resolvedByOverride,
);

/**
 * The dates resolved by a Skip, a live Link, or a posted occurrence whose
 * ledger row still exists, per schedule id. With `after`, only dates later
 * than it. Schedules with none are absent. `nextDate` advancement and undo
 * rewind use it until they move to `loadRecordedOccurrences`, whose
 * `resolvedDates` also applies the stale rule.
 */
export function loadResolvedOccurrenceDates(
	db: DbExecutor,
	scheduleIds: readonly string[],
	options: { after?: Day } = {},
): Map<string, Set<Day>> {
	const byScheduleId = new Map<string, Set<Day>>();
	if (scheduleIds.length === 0) return byScheduleId;
	// Load candidate overrides after `options.after` alongside all recorded
	// `posted` dates of the requested schedules in one query so `withPostedFor`
	// keeps earlier re-dated posts paired with their own occurrences without a
	// second occurrence query.
	const rows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			accountId: scheduledTransaction.accountId,
			date: scheduledTransactionOccurrence.occurrenceDate,
			status: scheduledTransactionOccurrence.status,
		})
		.from(scheduledTransactionOccurrence)
		.innerJoin(
			scheduledTransaction,
			eq(
				scheduledTransaction.id,
				scheduledTransactionOccurrence.scheduledTransactionId,
			),
		)
		.where(
			and(
				inArray(
					scheduledTransactionOccurrence.scheduledTransactionId,
					scheduleIds as string[],
				),
				options.after === undefined
					? resolvedOccurrence
					: or(
							eq(scheduledTransactionOccurrence.status, "posted"),
							and(
								gt(
									scheduledTransactionOccurrence.occurrenceDate,
									options.after,
								),
								resolvedByOverride,
							),
						),
			),
		)
		.orderBy(
			asc(scheduledTransactionOccurrence.scheduledTransactionId),
			asc(scheduledTransactionOccurrence.occurrenceDate),
		)
		.all();
	const inWindow = (date: string) =>
		options.after === undefined || date > options.after;
	const postedInWindow = new Set<string>();
	for (const { scheduleId, date, status } of rows) {
		if (status === "posted" && inWindow(date)) {
			postedInWindow.add(scheduleId);
		}
	}
	const livePosted =
		postedInWindow.size === 0
			? undefined
			: resolveLivePostedOccurrenceDates(
					db,
					rows
						.filter(
							({ scheduleId, status }) =>
								status === "posted" && postedInWindow.has(scheduleId),
						)
						.map(({ scheduleId, accountId, date }) => ({
							scheduleId,
							accountId,
							date: date as Day,
						})),
				);
	for (const { scheduleId, date, status } of rows) {
		if (!inWindow(date)) continue;
		if (status === "posted" && !livePosted?.get(scheduleId)?.has(date as Day)) {
			continue;
		}
		const dates = byScheduleId.get(scheduleId) ?? new Set<Day>();
		dates.add(date as Day);
		byScheduleId.set(scheduleId, dates);
	}
	return byScheduleId;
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
	const ids = [...new Set(scheduleIds)];
	if (ids.length === 0) return new Map();
	const postedRows = db
		.select({
			scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
			accountId: scheduledTransaction.accountId,
			date: scheduledTransactionOccurrence.occurrenceDate,
		})
		.from(scheduledTransactionOccurrence)
		.innerJoin(
			scheduledTransaction,
			eq(
				scheduledTransaction.id,
				scheduledTransactionOccurrence.scheduledTransactionId,
			),
		)
		.where(
			and(
				inArray(scheduledTransactionOccurrence.scheduledTransactionId, ids),
				eq(scheduledTransactionOccurrence.status, "posted"),
			),
		)
		.orderBy(
			asc(scheduledTransactionOccurrence.scheduledTransactionId),
			asc(scheduledTransactionOccurrence.occurrenceDate),
		)
		.all();
	return resolveLivePostedOccurrenceDates(
		db,
		postedRows.map(({ scheduleId, accountId, date }) => ({
			scheduleId,
			accountId,
			date: date as Day,
		})),
	);
}

/**
 * Queries visible ledger rows once for the schedules in `postedRows` and
 * returns the occurrence dates that still have a live posted row (even if
 * re-dated). Schedules with none are absent.
 */
function resolveLivePostedOccurrenceDates(
	db: DbExecutor,
	postedRows: readonly RecordedPostedOccurrence[],
): Map<string, Set<Day>> {
	return new Map(
		[...loadPostedRows(db, postedRows)].map(([scheduleId, rows]) => [
			scheduleId,
			new Set(rows.keys()),
		]),
	);
}

/**
 * Queries the visible ledger rows of the schedules in `postedRows` once and
 * pairs them with those recorded `posted` dates (`withPostedFor`): per
 * schedule, the row each posted date still has. When two rows pair with one
 * date, the row still on that date wins, then the earliest. Schedules with
 * none are absent.
 */
function loadPostedRows(
	db: DbExecutor,
	postedRows: readonly RecordedPostedOccurrence[],
): Map<string, Map<Day, OccurrenceLedgerRow>> {
	const bySchedule = new Map<string, Map<Day, OccurrenceLedgerRow>>();
	if (postedRows.length === 0) return bySchedule;
	const schedules = new Map<string, { accountId: string }>();
	const posted = new Map<string, Day[]>();
	for (const { scheduleId, accountId, date } of postedRows) {
		schedules.set(scheduleId, { accountId });
		const list = posted.get(scheduleId);
		if (list) list.push(date);
		else posted.set(scheduleId, [date]);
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
	const paired = withPostedFor(rows, schedules, posted).sort(
		(a, b) =>
			Number(b.date === b.postedFor) - Number(a.date === a.postedFor) ||
			a.date.localeCompare(b.date) ||
			a.id.localeCompare(b.id),
	);
	for (const { postedFor, ...row } of paired) {
		if (row.scheduledTransactionId === null || postedFor === null) continue;
		let dates = bySchedule.get(row.scheduledTransactionId);
		if (!dates) {
			dates = new Map();
			bySchedule.set(row.scheduledTransactionId, dates);
		}
		if (!dates.has(postedFor)) dates.set(postedFor, row);
	}
	return bySchedule;
}

interface RecordedOccurrenceRow {
	status: ScheduledOccurrenceStatus;
	linkedTransactionId: string | null;
}

const OPEN: RecordedOccurrenceState = { kind: "open" };
const OFF_SCHEDULE: RecordedOccurrenceState = { kind: "off_schedule" };
const SKIPPED: RecordedOccurrenceState = { kind: "skipped" };

/**
 * Loads the recorded tier of `schedules`' occurrences in a few batch queries.
 * With `after`, it reads only the records after it, plus every recorded
 * `posted` date so posted rows still pair against all of them (#407's
 * bounded query). See `RecordedOccurrences` for the invariants.
 */
export function loadRecordedOccurrences(
	db: DbExecutor,
	schedules: readonly OccurrenceSchedule[],
	options: { after?: Day } = {},
): RecordedOccurrences {
	const { after } = options;
	const inWindow = (date: Day) => after === undefined || date > after;
	const scheduleById = new Map(
		schedules.map((schedule) => [schedule.id, schedule]),
	);
	const records =
		scheduleById.size === 0
			? []
			: db
					.select({
						scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
						date: scheduledTransactionOccurrence.occurrenceDate,
						status: scheduledTransactionOccurrence.status,
						linkedTransactionId:
							scheduledTransactionOccurrence.linkedTransactionId,
					})
					.from(scheduledTransactionOccurrence)
					.where(
						and(
							inArray(scheduledTransactionOccurrence.scheduledTransactionId, [
								...scheduleById.keys(),
							]),
							after === undefined
								? undefined
								: or(
										eq(scheduledTransactionOccurrence.status, "posted"),
										gt(scheduledTransactionOccurrence.occurrenceDate, after),
									),
						),
					)
					.all();

	const recorded = new Map<string, Map<Day, RecordedOccurrenceRow>>();
	const posted: RecordedPostedOccurrence[] = [];
	const postedInWindow = new Set<string>();
	const linkedIds: string[] = [];
	for (const { scheduleId, date, ...record } of records) {
		const schedule = scheduleById.get(scheduleId);
		if (!schedule) continue;
		if (record.status === "posted") {
			posted.push({ scheduleId, accountId: schedule.accountId, date });
		}
		if (!inWindow(date)) continue;
		if (record.status === "posted") postedInWindow.add(scheduleId);
		if (record.status === "linked" && record.linkedTransactionId !== null) {
			linkedIds.push(record.linkedTransactionId);
		}
		let dates = recorded.get(scheduleId);
		if (!dates) {
			dates = new Map();
			recorded.set(scheduleId, dates);
		}
		dates.set(date, record);
	}
	// Only schedules with a posted record in the window need their rows; the
	// earlier posted dates load only so those rows pair against all of them.
	const postedRows = loadPostedRows(
		db,
		posted.filter(({ scheduleId }) => postedInWindow.has(scheduleId)),
	);
	const linkedRows = new Map(
		(linkedIds.length === 0
			? []
			: db
					.select(ledgerColumns)
					.from(transaction)
					.where(
						and(
							inArray(transaction.id, linkedIds),
							eq(transaction.isHidden, false),
						),
					)
					.all()
		).map((row) => [row.id, row]),
	);

	function requireSchedule(scheduleId: string): OccurrenceSchedule {
		const schedule = scheduleById.get(scheduleId);
		if (!schedule) {
			throw new Error(`Schedule ${scheduleId} was not loaded`);
		}
		return schedule;
	}

	function stateOf(scheduleId: string, date: Day): RecordedOccurrenceState {
		const schedule = requireSchedule(scheduleId);
		if (!inWindow(date)) {
			throw new RangeError(
				`Occurrence state was loaded only for dates after ${after}, not ${date}`,
			);
		}
		const record = recorded.get(scheduleId)?.get(date);
		if (!record)
			return isUpcomingOccurrence(schedule, date) ? OPEN : OFF_SCHEDULE;
		const stale = isStaleOverride(schedule, date);
		switch (record.status) {
			case "posted": {
				const row = postedRows.get(scheduleId)?.get(date);
				if (row) return { kind: "posted", row };
				return stale ? OFF_SCHEDULE : OPEN;
			}
			case "linked": {
				if (stale) return OFF_SCHEDULE;
				const row =
					record.linkedTransactionId === null
						? undefined
						: linkedRows.get(record.linkedTransactionId);
				return row ? { kind: "linked", row } : OPEN;
			}
			case "skipped":
				return stale ? OFF_SCHEDULE : SKIPPED;
		}
	}

	const resolvedDatesBySchedule = new Map<string, ReadonlySet<Day>>();

	function recordedStates(scheduleId: string) {
		requireSchedule(scheduleId);
		return [...(recorded.get(scheduleId)?.keys() ?? [])].map((date) => ({
			date,
			state: stateOf(scheduleId, date),
		}));
	}

	return {
		stateOf,
		resolvedDates(scheduleId) {
			let dates = resolvedDatesBySchedule.get(scheduleId);
			if (!dates) {
				dates = new Set(
					recordedStates(scheduleId)
						.filter(
							({ state }) =>
								state.kind !== "open" && state.kind !== "off_schedule",
						)
						.map(({ date }) => date),
				);
				resolvedDatesBySchedule.set(scheduleId, dates);
			}
			return dates;
		},
		resolutions(scheduleId) {
			return recordedStates(scheduleId)
				.flatMap(({ date, state }) =>
					state.kind === "posted" || state.kind === "linked"
						? [{ date, state }]
						: [],
				)
				.sort((a, b) => b.date.localeCompare(a.date));
		},
	};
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
export function withPostedFor<T extends PostedLedgerRowCandidate>(
	rows: T[],
	schedules: ReadonlyMap<string, { accountId: string }>,
	recorded: ReadonlyMap<string, Day[]>,
): (T & { postedFor: Day | null })[] {
	const isLinked = (row: T) =>
		row.scheduledTransactionId !== null &&
		schedules.get(row.scheduledTransactionId)?.accountId === row.accountId;
	const onOwnDate = new Set(
		rows
			.filter(isLinked)
			.map((row) => occurrenceKey(row.scheduledTransactionId ?? "", row.date)),
	);
	const postedFor = new Map<string, Day | null>();
	const edited = new Map<string, T[]>();
	for (const row of rows) {
		const scheduleId = row.scheduledTransactionId;
		if (!isLinked(row) || scheduleId === null) continue;
		if (recorded.get(scheduleId)?.includes(row.date as Day)) {
			postedFor.set(row.id, row.date as Day);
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
				open.map((date) => dayDistance(date, row.date as Day)),
			),
			open.length,
		);
		scheduleRows.forEach((row, index) => {
			const openIndex = assignment[index];
			postedFor.set(
				row.id,
				openIndex === null
					? (nearest(dates, row.date as Day) ?? null)
					: open[openIndex],
			);
		});
	}
	return rows.map((row) => ({
		...row,
		postedFor: postedFor.get(row.id) ?? null,
	}));
}

/**
 * Among the matchings of left nodes to right nodes with the most pairs, one
 * with the least total cost (successive shortest augmenting paths). `adjacent`
 * lists each left node's right nodes, and `cost` their costs. Returns each left
 * node's right node, or null. Ties resolve by input order.
 */
export function minCostMaximumMatching(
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
