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
	type ScheduledOccurrenceStatus,
	type ScheduleFrequency,
	type ScheduleStatus,
} from "../contracts/common";
import { isStaleOverride, isUpcomingOccurrence } from "../planning/occurrences";
import type { DbExecutor } from "./payee-service";

/**
 * Occurrence State: what state one occurrence (schedule, date) of a Scheduled
 * Transaction is in. This module owns the rule, so its callers never combine
 * the posted, live-row, Link, Skip and stale checks themselves.
 *
 * The recorded tier (`loadRecordedOccurrences`) answers from the recorded
 * occurrences and the ledger rows they hold. It does no Transaction Match or
 * Payee matching.
 */

const linkedTransaction = alias(transaction, "linked_transaction");

/** Identifies one occurrence of a schedule. */
function occurrenceKey(scheduleId: string, dueDate: string): string {
	return `${scheduleId}|${dueDate}`;
}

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

/** A visible ledger row that resolves an occurrence. */
export type OccurrenceLedgerRow = Pick<
	typeof transaction.$inferSelect,
	keyof typeof ledgerColumns
>;

/**
 * An occurrence's state from its record alone.
 *
 * - `off_schedule`: not on the cadence, or a stale record (on or after an
 *   Active schedule's `nextDate`, no longer on its cadence).
 * - `open`: unresolved, including an orphaned post and a Link whose
 *   transaction is hidden or deleted. Posting takes those over.
 * - `posted`: the live, visible row the schedule posted for it, even if
 *   re-dated since.
 * - `skipped`: a Skip.
 * - `linked`: a Link whose transaction is live and visible.
 */
export type RecordedOccurrenceState =
	| { kind: "off_schedule" }
	| { kind: "open" }
	| { kind: "posted"; row: OccurrenceLedgerRow }
	| { kind: "skipped" }
	| { kind: "linked"; row: OccurrenceLedgerRow };

/** A `posted` or `linked` state: one a ledger row resolves. */
export type RecordedResolution = Extract<
	RecordedOccurrenceState,
	{ row: unknown }
>;

/**
 * The recorded tier for a batch of schedules: a snapshot of the transaction it
 * was loaded in. Load it again after writing a schedule's occurrences or
 * `nextDate`.
 */
export interface RecordedOccurrences {
	/**
	 * The occurrence's state. Throws `RangeError` for a date on or before
	 * `after`, and an `Error` for a schedule that was not loaded.
	 */
	stateOf(scheduleId: string, date: Day): RecordedOccurrenceState;
	/** Dates in state posted | skipped | linked (after `after`, if given). */
	resolvedDates(scheduleId: string): ReadonlySet<Day>;
	/**
	 * Posted and linked states, newest first, in any month (after `after`, if
	 * given). Each date appears once.
	 */
	resolutions(scheduleId: string): { date: Day; state: RecordedResolution }[];
}

const OPEN: RecordedOccurrenceState = { kind: "open" };
const OFF_SCHEDULE: RecordedOccurrenceState = { kind: "off_schedule" };
const SKIPPED: RecordedOccurrenceState = { kind: "skipped" };

/**
 * Loads the recorded tier for `schedules`. Posted rows are paired against
 * every visible row of their schedule, wherever it is dated.
 *
 * With `after`, answers only for later dates: the Skips and Links on or before
 * it are never loaded, and posted rows are only read for schedules with a
 * post after it. Every post is still loaded so an earlier re-dated row stays paired
 * with its own occurrence.
 */
export function loadRecordedOccurrences(
	db: DbExecutor,
	schedules: readonly OccurrenceSchedule[],
	options: { after?: Day } = {},
): RecordedOccurrences {
	const { after } = options;
	const byId = new Map(schedules.map((schedule) => [schedule.id, schedule]));
	const inWindow = (date: Day) => after === undefined || date > after;
	const records =
		byId.size === 0
			? []
			: db
					.select({
						scheduleId: scheduledTransactionOccurrence.scheduledTransactionId,
						date: scheduledTransactionOccurrence.occurrenceDate,
						status: scheduledTransactionOccurrence.status,
						liveLinkedTransactionId,
					})
					.from(scheduledTransactionOccurrence)
					.where(
						and(
							inArray(scheduledTransactionOccurrence.scheduledTransactionId, [
								...byId.keys(),
							]),
							after === undefined
								? undefined
								: or(
										eq(scheduledTransactionOccurrence.status, "posted"),
										gt(scheduledTransactionOccurrence.occurrenceDate, after),
									),
						),
					)
					.orderBy(
						asc(scheduledTransactionOccurrence.scheduledTransactionId),
						asc(scheduledTransactionOccurrence.occurrenceDate),
					)
					.all();

	const recorded = new Map<
		string,
		Map<Day, { status: ScheduledOccurrenceStatus; linkedId: string | null }>
	>();
	const postedInWindow = new Set<string>();
	for (const { scheduleId, date, status, liveLinkedTransactionId } of records) {
		if (!inWindow(date)) continue;
		if (status === "posted") postedInWindow.add(scheduleId);
		const dates = recorded.get(scheduleId) ?? new Map();
		dates.set(date, { status, linkedId: liveLinkedTransactionId });
		recorded.set(scheduleId, dates);
	}
	const posted = pairPostedRows(
		db,
		records.flatMap(({ scheduleId, date, status }) => {
			const schedule = byId.get(scheduleId);
			return status === "posted" && schedule && postedInWindow.has(scheduleId)
				? [{ scheduleId, accountId: schedule.accountId, date }]
				: [];
		}),
	);
	const linkedIds = records.flatMap(({ date, liveLinkedTransactionId }) =>
		liveLinkedTransactionId !== null && inWindow(date)
			? [liveLinkedTransactionId]
			: [],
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

	const requireSchedule = (scheduleId: string) => {
		const schedule = byId.get(scheduleId);
		if (!schedule) {
			throw new Error(`Schedule ${scheduleId} was not loaded`);
		}
		return schedule;
	};

	const stateOf = (scheduleId: string, date: Day): RecordedOccurrenceState => {
		if (!inWindow(date)) {
			throw new RangeError(
				`Occurrence ${date} is not after the loaded bound ${after}`,
			);
		}
		const schedule = requireSchedule(scheduleId);
		const record = recorded.get(scheduleId)?.get(date);
		if (!record) {
			return isUpcomingOccurrence(schedule, date) ? OPEN : OFF_SCHEDULE;
		}
		// A post whose row is still live stays posted as history, even when a
		// cadence edit since has made the record stale.
		const postedRow =
			record.status === "posted"
				? posted.get(scheduleId)?.get(date)
				: undefined;
		if (postedRow) return { kind: "posted", row: postedRow };
		if (isStaleOverride(schedule, date)) return OFF_SCHEDULE;
		const linkedRow =
			record.status === "linked" && record.linkedId !== null
				? linkedRows.get(record.linkedId)
				: undefined;
		if (linkedRow) return { kind: "linked", row: linkedRow };
		return record.status === "skipped" ? SKIPPED : OPEN;
	};

	const resolvedBySchedule = new Map<string, ReadonlySet<Day>>();
	return {
		stateOf,
		resolvedDates(scheduleId) {
			requireSchedule(scheduleId);
			let dates = resolvedBySchedule.get(scheduleId);
			if (!dates) {
				dates = new Set(
					[...(recorded.get(scheduleId)?.keys() ?? [])].filter((date) => {
						const { kind } = stateOf(scheduleId, date);
						return kind === "posted" || kind === "skipped" || kind === "linked";
					}),
				);
				resolvedBySchedule.set(scheduleId, dates);
			}
			return dates;
		},
		resolutions(scheduleId) {
			requireSchedule(scheduleId);
			return [...(recorded.get(scheduleId)?.keys() ?? [])]
				.flatMap((date) => {
					const state = stateOf(scheduleId, date);
					return state.kind === "posted" || state.kind === "linked"
						? [{ date, state }]
						: [];
				})
				.sort((a, b) => b.date.localeCompare(a.date));
		},
	};
}

/**
 * A ledger row `withPostedFor` can pair. Exported only for its signature until
 * it becomes internal (#428).
 */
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
 * The recorded tier and the Recurring read model select this so they share
 * the same visibility rule as `resolvedByOverride`.
 */
export const liveLinkedTransactionId = sql<
	string | null
>`case when ${liveLink} then ${scheduledTransactionOccurrence.linkedTransactionId} else null end`;

/**
 * A Skip, or a Link whose transaction still exists and is not hidden, resolves
 * its occurrence. A Link whose transaction was deleted or hidden reverts to
 * automatic resolution. Exported only for ScheduledTransactionService's
 * `nextDate` advancement and auto-post catch-up until they move onto
 * `loadRecordedOccurrences` (#427).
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
 * than it. Schedules with none are absent. Exported only for `nextDate`
 * advancement and the undo rewind until they move onto
 * `loadRecordedOccurrences` (#427).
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
			: pairPostedRows(
					db,
					rows.filter(
						({ scheduleId, status }) =>
							status === "posted" && postedInWindow.has(scheduleId),
					),
				);
	for (const { scheduleId, date, status } of rows) {
		if (!inWindow(date)) continue;
		if (status === "posted" && !livePosted?.get(scheduleId)?.has(date)) {
			continue;
		}
		const dates = byScheduleId.get(scheduleId) ?? new Set<Day>();
		dates.add(date);
		byScheduleId.set(scheduleId, dates);
	}
	return byScheduleId;
}

/**
 * The posted occurrence dates, per schedule id, that still have a live,
 * visible ledger row posted for them (even if the ledger row's date was
 * edited since). Schedules with none are absent. Exported only for
 * RecurringService until its stale filter moves into this module (#428).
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
		.all();
	return new Map(
		[...pairPostedRows(db, postedRows)].map(([scheduleId, rows]) => [
			scheduleId,
			new Set(rows.keys()),
		]),
	);
}

/**
 * Queries the visible ledger rows of the schedules in `postedRows` once and
 * pairs them with their recorded posts (`withPostedFor`): per schedule, the
 * row each post still has, even if re-dated. When two rows pair with one post,
 * the row still on the post's own date wins. Schedules with none are absent.
 */
function pairPostedRows(
	db: DbExecutor,
	postedRows: readonly RecordedPostedOccurrence[],
): Map<string, Map<Day, OccurrenceLedgerRow>> {
	const live = new Map<string, Map<Day, OccurrenceLedgerRow>>();
	if (postedRows.length === 0) return live;
	const schedules = new Map<string, { accountId: string }>();
	const posted = new Map<string, Day[]>();
	for (const { scheduleId, accountId, date } of postedRows) {
		schedules.set(scheduleId, { accountId });
		const list = posted.get(scheduleId);
		if (list) list.push(date);
		else posted.set(scheduleId, [date]);
	}
	for (const dates of posted.values()) dates.sort();
	const rows = withPostedFor(
		db
			.select(ledgerColumns)
			.from(transaction)
			.where(
				and(
					inArray(transaction.scheduledTransactionId, [...posted.keys()]),
					eq(transaction.isHidden, false),
				),
			)
			.all(),
		schedules,
		posted,
	);
	// Prefer the row still on its occurrence's own date when two share one.
	rows.sort(
		(a, b) =>
			Number(b.date === b.postedFor) - Number(a.date === a.postedFor) ||
			a.date.localeCompare(b.date) ||
			a.id.localeCompare(b.id),
	);
	for (const { postedFor, ...row } of rows) {
		if (row.scheduledTransactionId === null || postedFor === null) continue;
		const dates =
			live.get(row.scheduledTransactionId) ??
			new Map<Day, OccurrenceLedgerRow>();
		if (!dates.has(postedFor)) dates.set(postedFor, row);
		live.set(row.scheduledTransactionId, dates);
	}
	return live;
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
 *
 * Exported only for RecurringService's month resolution until that moves into
 * this module (#428).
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
 *
 * Exported only for RecurringService's resolution tiers until they move into
 * this module (#428).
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
